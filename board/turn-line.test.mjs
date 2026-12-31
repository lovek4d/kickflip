// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// The host's one line, in process: who holds the turn, in what order the rest go, and what may run beside it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { holdingLandLock, landLock, moveQueuedLand, queuedAsks } from './land-queue.mjs';
import { LONG_WAIT_MS, besideTheLine, cardsInLine, heldTurn, holdingTurn, inTurn, lineLocked, lineWaits, nameOf, placeEntry, placeWords, runningNow, startNow, tapEntry, turnEnv, waitingNow } from './turn-line.mjs';
import { RANK } from './page-enums.mjs';
import { hubAudit, readAudit } from '../shared/audit.mjs';
import { takeHold } from '../shared/hold.mjs';
import { spoken } from '../shared/refs.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { gate } from '../shared/test-helpers.mjs';

function home(t) {
  const dir = tempDir('turn-line-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  return dir;
}
// A run that holds the turn until its release: its started resolves with the turn once it has it.
/** @param {string} card @param {any} [ask] */
function held(card, ask) {
  /** @type {PromiseWithResolvers<import('./turn-line.mjs').Turn>} */
  const started = Promise.withResolvers();
  const over = gate();
  const done = holdingTurn(card, async (turn) => { started.resolve(turn); await over.promise; }, ask);
  return { started: started.promise, release: over.resolve, done };
}
// fn's entry in the line, once it waits there. → {done: as holdingTurn's answer}
/** @param {string} card @param {() => any} fn @param {any} [ask] */
async function queued(card, fn, ask) {
  const waits = gate();
  const done = holdingTurn(card, fn, { ...ask, onWait: (who, words) => { ask?.onWait?.(who, words); waits.resolve(); } });
  await waits.promise;
  return { done };
}
// The asks queued one after another behind a held turn, each waiting before the next asks. → the order they ran in
async function line(asks, during = async () => {}) {
  const first = held('T-0');
  await first.started;
  const order = [];
  const runs = [];
  for (const [card, ask] of asks) runs.push((await queued(card, async () => { order.push(card); }, ask)).done);
  await during();
  first.release();
  await Promise.all([first.done, ...runs]);
  return order;
}
const entryOf = async (card) => (await waitingNow()).find((e) => e.card === card);
const place = (card, target) => lineLocked(async () => placeEntry(await entryOf(card), target ? await entryOf(target) : null));

test('no two kinds of heavy work that take turns ever overlap, whichever boards they are of', async (t) => {
  home(t);
  let running = 0;
  const kinds = ['land', 'check', 'build', 'benchmark'];
  await Promise.all(kinds.flatMap((kind) => ['/a', '/b'].map((site) => holdingTurn(`${site} ${kind}`, async () => {
    assert.equal(++running, 1, `${site} ${kind} runs alone`);
    await new Promise(setImmediate);
    running--;
  }, { kind, check: kind !== 'land', site, key: `w/${kind}` }))));
  assert.deepEqual(await runningNow(), []);
});

// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
test("the order: the forced, the owner's taps as tapped, those placed by hand, the bumped, the hub's restart, lands, the nightly, a blocked task's land, benchmarks, then main's own build", async (t) => {
  home(t);
  const order = await line([
    ['main', { check: true, kind: 'build', onYield() {} }],
    ['blocked benchmark', { check: true, kind: 'benchmark', blocked: true }],
    ['benchmark', { check: true, kind: 'benchmark' }],
    ['blocked land', { kind: 'land', blocked: true }],
    ['nightly', { check: true, kind: 'check' }],
    ['land', { kind: 'land' }],
    ['restart', { kind: 'restart' }],
    ['bumped', { kind: 'land', first: RANK.bumped }],
    ['placed', { check: true, kind: 'benchmark' }],
    ['tap 1', { check: true, kind: 'build', tap: true }],
    ['tap 2', { check: true, kind: 'build', tap: true }],
    ['forced', { kind: 'land', first: RANK.forced }],
  ], () => place('placed'));
  assert.deepEqual(order, ['forced', 'tap 1', 'tap 2', 'placed', 'bumped', 'restart', 'land', 'nightly', 'blocked land', 'benchmark', 'blocked benchmark', 'main']);
});

test('a benchmark that has its turn holds new commands, waits for the running ones to end, and then runs alone', async (t) => {
  home(t);
  const going = gate();
  const began = gate();
  const running = besideTheLine('T-1', () => { began.resolve(); return going.promise; }, { kind: 'command' });
  await began.promise;
  const said = [];
  const waits = gate();
  const measured = gate();
  const measuring = gate();
  const benchmark = holdingTurn('T-2', async (turn) => {
    const waited = await turn.alone({ onWait: (words) => { said.push(spoken(words)); waits.resolve(); } });
    measuring.resolve();
    await measured.promise;
    return [waited, turn.facts().near];
  }, { kind: 'benchmark', check: true });
  await waits.promise;
  let started = false;
  const held = gate();
  const later = besideTheLine('T-3', async () => { started = true; }, { kind: 'command', onWait: (_, words) => { said.push(spoken(words)); held.resolve(); } });
  await held.promise;
  going.resolve();
  await measuring.promise;
  assert.equal(started, false);
  measured.resolve();
  assert.deepEqual(await benchmark, [true, []]);
  await Promise.all([running, later]);
  assert.deepEqual([started, said], [true, ["until T-1's command ends", "until T-2's benchmark ends"]]);
});

test("a benchmark's wait for running commands ends at its limit, and it names what still runs", async (t) => {
  home(t);
  const going = gate();
  const began = gate();
  const running = besideTheLine('T-1', () => { began.resolve(); return going.promise; }, { kind: 'command' });
  await began.promise;
  // The limit passes once the wait has been told of, however slow the machine.
  const limit = new AbortController();
  const limits = t.mock.method(AbortSignal, 'timeout', () => limit.signal, { times: 1 });
  assert.deepEqual(await holdingTurn('T-2', async (turn) => [await turn.alone({ ms: 1, onWait: () => limit.abort() }), turn.facts().near], { kind: 'benchmark', check: true }), [true, ["T-1's command"]]);
  assert.deepEqual(limits.mock.calls.map((call) => call.arguments), [[1]]);
  going.resolve();
  await running;
  assert.equal(await holdingTurn('T-2', (turn) => turn.alone(), { kind: 'benchmark', check: true }), false, 'with nothing beside it, it waits for nothing');
});

test("a command waiting for a benchmark is listed, holds nobody back, and isn't what a yielding build gives way to", async (t) => {
  home(t);
  const benchmark = held('T-1', { kind: 'benchmark', check: true });
  await benchmark.started;
  const waits = gate();
  const command = besideTheLine('T-2', async () => {}, { kind: 'command', site: '/sites/a', key: 'w/2', onWait: () => waits.resolve() });
  await waits.promise;
  const build = await queued('main', async () => {}, { kind: 'build', check: true, onYield: () => assert.fail('a command beside the line stops no build') });
  assert.deepEqual([(await waitingNow()).map((e) => e.card), await cardsInLine('/sites/a')], [['main', 'T-2'], { 'w/2': true }]);
  benchmark.release();
  await Promise.all([benchmark.done, command, build.done]);
});

// [The base branch's own build gives way to all other work](../docs/adr/2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)
test('work that yields goes after everything else, in the order asked whichever board, and one tapped goes among the taps', async (t) => {
  home(t);
  const yields = { check: true, kind: 'build', onYield() {} };
  const order = await line([
    ['main a', { ...yields, site: '/b' }],
    ['main b', { ...yields, site: '/a' }],
    ['main c', { ...yields, site: '/c', id: 'cccc' }],
    ['blocked', { check: true, kind: 'check', blocked: true }],
    ['tap', { check: true, kind: 'build', tap: true }],
  ], async () => { await tapEntry('cccc'); await tapEntry('gone'); });
  assert.deepEqual(order, ['tap', 'main c', 'blocked', 'main a', 'main b']);
});

test('a run that yields is told of other work that waits, but not of another that yields, one beside the line, or once it is tapped', async (t) => {
  home(t);
  let told = 0;
  const asked = gate();
  const run = held('main a', { kind: 'build', check: true, id: 'aaaa', onYield: () => { told++; asked.resolve(); } });
  await run.started;
  const other = await queued('main b', () => {}, { kind: 'build', check: true, onYield() {} });
  await holdingTurn('T-1', () => {}, { kind: 'command', check: true, now: true });
  assert.equal(told, 0);
  const land = await queued('T-2', () => {});
  await asked.promise;
  await tapEntry('aaaa');
  assert.deepEqual((await runningNow()).map((e) => [e.card, e.tap, e.yields]), [['main a', true, false]]);
  run.release();
  await Promise.all([run.done, other.done, land.done]);
  const tapped = held('main a', { kind: 'build', check: true, id: 'bbbb', onYield: () => assert.fail('a tapped run yields to nothing') });
  await tapped.started;
  await tapEntry('bbbb');
  const next = await queued('T-3', () => {});
  tapped.release();
  await Promise.all([tapped.done, next.done]);
});

test("the hub's restart reads as itself in the line, and turn move places it like any entry", async (t) => {
  home(t);
  const said = [];
  const order = await line([
    ['T-1', { kind: 'land' }],
    ['Hub', { kind: 'restart' }],
    ['T-2', { kind: 'land', onWait: (_, words) => said.push(words) }],
  ], async () => { assert.equal(said.at(-1), '3rd in line, after T-1\'s tests'); await place('Hub', 'T-1'); await place('T-1', 'Hub'); });
  assert.deepEqual(order, ['T-1', 'Hub', 'T-2']);
  assert.equal(nameOf(/** @type {any} */ ({ card: 'Hub', kind: 'restart' })), 'Hub restart, for new code');
});

test('a tap goes next and stops nothing', async (t) => {
  home(t);
  const first = held('T-1');
  await first.started;
  const said = [];
  const tap = await queued('T-2', async () => { said.push(`ran after ${(await runningNow()).length}`); }, { kind: 'build', check: true, tap: true, onWait: (_, words) => { said.push(words); } });
  assert.deepEqual([said, (await runningNow()).map((e) => e.card)], [["next, after T-1's tests"], ['T-1']]);
  first.release();
  await Promise.all([first.done, tap.done]);
  assert.equal(said.at(-1), 'ran after 1');
});

test('a waiting entry says its place and what is right ahead, again as either changes', async (t) => {
  home(t);
  const first = held('T-1');
  await first.started;
  const second = await queued('T-2', async () => {}, { kind: 'command' });
  const said = [];
  const moved = gate();
  const third = await queued('T-3', async () => {}, { onWait: (_, words) => { if (said.push(words) === 2) moved.resolve(); } });
  await place('T-3');
  await moved.promise;
  first.release();
  await Promise.all([first.done, second.done, third.done]);
  assert.deepEqual(said, ["2nd in line, after T-2's command", "next, after T-1's tests"]);
  assert.deepEqual([3, 11, 21].map((n) => placeWords(n, 'x')), ['3rd in line, after x', '11th in line, after x', '21st in line, after x']);
});

// [A task's own job ahead goes by "its own"](../docs/adr/2026-12-30-2132-a-tasks-own-job-ahead-goes-by-its-own.md)
test("a job waiting on its own task's job says its own, and the record goes on naming the task", async (t) => {
  home(t);
  const other = held('T-1', { site: '/sites/a', key: 'w/1' });
  await other.started;
  const own = { site: '/sites/a', key: 'w/2', check: true };
  const first = [];
  const over = gate();
  const benchmark = await queued('T-2', () => over.promise, { ...own, kind: 'benchmark', onWait: (_, words) => first.push(words) });
  const second = [];
  const moved = gate();
  const next = await queued('T-2', async () => {}, { ...own, kind: 'benchmark', onWait: (_, words) => { if (second.push(words) === 2) moved.resolve(); } });
  other.release();
  await moved.promise;
  over.resolve();
  await Promise.all([other.done, benchmark.done, next.done]);
  assert.deepEqual(first,["next, after T-1's tests"]);
  assert.deepEqual(second, ['2nd in line, after its own benchmark', 'next, after its own benchmark']);
  assert.deepEqual(readAudit(hubAudit()).at(-1).inputs.behind, ["a T-1's tests", "a T-2's benchmark"]);
});

test("an entry that is no task's, or the same task key on another board, isn't a job's own", async (t) => {
  home(t);
  for (const { ahead, waiting, words } of [
    { ahead: { site: '/sites/a', key: null }, waiting: { site: '/sites/a', key: null }, words: "next, after T-2's tests" },
    { ahead: { site: '/sites/a', key: 'w/2' }, waiting: { site: '/sites/b', key: 'w/2' }, words: "next, after a T-2's tests" },
  ]) {
    const holder = held('T-2', ahead);
    await holder.started;
    const said = [];
    const next = await queued('T-2', async () => {}, { ...waiting, onWait: (_, place) => said.push(spoken(place)) });
    holder.release();
    await Promise.all([holder.done, next.done]);
    assert.deepEqual(said, [words]);
  }
});

test("a task's test files waiting on its own benchmark wait until its own ends", async (t) => {
  home(t);
  const own = { site: '/sites/a', key: 'w/3' };
  const benchmark = held('T-3', { ...own, kind: 'benchmark', check: true });
  await benchmark.started;
  const said = [];
  const waits = gate();
  const tests = besideTheLine('T-3', async () => {}, { ...own, onWait: (_, words) => { said.push(words); waits.resolve(); } });
  await waits.promise;
  benchmark.release();
  await Promise.all([benchmark.done, tests]);
  assert.deepEqual(said, ['until its own benchmark ends']);
});

test('a moved entry keeps its place whatever is bumped after it', async (t) => {
  home(t);
  const order = await line([
    ['T-1', { site: '/s', key: 'w/1' }],
    ['T-2', { site: '/s', key: 'w/2' }],
    ['T-3', { site: '/s', key: 'w/3' }],
    ['T-4', { site: '/s', key: 'w/4' }],
  ], async () => { await place('T-3', 'T-2'); await moveQueuedLand('/s', 'w/4', true); });
  assert.deepEqual(order, ['T-1', 'T-3', 'T-4', 'T-2']);
});

test('a holder whose process is gone frees the turn, and the record says so', async (t) => {
  const dir = path.join(home(t), '.claude', 'kickflip', 'landtest.running');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `000000000000001-000000-${2 ** 22 + 1}`), JSON.stringify({ id: 'dead', card: 'T-9', kind: 'command', queued: 1, started: 2 }));
  assert.equal(await holdingTurn('T-1', async () => 'ran'), 'ran');
  assert.deepEqual(readAudit(hubAudit()).map((e) => [e.inputs.id === 'dead', e.result]), [[true, 'its process died'], [false, 'ran']]);
});

