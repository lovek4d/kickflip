// #290: the orchestrator stops the board's own runs, and a bump orders the land queue
// (docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import readline from 'node:readline';
import { home, at, site, write, read, lines, board } from './board-fixture.mjs';
import { eventLog, fakePs, until } from '../shared/test-helpers.mjs';
import { stopRuns } from './headless.mjs';
import { reviveBuilders } from './runs.mjs';
import { holdingLandLock, moveQueuedLand, landQueue } from './land-queue.mjs';
import { buildBoard, stoppedWords } from './domain.mjs';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const kick = (...p) => at('kickflip', ...p);

// What ps answers in this file: the processes of each fakeRun, as fakePs rows.
const procs = [];
const ps = fakePs(procs);

// A run as the board starts one: a detached process (its own group) whose land, run in it (nested) or as the run itself,
// starts a detached suite in a group of its own, as test-runs.mjs nodeTests does. Its processes join procs while the
// test runs, each started when the run was. → {root, land, suite}
async function fakeRun(t, { nested = false } = {}) {
  const script = path.join(home, 'run.mjs');
  write(script, [
    "import { spawn } from 'node:child_process';",
    'const [role] = process.argv.slice(2);',
    "if (role === 'agent') spawn(process.execPath, [process.argv[1], 'land'], { stdio: ['ignore', 'inherit', 'ignore'] });",
    "else { const suite = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' }); console.log(JSON.stringify({ land: process.pid, suite: suite.pid })); }",
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  const start = Math.floor(Date.now() / 1000) * 1000;
  const root = spawn(process.execPath, [script, nested ? 'agent' : 'land'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const [line] = await once(readline.createInterface({ input: root.stdout }), 'line');
  const pids = { root: root.pid, ...JSON.parse(line) };
  const rows = [
    { pid: pids.root, ppid: process.pid, pgid: pids.root, args: `node run.mjs ${nested ? 'agent' : 'land'}`, start },
    ...(nested ? [{ pid: pids.land, ppid: pids.root, pgid: pids.root, args: 'node run.mjs land', start }] : []),
    { pid: pids.suite, ppid: pids.land, pgid: pids.suite, args: 'node -e setInterval(() => {}, 1000)', start },
  ];
  procs.push(...rows);
  t.after(() => {
    for (const pid of Object.values(pids)) try { process.kill(pid, 'SIGKILL'); } catch {}
    for (const row of rows) procs.splice(procs.indexOf(row), 1);
  });
  return pids;
}

const now = () => new Date().toISOString();
const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? lines(site('orch', 'data', 'threads', 'w__A1.jsonl')) : []);
// board.mjs run in process with this file's ps, and a grace with no end, so a stop returns only once all it stopped
// is gone. → {code, out, err}
async function cli(...args) {
  const { main } = await import('./bin/board.mjs');
  const env = { HOME: process.env.HOME, KICKFLIP_HUB_PORT: process.env.KICKFLIP_HUB_PORT };
  Object.assign(process.env, { HOME: home, KICKFLIP_HUB_PORT: '1' });
  const out = [];
  const err = [];
  const { log, error } = console;
  console.log = (...a) => out.push(`${a.join(' ')}\n`);
  console.error = (...a) => err.push(`${a.join(' ')}\n`);
  try { return { code: await main(['--site', 'orch', ...args], { ps, grace: Infinity }), out: out.join(''), err: err.join('') }; } finally {
    Object.assign(console, { log, error });
    for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

test('stopRuns stops each run with every process group under it, a detached suite too, and names what it stopped', async (t) => {
  const run = await fakeRun(t, { nested: true });
  const stopped = await stopRuns([run.root], { ps, grace: Infinity });
  assert.deepEqual(new Set(stopped.map((p) => p.pid)), new Set([run.root, run.land, run.suite]));
  assert.ok(stopped.every((p) => typeof p.args === 'string' && p.args.length));
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the run, its land and its suite are gone');
});

// This file's ps, giving no answer for its first `failures` calls. → {ask: the ps, calls(): how many it took}
function silentPs(failures) {
  let calls = 0;
  return { ask: (argv) => (++calls <= failures ? null : ps(argv)), calls: () => calls };
}

test('stopRuns asks ps again once when it gives no answer, and stops the run on the second', async (t) => {
  const run = await fakeRun(t, { nested: true });
  const silent = silentPs(1);
  const stopped = await stopRuns([run.root], { ps: silent.ask, grace: Infinity });
  assert.equal(silent.calls(), 2);
  assert.ok(stopped.some((p) => p.pid === run.root));
  assert.ok(![run.land, run.suite].some(alive), 'the land and its suite are gone');
});

test('stopRuns refuses, stopping nothing, when ps gives no answer twice', async (t) => {
  const run = await fakeRun(t, { nested: true });
  const silent = silentPs(2);
  await assert.rejects(stopRuns([run.root], { ps: silent.ask }), /ps gave no answer, so nothing was stopped/);
  assert.equal(silent.calls(), 2);
  assert.ok(alive(run.root) && alive(run.land) && alive(run.suite));
});

test('stopRuns kills what ignores the stop once the grace period ends', async (t) => {
  const stubborn = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('ignoring'); setInterval(() => {}, 1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => { try { process.kill(stubborn.pid, 'SIGKILL'); } catch {} });
  // The stop comes once the process says it ignores SIGTERM, not after a fixed delay a loaded host can outlast.
  await new Promise((resolve) => stubborn.stdout.once('data', resolve));
  const gone = new Promise((resolve) => stubborn.once('exit', (code, signal) => resolve(signal)));
  await stopRuns([stubborn.pid], { ps: fakePs([{ pid: stubborn.pid, ppid: process.pid, pgid: stubborn.pid, args: 'node -e', start: 0 }]), grace: 300 });
  assert.equal(await gone, 'SIGKILL');
});

test("the orchestrator's builder stop stops the card's headless builder with everything under it, marks its record, and says so in the status word's own words", async (t) => {
  const run = await fakeRun(t, { nested: true });
  setA1({ lane: 'progress' });
  const started = new Date(Date.now() - 60_000).toISOString();
  write(recordFile(), { started, kind: 'claude', model: 'opus', session: { id: 's1', pid: run.root, at: now() } });
  const r = await cli('builder', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: build stopped by orchestrator\n/);
  assert.match(r.out, new RegExp(`stopped ${run.root} `));
  assert.match(r.out, new RegExp(`stopped ${run.suite} `));
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the builder and its suite are gone');
  const record = read(recordFile());
  assert.equal(record.stopped.run, 'build');
  assert.ok(record.stopped.at >= started);
  assert.equal(record.done, undefined, 'the record stays open, so the task stays In Progress');
  assert.deepEqual(thread().map((l) => [l.who, l.text]), [['claude', 'build stopped by orchestrator']]);
  // Nothing left to stop.
  const again = await cli('builder', 'stop', 'w/A1');
  assert.equal(again.code, 1);
  assert.match(again.err, /^A1's builder isn't running/);
});

test('builder stop names its run land while the builder is landing, and refuses a run the board did not launch or a planner', async (t) => {
  const run = await fakeRun(t);
  setA1({ lane: 'progress' });
  write(recordFile(), { started: now(), kind: 'claude', session: { pid: run.root, at: now() } });
  write(site('orch', 'data', 'threads', 'w__A1.jsonl'), JSON.stringify({ ts: now(), who: 'claude', kind: 'status', phase: 'landing', text: 'Landing: rebasing onto main and landing' }) + '\n');
  const r = await cli('builder', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: land stopped by orchestrator\n/);
  assert.equal(read(recordFile()).stopped.run, 'land');

  write(recordFile(), { started: now(), kind: 'claude' });
  const session = await cli('builder', 'stop', 'w/A1');
  assert.equal(session.code, 1);
  assert.match(session.err, /^A1's builder wasn't launched by the board/);

  write(recordFile(), { started: now(), kind: 'grill', session: { pid: run.root, at: now() } });
  const planner = await cli('builder', 'stop', 'w/A1');
  assert.equal(planner.code, 1);
  assert.match(planner.err, /^A1 has a grill planner running, not a build/);

  // A pid that has since been reused: its process started more than a minute before the session was recorded.
  const other = await fakeRun(t);
  write(recordFile(), { started: now(), kind: 'claude', session: { pid: other.root, at: new Date(Date.now() + 10 * 60_000).toISOString() } });
  const reused = await cli('builder', 'stop', 'w/A1');
  assert.equal(reused.code, 1);
  assert.match(reused.err, /^A1's builder isn't running/);
  assert.ok(alive(other.root));
});

test("land stop on the Merge tap's land stops it and its suite, takes it out of the land queue, and the card's Merge shows again", async (t) => {
  const run = await fakeRun(t);
  setA1({ merge_ready: { branch: 'A1', at: '2026-11-05T10:00:00.000Z', tapped: '2026-11-05T11:00:00.000Z' }, land: { state: 'landing', since: now(), run: { pid: run.land } } });
  write(kick('landing', 'A1'), { pid: run.land, at: now(), merge: true });
  write(kick('land.queue', `${String(Date.now()).padStart(15, '0')}-000000-${run.land}`), { card: 'A1' });
  const r = await cli('land', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: land stopped by orchestrator\n/);
  assert.ok(![run.land, run.suite].some(alive), 'the land and its suite are gone');
  assert.equal(fs.existsSync(kick('landing', 'A1')), false);
  assert.deepEqual(fs.readdirSync(kick('land.queue')), []);
  const item = read(waveFile()).items.find((i) => i.id === 'A1');
  assert.ok(item.merge_ready.stopped > item.merge_ready.tapped);
  assert.equal(item.land.state, 'verified', "it waits for the owner's Merge again");
  assert.deepEqual(thread().map((l) => l.text), ['land stopped by orchestrator']);
  const again = await cli('land', 'stop', 'w/A1');
  assert.equal(again.code, 1);
  assert.match(again.err, /^A1 has no land running/);
});

// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
test("land stop and item stall on a land the pass started stop its process and its suite, and the land reads failed, so no pass starts it again", async (t) => {
  const build = { started: '2026-11-05T08:00:00.000Z', done: '2026-11-05T09:00:00.000Z', handed_back: '2026-11-05T09:00:00.000Z', kind: 'claude', session: { id: 's1', at: '2026-11-05T08:00:01.000Z' }, finished: { at: '2026-11-05T09:00:00.000Z', text: 'Built it.' }, worktree: { path: home } };
  for (const command of [['land', 'stop', 'w/A1'], ['item', 'stall', 'w/A1', '--reason', 'Its suite hangs']]) {
    const run = await fakeRun(t);
    setA1({ lane: 'progress', land: { state: 'landing', since: now(), run: { pid: run.land } } });
    write(recordFile(), build);
    write(kick('landing', 'A1'), { pid: run.land, at: now() });
    const r = await cli(...command);
    assert.equal(r.code, 0, r.err);
    assert.ok(![run.land, run.suite].some(alive), 'the land and its suite are gone');
    assert.equal(fs.existsSync(kick('landing', 'A1')), false);
    const { land } = read(waveFile()).items.find((i) => i.id === 'A1');
    assert.deepEqual([land.state, land.reason], ['failed', 'its land was stopped'], command.join(' '));
    assert.equal(read(recordFile()).rerun, undefined, 'its builder is not resumed');
  }
  assert.deepEqual(thread().map((l) => l.text), ['land stopped by orchestrator', 'stalled by orchestrator: Its suite hangs']);
});

test("land stop on a headless builder's land stops that builder, and refuses a land that is fast-forwarding main or runs in a session the board did not launch", async (t) => {
  const run = await fakeRun(t, { nested: true });
  setA1({ lane: 'progress', land: { state: 'landing', since: now(), run: { pid: run.land } } });
  write(recordFile(), { started: now(), kind: 'claude', session: { pid: run.root, at: now() } });
  write(kick('landing', 'A1'), { pid: run.land, at: now() });
  write(kick('land.lock'), { card: 'A1', pid: run.land, at: now() });
  const locked = await cli('land', 'stop', 'w/A1');
  assert.equal(locked.code, 1);
  assert.match(locked.err, /^A1 is fast-forwarding main now/);
  assert.ok(alive(run.land));
  fs.rmSync(kick('land.lock'));

  write(recordFile(), { started: now(), kind: 'claude' });
  const session = await cli('land', 'stop', 'w/A1');
  assert.equal(session.code, 1);
  assert.match(session.err, /^A1's land runs in a session the board didn't launch/);

  write(recordFile(), { started: now(), kind: 'claude', session: { pid: run.root, at: now() } });
  const r = await cli('land', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: land stopped by orchestrator\n/);
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the builder, its land and its suite are gone');
  assert.equal(read(recordFile()).stopped.run, 'land');
  const { land } = read(waveFile()).items.find((i) => i.id === 'A1');
  assert.deepEqual([land.state, land.reason], ['failed', 'its run was stopped']);
});

// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md: the earliest bump first, as every queue takes it.
test('a bump orders the land queue: a bumped land goes ahead of the ones asked before it, the earliest bump first, and a running land is never stopped', async (t) => {
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  const order = [];
  // #1 holds the lock until the bump is made, however long a loaded host takes to queue the rest.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const hold = holdingLandLock('#1', () => held.then(() => order.push('#1')));
  const queued = [];
  for (const [card, first] of [['#2', null], ['#3', '2026-11-05T10:00:00.000Z'], ['#4', null], ['#5', '2026-11-05T11:00:00.000Z']]) {
    queued.push(holdingLandLock(card, async () => { order.push(card); }, { site: '/s', key: `w/${card.slice(1)}`, first }));
  }
  await until(() => landQueue().length === 5, 'every land is queued');
  assert.deepEqual(landQueue().map((q) => [q.card, q.running, Boolean(q.first)]), [['#1', true, false], ['#3', false, true], ['#5', false, true], ['#2', false, false], ['#4', false, false]]);
  // The orchestrator's bump of a land already waiting moves it ahead of the unbumped, behind the earlier bumps; #1 keeps running.
  assert.equal(moveQueuedLand('/s', 'w/4', '2026-11-05T12:00:00.000Z'), 1);
  assert.equal(moveQueuedLand('/s', 'w/9', '2026-11-05T12:00:00.000Z'), 0);
  release();
  await Promise.all([hold, ...queued]);
  assert.deepEqual(order, ['#1', '#3', '#5', '#4', '#2']);
});

test('item bump moves a queued land first with a thread line, and land queue lists the queue', async (t) => {
  write(kick('land.queue', `${'1'.padStart(15, '0')}-000000-${process.pid}`), { card: 'B9', site: site('first-by-name'), key: 'w/B9', first: null });
  write(kick('land.queue', `${'2'.padStart(15, '0')}-000001-${process.pid}`), { card: 'A1', site: site('orch'), key: 'w/A1', first: null });
  write(kick('land.lock'), { card: 'C3', pid: process.pid, at: now() });
  const before = await cli('land', 'queue');
  assert.equal(before.code, 0, before.err);
  assert.equal(before.out, 'C3 landing now\n1. B9\n2. A1\n');
  const bumped = await cli('item', 'bump', 'w/A1');
  assert.equal(bumped.code, 0, bumped.err);
  assert.equal(bumped.out, 'A1 bumped: its land moved first\n');
  assert.deepEqual(eventLog(site('orch')).slice(-1).map((e) => [e.kind, e.data.key]), [['card-bump', 'w/A1']]);
  assert.deepEqual(thread().map((l) => l.text), ['land moved first by orchestrator']);
  assert.equal((await cli('land', 'queue')).out, 'C3 landing now\n1. A1 (bumped)\n2. B9\n');
  fs.rmSync(kick('land.lock'));
  fs.rmSync(kick('land.queue'), { recursive: true });
  assert.equal((await board('--site', 'orch', 'land', 'queue')).out, 'no land queued\n');
  // A bump with no land queued is the board's bump alone.
  assert.equal((await board('--site', 'orch', 'item', 'bump', 'w/A1')).out, 'A1 bumped\n');
});

test('one function words every stop, and a stopped build reads it as its status, waiting on the orchestrator from the stop', async () => {
  assert.equal(stoppedWords('land'), 'land stopped by orchestrator');
  assert.equal(stoppedWords('build'), 'build stopped by orchestrator');
  const started = '2026-11-05T10:00:00.000Z';
  const stop = '2026-11-05T10:20:00.000Z';
  const card = (record, alive = { 'w/A1': true }) => buildBoard({
    fromWaves: true, now: Date.parse('2026-11-05T10:21:00.000Z'), alive,
    files: [{ slug: 'w', agents: { A1: { main: record } }, itemFile: { items: [{ id: 'A1', title: 'One', lane: 'progress' }] } }],
  }).items[0];
  const stopped = card({ kind: 'claude', started, stopped: { run: 'build', at: stop } });
  assert.deepEqual([stopped.lane, stopped.builder.stopped, stopped.builder.alive, stopped.builder.stale, stopped.builder.silentSince], ['progress', 'build stopped by orchestrator', false, true, stop]);
  assert.deepEqual([stopped.waits[0].kind, stopped.waits[0].since], ['stale', stop]);
  // A build started again after the stop reads as it runs.
  const restarted = card({ kind: 'claude', started: '2026-11-05T10:20:30.000Z', stopped: { run: 'build', at: stop } });
  assert.deepEqual([restarted.builder.stopped, restarted.builder.alive], [null, true]);
});

test("a held card's stopped land reads land stopped by orchestrator in In Review until the next Merge tap", async () => {
  const card = (merge_ready) => buildBoard({
    fromWaves: true, branch: 'main',
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'A1', title: 'One', branch: 'A1', merge_ready }] } }],
    threads: { 'w/A1': [{ ts: '2026-11-05T11:01:00.000Z', who: 'claude', text: 'land stopped by orchestrator' }] },
  }).items[0];
  const stopped = card({ branch: 'A1', at: '2026-11-05T10:00:00.000Z', tapped: '2026-11-05T11:00:00.000Z', stopped: '2026-11-05T11:01:00.000Z' });
  assert.deepEqual([stopped.lane, stopped.merging, stopped.action?.kind], ['review', false, 'merge']);
  assert.deepEqual(stopped.landStopped, { words: 'land stopped by orchestrator', at: '2026-11-05T11:01:00.000Z' });
  assert.equal(card({ branch: 'A1', at: '2026-11-05T10:00:00.000Z', tapped: '2026-11-05T11:02:00.000Z', stopped: '2026-11-05T11:01:00.000Z' }).landStopped, null);
});