// [The system says whether a run is alive](../docs/adr/2026-12-25-0621-the-system-says-whether-a-run-is-alive.md)
test("an entry and a queued ask whose hold is over count for nothing, though a process has their pid", async (t) => {
  const kick = path.join(home(t), '.claude', 'kickflip');
  const over = await takeHold();
  over.letGo();
  const live = await takeHold();
  const entry = (hold) => ({ id: hold, card: 'T-9', kind: 'command', queued: 1, started: 2, hold });
  for (const dir of ['landtest.running', 'landtest.queue', 'land.queue']) {
    fs.mkdirSync(path.join(kick, dir), { recursive: true });
    fs.writeFileSync(path.join(kick, dir, `000000000000001-000000-${process.pid}`), JSON.stringify(entry(over.name)));
    fs.writeFileSync(path.join(kick, dir, `000000000000002-000000-${2 ** 22 + 1}`), JSON.stringify(entry(live.name)));
  }
  assert.deepEqual([await runningNow({ peek: true }), await waitingNow(), await queuedAsks('land')].map((of) => of.map((e) => e.hold)), [[live.name], [live.name], [live.name]]);
  fs.writeFileSync(path.join(kick, 'land.lock'), JSON.stringify({ card: 'T-9', pid: process.pid, hold: over.name, at: 'x' }));
  assert.equal(await landLock(), null);
  live.letGo();
  assert.equal(await holdingTurn('T-1', () => holdingLandLock('T-1', async () => 'landed')), 'landed');
});

test("a change's own test files run beside a land and wait only for a benchmark, which is told of the ones it meets", async (t) => {
  home(t);
  const land = held('T-1');
  await land.started;
  assert.equal(await besideTheLine('T-2', async () => 'ran', { onWait: () => assert.fail('it never waits for a land') }), 'ran');
  land.release();
  await land.done;

  const benchmark = held('T-3', { kind: 'benchmark', check: true });
  await benchmark.started;
  const said = [];
  const waits = gate();
  const own = besideTheLine('T-2', async () => { said.push('ran'); }, { onWait: (_, words) => { said.push(words); waits.resolve(); }, onTurn: () => { said.push('over'); } });
  await waits.promise;
  benchmark.release();
  await Promise.all([benchmark.done, own]);
  assert.deepEqual(said, ["until T-3's benchmark ends", 'over', 'ran']);

  const going = gate();
  const began = gate();
  const met = besideTheLine('T-2', () => { began.resolve(); return going.promise; });
  await began.promise;
  const facts = await holdingTurn('T-3', async (turn) => turn.facts(), { kind: 'benchmark', check: true });
  assert.deepEqual(facts.near, ["T-2's tests"]);
  going.resolve();
  await met;
});

test('an entry started now runs beside the holder, tells its benchmark, and leaves the order of the rest', async (t) => {
  home(t);
  const benchmark = held('T-1', { kind: 'benchmark', check: true });
  const turn = await benchmark.started;
  const order = [];
  const runs = [];
  for (const card of ['T-2', 'T-3', 'T-4']) runs.push((await queued(card, async () => { order.push(card); }, { kind: 'command' })).done);
  await lineLocked(async () => startNow(await entryOf('T-3')));
  await runs[1];
  assert.deepEqual([order, turn.facts().near], [['T-3'], ["T-3's command"]]);
  await holdingTurn('T-5', async () => { order.push('T-5'); }, { kind: 'command', now: true });
  assert.deepEqual([order, (await waitingNow()).map((e) => e.card)], [['T-3', 'T-5'], ['T-2', 'T-4']]);
  benchmark.release();
  await Promise.all([benchmark.done, ...runs]);
  assert.deepEqual(order, ['T-3', 'T-5', 'T-2', 'T-4']);
  assert.deepEqual(readAudit(hubAudit()).filter((e) => e.inputs.beside).map((e) => e.inputs.card), ['T-3', 'T-5'], 'recorded as beside');
});