test('the server never relaunches a build the orchestrator stopped: it stays tracked, handed back', async () => {
  const launch = async () => assert.fail('a stopped build is not relaunched');
  const handBack = async () => assert.fail('a stop writes its own thread line');
  const tracked = { 'w/A': { model: 'opus', pid: 7, relaunched: false } };
  const next = await reviveBuilders(tracked, new Set(['w/A']), { launch, handBack, alive: () => false, stopped: new Set(['w/A']) });
  assert.deepEqual(next, { 'w/A': { ...tracked['w/A'], handedBack: true } });
});

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
test("item stall stops the card's run with everything under it, keeps its record open and stopped, flags the card with the reason and says so in its thread", async (t) => {
  const run = await fakeRun(t, { nested: true });
  setA1({ lane: 'progress', land: { state: 'fixing', since: now(), from: 'land', reason: 'tests failed' } });
  write(recordFile(), { started: new Date(Date.now() - 60_000).toISOString(), kind: 'claude', session: { id: 's1', pid: run.root, at: now() }, worktree: { path: '/w/A1' } });
  const r = await cli('item', 'stall', 'w/A1', '--reason', 'Crashed twice on the same test');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1 stalled: Crashed twice on the same test\n/);
  assert.match(r.out, new RegExp(`stopped ${run.root} `));
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the builder and its suite are gone');
  const record = read(recordFile());
  assert.deepEqual([record.stopped.run, record.done, record.worktree.path], ['build', undefined, '/w/A1']);
  const item = read(waveFile()).items.find((i) => i.id === 'A1');
  assert.deepEqual([item.lane, item.stalled.reason, typeof item.stalled.at], ['progress', 'Crashed twice on the same test', 'string']);
  assert.equal(item.land.state, 'failed', 'no builder is fixing its land');
  assert.deepEqual(thread().map((l) => [l.who, l.text]), [['claude', 'stalled by orchestrator: Crashed twice on the same test']]);

  // A run already gone has nothing to stop; the card is flagged all the same.
  setA1({ stalled: undefined });
  write(recordFile(), { started: now(), kind: 'claude' });
  const gone = await cli('item', 'stall', 'w/A1', '--reason', 'Gone twice');
  assert.equal(gone.code, 0, gone.err);
  assert.equal(gone.out, 'A1 stalled: Gone twice\n');
  assert.equal(read(recordFile()).stopped.run, 'build');
  assert.equal(read(waveFile()).items.find((i) => i.id === 'A1').stalled.reason, 'Gone twice');

  setA1({ stalled: undefined });
  const waiting = await cli('item', 'stall', 'w/A1', '--reason', 'rerun once the host is quiet');
  assert.equal(waiting.code, 1);
  assert.match(waiting.err, /--blocked-until/);
  assert.equal(read(waveFile()).items.find((i) => i.id === 'A1').stalled, undefined);

  const bare = await cli('item', 'stall', 'w/A1');
  assert.equal(bare.code, 1);
  assert.match(bare.err, /--reason/);
});