test('a run inside a turn never waits for one, in this process or one it starts', async (t) => {
  home(t);
  const env = await holdingTurn('T-1', async () => {
    assert.equal(await holdingTurn('T-1', async () => 'inner'), 'inner');
    return turnEnv();
  });
  assert.deepEqual([Object.keys(env), await inTurn()],[['KICKFLIP_TURN'], false]);
  const outer = held('T-1');
  await outer.started;
  Object.assign(process.env, env);
  t.after(() => { delete process.env.KICKFLIP_TURN; });
  assert.equal(await inTurn(), false, 'the mark of a turn that ended counts for nothing');
  process.env.KICKFLIP_TURN = (await runningNow())[0].ticket;
  assert.equal(await holdingTurn('T-1', async () => 'nested'), 'nested');
  outer.release();
  await outer.done;
});

test('a run whose signal aborts leaves the line, and the rest go on', async (t) => {
  home(t);
  const first = held('T-1');
  await first.started;
  const words = new AbortController();
  const leaving = await queued('T-2', async () => assert.fail('it never runs'), { signal: words.signal });
  const next = await queued('T-3', async () => 'ran');
  words.abort(new Error('new words'));
  await assert.rejects(leaving.done, /new words/);
  first.release();
  assert.equal(await next.done, 'ran');
  await first.done;
});

test('a turn held across calls is free once its release settles', async (t) => {
  home(t);
  const turn = await heldTurn('T-1', { kind: 'build', check: true });
  assert.deepEqual([(await runningNow()).map((e) => e.kind), Object.keys(turn.env), await inTurn()],[['build'], ['KICKFLIP_TURN'], false]);
  await turn.release();
  assert.deepEqual(await runningNow(), []);
});

// [A run with no activity for 10 minutes is stale, its process alive or not](../docs/adr/2026-12-24-1323-a-run-with-no-activity-for-10-minutes-is-stale-its-process-alive-or-not.md)
test("a board's tasks in the line are those with a command waiting or running, but for the owner's builds", async (t) => {
  home(t);
  const first = held('T-1', { site: '/sites/a', key: 'w/1', kind: 'command', check: true });
  await first.started;
  const second = await queued('T-2', async () => {}, { site: '/sites/a', key: 'w/2', kind: 'command', check: true });
  const build = await queued('T-3', async () => {}, { site: '/sites/a', key: 'w/3', kind: 'build', check: true });
  assert.deepEqual(await cardsInLine('/sites/a'), { 'w/1': true, 'w/2': true });
  assert.deepEqual(await cardsInLine('/sites/b'), {});
  first.release();
  await Promise.all([first.done, second.done, build.done]);
  assert.deepEqual(await cardsInLine('/sites/a'), {});
});

test("a task's wait past 30 minutes is its own board's orchestrator's", async (t) => {
  home(t);
  const first = held('T-1');
  await first.started;
  const second = await queued('T-2', async () => {}, { site: '/sites/a', key: 'w/2', kind: 'build', check: true });
  assert.deepEqual(await lineWaits('/sites/a', []), []);
  const queue = path.join(process.env.HOME, '.claude', 'kickflip', 'landtest.queue');
  const { ticket, ...entry } = (await waitingNow())[0];
  fs.writeFileSync(path.join(queue, ticket), JSON.stringify({ ...entry, queued: entry.queued - LONG_WAIT_MS }));
  const [wait, ...more] = await lineWaits('/sites/a', [{ key: 'w/2', ref: '#2', title: 'feat: two' }]);
  assert.deepEqual([wait.kind, wait.key, wait.ref, wait.title, more], ['turn', 'w/2', '#2', 'feat: two', []]);
  assert.ok(wait.next.startsWith(`Its build (${entry.id}) waited over 30 minutes`), wait.next);
  assert.deepEqual(await lineWaits('/sites/b', []), []);
  first.release();
  await Promise.all([first.done, second.done]);
});
