import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import * as runs from './runs.mjs';
import { baseRepo, madeOnce } from './made-once.mjs';
import { readLanders } from './run-files.mjs';
import { cardName } from './cards.mjs';
import { handingBack, landingAlone } from './land-marker.mjs';
import { passNews } from './builder-news.mjs';
import { markPaused, requestPause } from './build-resume.mjs';
import { boardSteps } from './board-steps.mjs';
import { usageGate } from '../shared/usage-gate.mjs';
import { asActor,ORCHESTRATOR } from './actor.mjs';
import { launchRun } from './headless.mjs';
import { stopAgent } from './stop.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { tellOnWrite } from './files.mjs';
import { builderProgress, builderResume, handBackCalls, recordCall, threadFile, verifyCalls, writeBrief } from './store.mjs';

// docs/adr/2026-11-17-2345-a-board-launched-run-lives-in-one-runs-module.md
// A run's lifecycle through runs.mjs alone, with a fake launcher and no board server.

// The scratch HOME, emptied of what an earlier test left.
function emptyHome() {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  return home;
}

// The agents launched through launch, in order in runs, each {kind, model, cwd, prompt, resume, pid, sessionId}. Each agent's
// process is a node, leading its own process group, that idles until gone(pid) ends it or the test ends; its log opens
// with the init event that names its session, as Claude's does.
function launcher(t) {
  const launched = [];
  const children = new Map();
  async function launch({ kind, model, cwd, prompt, resume, log }) {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
    children.set(child.pid, child);
    await once(child, 'spawn');
    const sessionId = `sess-${launched.length + 1}`;
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId }) + '\n');
    launched.push({ kind, model, cwd, prompt, resume, pid: child.pid, sessionId });
    return { pid: child.pid, sessionId, log };
  }
  async function gone(pid) {
    const child = children.get(pid);
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  // A land's own process (land-pass.mjs startLand), as a launch of kind land on its card.
  const startLand = (_site, key) => launch({ kind: 'land', model: undefined, cwd: undefined, prompt: key, resume: undefined, log: path.join(home, '.claude', 'kickflip', 'logs', `lander-${key.replace('/', '__')}.log`) });
  t.after(() => Promise.all([...children.keys()].map(gone)));
  return { launched, launch, startLand, gone };
}

// A folder holding origin, a repo with a base commit, and clone, its clone.
const originAndClone = madeOnce((dir) => {
  baseRepo(path.join(dir, 'origin'), { 'a.txt': 'a\n' });
  execFileSync('git', ['clone', '--quiet', path.join(dir, 'origin'), path.join(dir, 'clone')]);
});
// A board "shop" (slug t) on a git repo, with items in its item file. → {site, data, repo}
function board(items) {
  emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  originAndClone(home);
  const repo = path.join(home, 'clone');
  execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', path.join(home, 'origin')]);
  const kickflip = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(kickflip, { recursive: true });
  fs.writeFileSync(path.join(kickflip, 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const go_ahead = { by: 'tap', at: '2026-11-01T09:00:00.000Z' };
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: items.map((item) => ({ go_ahead, ...item })) }));
  return { site, data, repo };
}

const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const built = (site) => async () => buildBoard(await readSnapshot(site, await outsideData(site), { items: true })).items;
// The news the run of record has yet to read, each [from, text].
const waitingNews = (site, { told }) => (told ? readJSON(path.join(site, 'data', 'run-notes', told)).entries : []).filter((e) => !e.read).map((e) => [e.from, e.text]);
const lines = (site, key) => (fs.existsSync(threadFile(site, key)) ? fs.readFileSync(threadFile(site, key), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);

test("a build's run starts, reads alive, is relaunched once when its process dies, and is handed back the second time", async (t) => {
  const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
  const { launched, launch, gone } = launcher(t);
  const logged = [];
  const io = { launch, log: (entry) => logged.push(entry) };
  const tracked = () => readJSON(path.join(data, 'headless-builders.json'))['t/B1'];

  const { started } = await runs.start(site, 't/B1', 'build', io);
  assert.equal(runs.startResult(started), 'started');
  assert.equal(launched.length, 1, 'the build launches its builder');
  assert.match(launched[0].prompt, /builder_start \{"key":"t\/B1","kind":"build"/);
  assert.deepEqual([tracked().pid, tracked().relaunched], [launched[0].pid, false]);
  assert.equal((await runs.alive(site))['t/B1'], true);

  await runs.revive(site, built(site), io);
  assert.equal(launched.length, 1, 'a live builder is left running');

  await gone(launched[0].pid);
  await runs.revive(site, built(site), io);
  assert.equal(launched.length, 2, 'its first exit with the record open relaunches it');
  assert.deepEqual([tracked().pid, tracked().relaunched], [launched[1].pid, true]);
  assert.equal(logged.find((e) => e.call === 'relaunch')?.result, 'relaunched');

  await gone(launched[1].pid);
  await runs.revive(site, built(site), io);
  assert.equal(launched.length, 2, 'its second exit launches nothing');
  assert.equal(tracked().handedBack, true);
  assert.equal((await runs.alive(site))['t/B1'], false, 'the card reads its run stopped');
  assert.ok(lines(site, 't/B1').some((m) => m.line === 'exited-twice'));
  assert.match(lines(site, 't/B1').find((m) => m.line === 'planner-ended')?.text ?? '', /^Builder ended after \d+ s: its process ended without a result$/);
});

// [Only the pull starts a ready task](../docs/adr/2026-12-26-0430-only-the-pull-starts-a-ready-task.md)
test('a start on a task blocked since the board was read launches nothing, keeps the block and leaves the task where it was, unbumped', async (t) => {
  for (const [fields, by] of /** @type {[object, string][]} */ ([
    [{ phase: 'ready', held: true }, 'by the owner'], [{ phase: 'ready', deps: ['B2'] }, 'by B2'], [{ phase: 'ready', blocked_until: 'the API ships' }, 'until the API ships'],
    [{ lane: 'progress', phase: 'building', deps: ['B2'] }, 'by B2'],
  ])) {
    const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'todo', ...fields }, { id: 'B2', title: 'fix(board): two', lane: 'todo' }]);
    const { launched, launch } = launcher(t);
    const before = readJSON(path.join(data, 'items.json'));
    const { held, started } = await runs.start(site, 't/B1', 'build', { launch, log: () => {} });
    assert.deepEqual([held, runs.startResult(started), launched], [true, 'held', []], by);
    assert.deepEqual(readJSON(path.join(data, 'items.json')), before, by);
    assert.deepEqual(lines(site, 't/B1').map((m) => m.text), [`Start blocked: it is blocked ${by}`]);
    assert.equal(fs.existsSync(path.join(data, 'events.jsonl')), false, 'no bump');
  }
});

// Each way a card's finish runs in a process of its own, marked (land-marker.mjs).
/** @type {[string, (card: string, fn: () => Promise<void>) => Promise<unknown>][]} */
const FINISHES = [['land', landingAlone], ["rebase run's hand-back", handingBack]];

test("a build whose process is gone reads working while its card's land or hand-back runs, and silent once that ends", async (t) => {
  for (const [what, running] of FINISHES) {
    const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
    const { launched, launch, gone } = launcher(t);
    await runs.start(site, 't/B1', 'build', { launch });
    const file = path.join(data, 'agents', 'B1.json');
    // Silent far longer than a builder may be, its log too.
    const [record, long] = [readJSON(file), new Date('2026-01-01T00:00:00.000Z')];
    fs.writeFileSync(file, JSON.stringify({ ...record, started: long.toISOString() }));
    await gone(launched[0].pid);
    fs.utimesSync(path.join(home, '.claude', 'kickflip', 'logs', record.session.log), long, long);
    // The whole snapshot, which reads each run's process (runs.mjs alive).
    const stale = async () => buildBoard(await readSnapshot(site, await outsideData(site))).items.find((c) => c.key === 't/B1').builder.stale;
    await running(await cardName(site, 't/B1'), async () => {
      assert.equal((await runs.alive(site))['t/B1'], true, what);
      assert.equal(await stale(), false, what);
    });
    assert.equal(await stale(), true, `${what}: gone with nothing running`);
  }
});

test("a build whose process is gone isn't due a launch while its card's land or hand-back runs, and is once that ends", async (t) => {
  for (const [what, running] of FINISHES) {
    const { site } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
    const { launched, launch, gone } = launcher(t);
    await runs.start(site, 't/B1', 'build', { launch });
    await gone(launched[0].pid);
    const due = async () => launchesDue(await built(site)(), await runs.launchState(site, { home })).map((d) => d.run);
    await running(await cardName(site, 't/B1'), async () => assert.deepEqual(await due(), [], what));
    assert.deepEqual(await due(), ['relaunch'], `${what}: gone with nothing running`);
  }
});

// [One rule says what happens to a run that died](../docs/adr/2026-12-31-1530-one-rule-says-what-happens-to-a-run-that-died.md)
test("a build that died at the usage limit is due its relaunch while Keep going covers that limit, as the minute's pass launches it, and pauses without", async (t) => {
  for (const going of [true, false]) {
    const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
    const { launched, launch, gone } = launcher(t);
    await runs.start(site, 't/B1', 'build', { launch });
    const until = new Date(Date.now() + 3600_000).toISOString();
    if (going) fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ keepGoing: { window: 'five_hour', until } }));
    const { log } = readJSON(path.join(data, 'headless-builders.json'))['t/B1'];
    fs.appendFileSync(log, JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: until } }) + '\n');
    await gone(launched[0].pid);
    assert.deepEqual(launchesDue(await built(site)(), await runs.launchState(site, { home })).map((d) => d.run), going ? ['relaunch'] : []);
    await runs.revive(site, built(site), { launch });
    assert.deepEqual([launched.length, readJSON(path.join(data, 'agents', 'B1.json')).pause?.until], going ? [2, undefined] : [1, until]);
  }
});

// One Auto check: the launch passes over what is due.
async function check(site, io) {
  const items = await built(site)();
  return runs.tick(site, items, io, launchesDue(items, await runs.launchState(site, { home })));
}

// [One rule says whether a run works](../docs/adr/2026-12-31-1148-one-rule-says-whether-a-run-works.md)
// A build's land, and a rebase or CI fix run's `builder done`, outlive the session that started them: a resume then
// would put a second session in the worktree they work in.
test("a build paused while its land or hand-back runs resumes once that ends, not before, and the board's lateness wakes nobody meanwhile", async (t) => {
  for (const [what, running] of FINISHES) {
    const { site } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
    const { launched, launch, gone } = launcher(t);
    const io = { launch };
    await runs.start(site, 't/B1', 'build', io);
    const launchWaits = async () => {
      const items = await built(site)();
      return boardSteps([], items, launchesDue(items, await runs.launchState(site, { home })), usageGate({})).map((w) => w.next);
    };
    await running(await cardName(site, 't/B1'), async () => {
      await requestPause(site, 't/B1', { cause: 'usage', words: 'usage limit' });
      await markPaused(site, 't/B1');
      assert.deepEqual(await launchWaits(), [], `${what}: its session still up`);
      await gone(launched[0].pid);
      await check(site, io);
      await check(site, io);
      assert.equal(launched.length, 1, `${what}: nothing starts beside it`);
      assert.deepEqual(await launchWaits(), [], what);
    });
    await check(site, io);
    assert.equal(launched.length, 2, `${what}: resumed once it ends`);
    assert.match(launched[1].prompt, /pause/, what);
  }
});

test("an open build marked to rerun while its hand-back runs resumes once that ends, the next minute looking again", async (t) => {
  const { site } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
  const { launched, launch, gone } = launcher(t);
  const io = { launch };
  await runs.start(site, 't/B1', 'build', io);
  await gone(launched[0].pid);
  await asActor(ORCHESTRATOR, () => builderResume(site, 't/B1', 'Rename it'));
  await handingBack(await cardName(site, 't/B1'), async () => {
    assert.equal((await check(site, io)).refused, true);
    assert.equal(launched.length, 1);
  });
  await check(site, io);
  assert.equal(launched.length, 2);
});

test("a lander whose session is gone isn't handed back while its card's land runs", async (t) => {
  const b = landedOn({ state: 'landing', run: { pid: process.pid } });
  const lander = path.join(b.data, 'agents', 'R1@lander.json');
  const session = { id: 'sess-l', pid: 2 ** 22 + 12345, log: 'l.log', at: '2026-12-20T09:31:00.000Z' };
  fs.writeFileSync(lander, JSON.stringify({ label: 'Lander', kind: 'claude', model: 'opus', started: '2026-12-20T09:30:00.000Z', session }));
  fs.writeFileSync(path.join(b.data, 'landers.json'), JSON.stringify({ 't/R1': { verified: '2026-12-20T09:30:00.000Z', at: session.at, pid: session.pid, log: '', relaunched: 0, session: true } }));
  const io = { launch: () => assert.fail('no agent launches'), startLand: () => assert.fail('no land starts') };
  const tick = async () => runs.tick(b.site, await built(b.site)(), io, []);
  const handedBack = () => Boolean(readJSON(lander).done);
  await landingAlone(await cardName(b.site, 't/R1'), async () => {
    await tick();
    assert.equal(handedBack(), false);
  });
});

test("a session starts no builder over a board's build whose hand-back runs, its process gone", async (t) => {
  const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
  const { launched, launch, gone } = launcher(t);
  await runs.start(site, 't/B1', 'build', { launch });
  // Checked in: the record its agent has taken up names no dispatch, and reads started since its session was recorded.
  const file = path.join(data, 'agents', 'B1.json');
  const { dispatched: _, ...taken } = readJSON(file);
  fs.writeFileSync(file, JSON.stringify({ ...taken, started: new Date(Date.parse(taken.session.at) + 1000).toISOString() }));
  await gone(launched[0].pid);
  await handingBack(await cardName(site, 't/B1'), async () => {
    await assert.rejects(runs.startBuilder(site, 't/B1', { kind: 'build', dispatch: 'session' }), /start no second builder/);
    assert.equal(await runs.unstarted(site, 't/B1'), false, 'and no pull starts it');
  });
  assert.equal(await runs.unstarted(site, 't/B1'), true);
});

// [One rule says whether a run works](../docs/adr/2026-12-31-1148-one-rule-says-whether-a-run-works.md)
// A rebase or CI fix run's `builder done` outlives its session, which a resume would take the worktree from.
test("builder resume on a build whose process is gone while its hand-back runs keeps the words, starting no second session, and gives them to a builder once it ends", async (t) => {
  // How the hand-back leaves the task: refused, the record open; or done, the record closed and its pull request open.
  const ends = {
    refused: () => {},
    pushed: (data) => {
      const [file, items] = [path.join(data, 'agents', 'B1.json'), path.join(data, 'items.json')];
      fs.writeFileSync(file, JSON.stringify({ ...readJSON(file), done: new Date().toISOString() }));
      fs.writeFileSync(items, JSON.stringify({ items: readJSON(items).items.map((i) => ({ ...i, lane: 'review', prs: [{ number: 7 }] })) }));
    },
  };
  for (const [how, end] of Object.entries(ends)) {
    const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
    const { launched, launch, gone } = launcher(t);
    const io = { launch };
    await runs.start(site, 't/B1', 'build', io);
    const card = await cardName(site, 't/B1');
    const record = () => readJSON(path.join(data, 'agents', 'B1.json'));
    await handingBack(card, async () => {
      assert.deepEqual(await asActor(ORCHESTRATOR, () => builderResume(site, 't/B1', 'Rename it')), { running: true }, `${how}: a live session reads them as news`);
      await gone(launched[0].pid);
      assert.deepEqual(await asActor(ORCHESTRATOR, () => builderResume(site, 't/B1', 'And blue')), { running: false, waits: 'run' }, how);
      await check(site, io);
      await check(site, io);
      assert.deepEqual([launched.length, record().rerun], [1, undefined], `${how}: nothing starts beside the hand-back`);
      end(data);
    });
    await check(site, io);
    await check(site, io);
    assert.equal(launched.length, 2, `${how}: one builder, once it ends`);
    assert.match(launched[1].prompt, /And blue/, how);
    assert.equal(readJSON(path.join(data, 'items.json')).items[0].resume_waits, undefined, how);
  }
});

test("a rebase run whose process is gone isn't relaunched while its hand-back runs, and is once that ends", async (t) => {
  const { site, data } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress' }]);
  const { launched, launch, startLand, gone } = launcher(t);
  const io = { launch, startLand };
  await runs.start(site, 't/B1', 'build', io);
  const file = path.join(data, 'agents', 'B1.json');
  fs.writeFileSync(file, JSON.stringify({ ...readJSON(file), label: 'Rebase' }));
  const tracked = path.join(data, 'headless-builders.json');
  fs.writeFileSync(path.join(data, 'rebases.json'), JSON.stringify({ 't/B1': { ...readJSON(tracked)['t/B1'], conflict: 'aaa@main' } }));
  fs.writeFileSync(tracked, '{}');
  await gone(launched[0].pid);
  const tick = async () => runs.tick(site, await built(site)(), io, []);
  await handingBack(await cardName(site, 't/B1'), async () => {
    assert.equal((await tick()).refused, true, 'the next minute looks again');
    assert.equal(launched.length, 1);
  });
  await tick();
  assert.equal(launched.length, 2);
});

test("the orchestrator's stop marks the board-launched builder, so revive never relaunches it; a run's own stop closes its record", async (t) => {
  const { site, data } = board([{ id: 'S1', title: 'fix(board): stop me', lane: 'progress' }, { id: 'S2', title: 'fix(board): close me', lane: 'progress' }]);
  const { launched, launch } = launcher(t);
  const io = { launch };
  await runs.start(site, 't/S1', 'build', io);
  const { pid } = launched[0];

  // A grace with no end: the stop returns only once all it stopped is gone.
  const { lines: said } = await stopAgent(site, 't/S1', { grace: Infinity });
  assert.match(said[0], /: build stopped by orchestrator$/);
  assert.ok(said.some((l) => l.startsWith(`stopped ${pid} `)), said.join('\n'));
  assert.throws(() => process.kill(pid, 0), 'its process is gone');
  assert.ok(lines(site, 't/S1').some((m) => m.line === 'run-stopped'));

  await runs.revive(site, built(site), io);
  assert.equal(launched.length, 1, 'a stopped run is never relaunched');
  assert.equal(readJSON(path.join(data, 'headless-builders.json'))['t/S1'].handedBack, true);
  await assert.rejects(stopAgent(site, 't/S1'), /isn't running/);
  /** @type {any} */
  const again = await launchRun(site, /** @type {any} */ ({ key: 't/S1' }), /** @type {any} */ ({ launch }));
  assert.deepEqual([again.runEnded, launched.length], [true, 1], 'nor by a launch decided before the stop');

  await runs.start(site, 't/S2', 'build', io);
  const file = await runs.stop(site, 't/S2', { note: 'Closed by hand' });
  assert.equal(readJSON(file).note, 'Closed by hand');
  assert.equal(typeof readJSON(file).done, 'string', 'the record is closed');
});

test("tick starts a verified card's land as its own process, starts it again once when it exits, and faults it the second time", async (t) => {
  const { site, data, repo } = board([{ id: 'H1', title: 'fix(board): verified', lane: 'progress', land: { state: 'verified', since: '2026-11-14T03:54:50.052Z' } }]);
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(data, 'agents', 'H1.json'), JSON.stringify({ started: '2026-11-13T20:00:00.000Z', done: '2026-11-13T21:00:00.000Z', kind: 'claude', model: 'opus', calls: [{ at: '2026-11-13T20:30:00.000Z', text: 'Kept it small' }], handed_back: '2026-11-13T21:00:00.000Z', verified: { at: '2026-11-14T03:54:50.052Z' }, worktree: { path: worktree, branch: 'H1', repo } }));
  const { launched, startLand, gone } = launcher(t);
  const io = { startLand, launch: () => assert.fail('no agent launches for a plain land') };
  // A paused board and a busy host hold agents, never a land.
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'machine-state.json'), JSON.stringify({ state: 'busy', reason: 'load high' }));
  const landers =() => readJSON(path.join(data, 'landers.json'))['t/H1'];
  const tick = async () => tickOver(site, buildBoard(await readSnapshot(site, await outsideData(site))).items, io);

  assert.equal((await tick()).refused, true, 'the minute check looks at the land again');
  assert.deepEqual(launched.map((l) => [l.kind, l.prompt]), [['land', 't/H1']], 'the verified card gets its land');
  await tick();
  assert.equal(launched.length, 1, 'a pass while it runs starts no second');
  assert.deepEqual([landers().pid, landers().relaunched], [launched[0].pid, 0]);
  assert.equal((await runs.alive(site))['t/H1'], true);

  await gone(launched[0].pid);
  await tick();
  assert.equal(launched.length, 2, 'its first exit relaunches it');
  assert.deepEqual([launched[1].kind, landers().relaunched], ['land', 1]);

  await gone(launched[1].pid);
  await tick();
  assert.equal(launched.length, 2, 'its second exit launches nothing');
  const stored = () => readJSON(path.join(data, 'items.json')).items[0].land;
  assert.deepEqual([stored().state, stored().reason], ['failed', 'its merge stopped twice before it finished']);
  await tick();
  assert.deepEqual(lines(site, 't/H1').filter((m) => m.line === 'exited-twice').map((m) => m.text), ['Its merge run exited twice unfinished; it waits on the orchestrator'], 'said once');
  await runs.restartLander(site, 't/H1');
  assert.deepEqual([stored().state, landers()], ['verified', undefined], 'the lander command puts it back to land');
  await tick();
  assert.deepEqual([launched.length, landers().relaunched], [3, 0], 'as a first launch, its relaunch to spend again');
});

// [Every surface reads the stored land state](../docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md)
// R1's verified build, closed and handed back, whose stored land is land; record adds to its record.
function landedOn(land, record = {}) {
  const b = board([{ id: 'R1', title: 'fix(board): restart', lane: 'progress', ...(land ? { land: { since: '2026-12-20T10:00:00.000Z', ...land } } : {}) }]);
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  const file = path.join(b.data, 'agents', 'R1.json');
  fs.writeFileSync(file, JSON.stringify({ started: '2026-12-20T08:00:00.000Z', done: '2026-12-20T09:00:00.000Z', handed_back: '2026-12-20T09:00:00.000Z', kind: 'claude', model: 'opus', session: { id: 'sess-r', pid: 2 ** 22 + 12345, log: 'x.log', at: '2026-12-20T08:00:01.000Z' }, verified: { at: '2026-12-20T09:30:00.000Z' }, worktree: { path: worktree, branch: 'R1', repo: b.repo }, ...record }));
  return { ...b, record: () => readJSON(file), land: () => readJSON(path.join(b.data, 'items.json')).items[0].land };
}

test('the lander command takes a land in any state whose commands name it, and refuses a running or a missing one', async () => {
  for (const land of [{ state: 'verified' }, { state: 'failed', reason: 'tests failed' }, { state: 'unpushed', base: 'main', error: 'no route' }]) {
    const b = landedOn(land);
    await runs.restartLander(b.site, 't/R1');
    assert.equal(b.land().state, 'verified', `${land.state} waits to land again`);
  }
  const fixing = landedOn({ state: 'fixing', from: 'land', reason: 'tests failed' }, { rerun: { at: '2026-12-20T10:00:00.000Z', from: 'land', text: 'x' } });
  await passNews(fixing.site, 't/R1', { from: 'land', text: 'x' });
  assert.equal(waitingNews(fixing.site, fixing.record()).length, 1);
  await runs.restartLander(fixing.site, 't/R1');
  assert.deepEqual([fixing.land().state, fixing.record().rerun, waitingNews(fixing.site, fixing.record())], ['verified', undefined, []], 'its build lands as it is, its resume dropped');

  const running = landedOn({ state: 'landing', run: { pid: process.pid } });
  await assert.rejects(runs.restartLander(running.site, 't/R1'), /is landing: stop it with land stop first, or wait for it/);
  assert.equal(running.land().state, 'landing');
  const dead = landedOn({ state: 'landing', run: { pid: 2 ** 22 + 12345 } });
  await runs.restartLander(dead.site, 't/R1');
  assert.equal(dead.land().state, 'verified', "a landing whose process is gone is taken as its records leave it");

  const none = landedOn(null);
  await assert.rejects(runs.restartLander(none.site, 't/R1'), /has no open builder and no lander/);
  const unverified = landedOn({ state: 'failed', reason: 'x' }, { verified: undefined });
  await assert.rejects(runs.restartLander(unverified.site, 't/R1'), /has no verified build to land: send it back with builder resume/);
});

test('builder resume takes a land in any state whose commands name it, on a build that closed unmarked too, and keeps its words for a running one', async () => {
  for (const land of [{ state: 'verified' }, { state: 'failed', reason: 'tests failed' }, { state: 'unpushed', base: 'main', error: 'no route' }]) {
    const b = landedOn(land, { handed_back: undefined });
    assert.deepEqual(await builderResume(b.site, 't/R1', 'Fix the header'), { running: false });
    assert.deepEqual([b.land().state, b.land().from, b.record().rerun.text], ['fixing', 'orchestrator', 'Fix the header'], land.state);
  }
  const running = landedOn({ state: 'landing', run: { pid: process.pid } });
  assert.deepEqual(await builderResume(running.site, 't/R1', 'Fix the header'), { running: false, waits: 'land' });
  assert.deepEqual([running.land().state, running.record().rerun], ['landing', undefined]);
});

test("an unpushed land whose lander exits twice reads failed with what kept it from origin", async () => {
  const b = landedOn({ state: 'unpushed', base: 'main', error: 'no route' });
  fs.writeFileSync(path.join(b.data, 'landers.json'), JSON.stringify({ 't/R1': { verified: '2026-12-20T09:30:00.000Z', pid: 2 ** 22 + 12345, relaunched: 1 } }));
  await tickOver(b.site, buildBoard(await readSnapshot(b.site, await outsideData(b.site))).items, { launch: () => assert.fail('no third launch') });
  assert.deepEqual([b.land().state, b.land().reason], ['failed', "its merge stopped twice, and main didn't reach origin: no route"]);
});

// [A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)
test("a refused land's lander runs on its own record, resuming the builder's session there, and the builder's record keeps its session, calls and hand-back", async (t) => {
  const { site, data, repo } = board([{ id: 'H1', title: 'fix(board): verified', lane: 'progress', land: { state: 'verified', since: '2026-11-14T03:54:50.052Z', refused: 'tests failed in a.test.mjs' } }]);
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  const build = { label: 'Builder', started: '2026-11-13T20:00:00.000Z', done: '2026-11-13T21:00:00.000Z', kind: 'claude', model: 'opus', session: { id: 'sess-b', pid: 1, log: 'builder-H1.log', at: '2026-11-13T20:00:01.000Z' }, calls: [{ at: '2026-11-13T20:30:00.000Z', text: 'Kept it small' }], summary: 'Built it.', handed_back: '2026-11-13T21:00:00.000Z', verified: { at: '2026-11-14T03:54:50.052Z' }, worktree: { path: worktree, branch: 'H1', repo } };
  fs.writeFileSync(path.join(data, 'agents', 'H1.json'), JSON.stringify(build));
  const { launched, launch, gone } = launcher(t);
  const tick = async () => tickOver(site, buildBoard(await readSnapshot(site, await outsideData(site))).items, { launch });
  const lander = () => readJSON(path.join(data, 'agents', 'H1@lander.json'));
  // The build's record without its own notes' name, which keep each lander's brief.
  const kept = () => { const { told, ...rest } = readJSON(path.join(data, 'agents', 'H1.json')); return rest; };

  await tick();
  assert.deepEqual([launched.length, launched[0].resume], [1, 'sess-b'], "the land resumes the builder's own session");
  assert.equal(lander().session.pid, launched[0].pid);
  assert.deepEqual(kept(), build);

  await gone(launched[0].pid);
  await tick();
  assert.match(launched[1].prompt, /You are the headless lander/);
  assert.equal(lander().session.pid, launched[1].pid, 'a relaunch is a fresh lander on the same record');
  assert.deepEqual(kept(), build);
});

// docs/adr/2026-12-01-2300-a-busy-host-refusal-is-not-an-unfinished-lander-exit.md
test("a lander whose start a busy host refused spends no relaunch, whatever its log says, and one that ends later without a refusal does", async (t) => {
  const { site, data, repo } = board([{ id: 'B1', title: 'fix(board): busy', lane: 'progress', land: { state: 'verified', since: '2026-11-14T03:54:50.052Z', refused: 'tests failed in a.test.mjs' } }]);
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(data, 'agents', 'B1.json'), JSON.stringify({ started: '2026-11-13T20:00:00.000Z', done: '2026-11-13T21:00:00.000Z', kind: 'claude', model: 'opus', handed_back: '2026-11-13T21:00:00.000Z', verified: { at: '2026-11-14T03:54:50.052Z' }, worktree: { path: worktree, branch: 'B1', repo } }));
  const { launched, launch, gone } = launcher(t);
  const tick = async () => tickOver(site, buildBoard(await readSnapshot(site, await outsideData(site))).items, { launch });
  const machine = (state) => fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'machine-state.json'), JSON.stringify({ state, reason: state === 'busy' ? 'load high' : null }));
  const lander = async () => (await readLanders(site))['t/B1'];
  const start = () => runs.startBuilder(site, 't/B1', { label: 'Lander', kind: 'claude' });

  await tick();
  machine('busy');
  await assert.rejects(asActor(ORCHESTRATOR, start), { hold: 'busy' });
  assert.equal(fs.existsSync(path.join(data, 'held-starts.json')), false, "a refusal outside a run is no run's");
  await assert.rejects(asActor({ role: 'builder', run: { key: 't/B1', agent: 'lander', label: 'Lander' } }, start), { hold: 'busy' });
  await gone(launched[0].pid);
  assert.equal((await lander()).limited, true);

  machine('normal');
  await tick();
  assert.deepEqual([launched.length, (await lander()).relaunched], [2, 0], 'relaunched with its one relaunch unspent');
  await gone(launched[1].pid);
  assert.equal((await lander()).limited, false, 'the refusal was of the run before');
});

// [One rule says what happens to a run that died](../docs/adr/2026-12-31-1530-one-rule-says-what-happens-to-a-run-that-died.md)
test("a landing agent or rebase run that ends at the usage limit spends its one relaunch while Keep going covers that limit, and none without", async (t) => {
  const TS = '2026-11-14T03:54:50.052Z';
  const kinds = {
    'landers.json': { item: { land: { state: 'verified', since: TS, refused: 'tests failed in a.test.mjs' } }, record: { done: TS, handed_back: TS, verified: { at: TS } }, entry: { verified: TS, session: true } },
    'rebases.json': { item: { rebase_run: { pr: 5, base: 'main', conflict: 'a@main', at: TS } }, record: { label: 'Rebase' }, entry: { conflict: 'a@main' } },
  };
  for (const [name, { item, record, entry }] of Object.entries(kinds)) {
    for (const going of [true, false]) {
      const { site, data, repo } = board([{ id: 'B1', title: 'fix(board): one', lane: 'progress', ...item }]);
      const { launched, launch, gone } = launcher(t);
      const until = new Date(Date.now() + 3600_000).toISOString();
      if (going) fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ keepGoing: { window: 'five_hour', until } }));
      const atLimit = (log) => fs.appendFileSync(log, JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: until } }) + '\n');
      const log = path.join(home, 'first.log');
      atLimit(log);
      fs.writeFileSync(path.join(data, 'agents', 'B1.json'), JSON.stringify({ label: 'Builder', started: '2026-11-13T20:00:00.000Z', kind: 'claude', model: 'opus', worktree: { path: repo, branch: 'main', repo }, ...record }));
      fs.writeFileSync(path.join(data, name), JSON.stringify({ 't/B1': { ...entry, at: TS, pid: 2 ** 22 + 12345, log, relaunched: 0 } }));
      const now = () => readJSON(path.join(data, name))['t/B1'];
      const tick = async () => tickOver(site, await built(site)(), { launch });
      const spent = [];
      for (const times of [1, 2]) {
        await tick();
        spent.push([launched.length, now().relaunched]);
        if (launched.length < times) break;
        await gone(launched.at(-1).pid);
        atLimit(now().log);
      }
      assert.deepEqual(spent, going ? [[1, 1], [1, 1]] : [[1, 0], [2, 0]], `${name}, Keep going ${going ? 'on' : 'off'}`);
      assert.equal(lines(site, 't/B1').filter((m) => m.line === 'exited-twice').length, going ? 1 : 0, name);
    }
  }
});

test('restartLander drops the lander entry so the next tick launches it as a first, and refuses a card with no lander', async (t) => {
  const { site, data } = board([{ id: 'R1', title: 'fix(board): restart', lane: 'progress' }]);
  fs.writeFileSync(path.join(data, 'landers.json'), JSON.stringify({ 't/R1': { verified: 'v1', pid: 2 ** 22 + 12345, relaunched: 1 } }));
  await runs.restartLander(site, 't/R1');
  assert.equal(readJSON(path.join(data, 'landers.json'))['t/R1'], undefined);
  await assert.rejects(runs.restartLander(site, 't/R1'), /has no open builder and no lander/);
});

test("finish closes a helper's record with its result as the note, and refuses a builder's --text", async (t) => {
  const { site, data } = board([{ id: 'F1', title: 'fix(board): finish', lane: 'progress', next: 'Land it' }]);
  fs.writeFileSync(path.join(data, 'agents', 'F1@scan.json'), JSON.stringify({ started: '2026-11-17T10:00:00.000Z', kind: 'helper', label: 'Helper scan', task: 'Scan the files' }));
  fs.writeFileSync(path.join(data, 'agents', 'F1.json'), JSON.stringify({ started: '2026-11-17T09:00:00.000Z', kind: 'claude' }));
  class Usage extends Error {}
  const { file } = { file: await runs.finish(site, 't/F1', { agent: 'scan', text: 'Found two callers' }, { usage: Usage }) };
  assert.deepEqual([readJSON(file).note, typeof readJSON(file).done], ['Found two callers', 'string']);
  await assert.rejects(runs.finish(site, 't/F1', { text: 'Done' }, { usage: Usage }), Usage);
});

// docs/adr/2026-11-18-2030-a-launch-is-one-exclusive-claim.md
test('two passes launching the same run at once spawn one agent, and a run whose process is gone launches once again, however many race', async (t) => {
  const { site } = board([{ id: 'C1', title: 'fix(board): claimed', lane: 'progress' }]);
  const { launched, launch, gone } = launcher(t);
  const results = await Promise.all([launchRun(site, { key: 't/C1' }, { launch }), launchRun(site, { key: 't/C1' }, { launch })]);
  assert.equal(launched.length, 1, 'two servers pulling one card spawn one builder');
  assert.deepEqual(results.map((r) => r === null).sort(), [false, true], 'the loser is told it launched nothing');

  assert.equal(await launchRun(site, { key: 't/C1' }, { launch }), null, 'a later pass finds the builder alive');
  await gone(launched[0].pid);
  const again = await Promise.all([launchRun(site, { key: 't/C1' }, { launch }), launchRun(site, { key: 't/C1' }, { launch })]);
  assert.equal(launched.length, 2, 'its dead claim is taken over by one pass only');
  assert.equal(again.filter(Boolean).length, 1);
});

test("each agent of a card is its own claim, and a stop or a closed record frees it so the card's next run launches", async (t) => {
  const { site } = board([{ id: 'C2', title: 'fix(board): claims', lane: 'progress' }]);
  const { launched, launch } = launcher(t);
  await launchRun(site, { key: 't/C2' }, { launch });
  await launchRun(site, { key: 't/C2', agent: 'helper-a', kind: 'helper' }, { launch });
  assert.equal(launched.length, 2, 'a helper beside the builder claims on its own');

  await runs.markStopped(site, 't/C2', 'build');
  await launchRun(site, { key: 't/C2' }, { launch });
  assert.equal(launched.length, 3, 'a stopped run frees its claim while its process still dies');

  await runs.abandonLaunch(site, 't/C2', 'the launch failed');
  await launchRun(site, { key: 't/C2' }, { launch });
  assert.equal(launched.length, 4, 'a launch given up frees its claim');
});

// docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: the run each agent is stamped as.
test("a launch tells the agent seam each run's role and who it is stamped as", async (t) => {
  const { site } = board([{ id: 'C4', title: 'fix(board): roles', lane: 'progress' }]);
  const { launch } = launcher(t);
  const asked = [];
  const seen = (args) => { asked.push([args.role, args.run]); return launch(args); };
  await launchRun(site, { key: 't/C4' }, { launch: seen });
  await launchRun(site, { key: 't/C4', agent: 'helper-a', kind: 'helper' }, { launch: seen });
  await launchRun(site, { key: 't/C4', agent: 'grill', kind: 'grill', brief: { heading: 'Brief', text: 'Ask what the roles are.' } }, { launch: seen });
  assert.deepEqual(asked, [
    ['builder', { key: 't/C4', agent: 'main', label: 'Builder' }],
    ['builder', { key: 't/C4', agent: 'helper-a', label: 'Helper helper-a' }],
    ['planner', { key: 't/C4', agent: 'grill', label: 'Grill planner' }],
  ]);
});

test('a launch that rejects frees its claim, so the next pass tries again', async (t) => {
  const { site } = board([{ id: 'C3', title: 'fix(board): rejects', lane: 'progress' }]);
  const { launched, launch } = launcher(t);
  await assert.rejects(launchRun(site, { key: 't/C3' }, { launch: async () => { throw new Error('spawn claude ENOENT'); } }), /ENOENT/);
  assert.ok(await launchRun(site, { key: 't/C3' }, { launch }));
  assert.equal(launched.length, 1);
});

// docs/adr/2026-11-19-0500-a-launch-records-its-process-at-spawn.md
test('a launch cut off before its session id arrives leaves the process and log on the record, and builder resume on the hand-back reads the session from the log', async (t) => {
  const { site, data } = board([{ id: 'S1', title: 'fix(board): spawned', lane: 'progress', phase: 'building' }]);
  const file = path.join(data, 'agents', 'S1.json');
  fs.writeFileSync(file, JSON.stringify({ started: '2026-11-17T09:00:00.000Z', kind: 'claude', worktree: { path: data, branch: 'x', repo: data } }));
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  let logged;
  // The server dies after the spawn: this launch never resolves.
  const cutOff = async ({ log, onSpawn }) => {
    logged = log;
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-cut' }) + '\n');
    onSpawn(child.pid);
    return new Promise(() => {});
  };
  launchRun(site, { key: 't/S1' }, { launch: cutOff });
  while (!readJSON(file).session?.pid) await new Promise((resolve) => setImmediate(resolve));
  const record = readJSON(file);
  assert.deepEqual([record.session.id, record.session.pid, record.session.log], [null, child.pid, path.basename(logged)]);

  fs.writeFileSync(file, JSON.stringify({ ...record, done: '2026-11-17T10:00:00.000Z', handed_back: '2026-11-17T10:00:00.000Z' }));
  assert.deepEqual(await builderResume(site, 't/S1', 'Change it'), { running: false });
  assert.equal((await runs.recordedSession(site, 't/S1')).id, 'sess-cut');
});

// docs/adr/2026-12-02-1510-a-launch-takes-its-cause-under-the-claim-it-won.md
// The board's launch passes over its items as the server's Auto check runs them: on the launches due (domain.mjs launchesDue).
const tickOver = async (site, items, io) => runs.tick(site, items, io, launchesDue(items, await runs.launchState(site)));

// Card R1's build, started, its process still running. tick(io) is one tick over the built board.
async function runningBuild(t) {
  const b = board([{ id: 'R1', title: 'fix(board): resume', lane: 'progress', size: 'large' }]);
  const agents = launcher(t);
  const logged = [];
  const io = { launch: agents.launch, log: (entry) => logged.push(entry) };
  await runs.start(b.site, 't/R1', 'build', io);
  const file = path.join(b.data, 'agents', 'R1.json');
  return { ...b, ...agents, logged, io, file, pid: agents.launched[0].pid, record: () => readJSON(file), item: () => readJSON(path.join(b.data, 'items.json')).items[0],
    resumedLines: () => lines(b.site, 't/R1').filter((m) => ['builder-rerun', 'resumed'].includes(m.line)).map((m) => m.text),
    failedLines: () => lines(b.site, 't/R1').filter((m) => m.line === 'resume-failed').length,
    tick: async (by = io) => tickOver(b.site, await built(b.site)(), by) };
}

// The same build handed back with a call, after during(b), the orchestrator's builder resume on it.
/** @param {any} t @param {(b: any) => any} [during] */
async function handedBackBuild(t, during = () => {}) {
  const b = await runningBuild(t);
  await during(b);
  await recordCall(b.site, 't/R1', 'Kept the sheet', {});
  await handBackCalls(b.site, 't/R1', {});
  await builderResume(b.site, 't/R1', 'Make it a button');
  return b;
}

// Holds the main claim of the card key in data as a live process's, and frees it.
function heldClaim(data, key) {
  const claim = path.join(data, 'launches', encodeURIComponent(`${key}~main`));
  return {
    hold: () => { fs.mkdirSync(path.dirname(claim), { recursive: true }); fs.writeFileSync(claim, JSON.stringify({ owner: process.pid, pid: process.pid })); },
    free: () => fs.rmSync(claim),
  };
}

test('a builder resume whose hand-back still runs under its last run keeps its mark, news and hand-back and writes no line, and resumes with its text, and no news it read before, once that run is gone', async (t) => {
  const b = await handedBackBuild(t, async ({ site }) => {
    await builderResume(site, 't/R1', 'Use the blue');
    assert.ok((await builderProgress(site, 't/R1', 'Writing the sheet', { phase: 'building' })).lines.includes('New on t/R1 while you build: the orchestrator wrote: Use the blue'));
  });
  // Any other handed-back run is ended at once (earlier-run.mjs): the mark of a hand-back (land-marker.mjs handingBack)
  // on the run's own process leaves it.
  const handing = path.join(home, '.claude', 'kickflip', 'handing', encodeURIComponent(await cardName(b.site, 't/R1')), String(b.pid));
  fs.mkdirSync(path.dirname(handing), { recursive: true });
  fs.writeFileSync(handing, '');
  const before = b.record();
  assert.deepEqual(await b.tick(), { held: false, refused: true });
  assert.equal(b.launched.length, 1, 'nothing starts beside it');
  assert.equal(b.logged.find((e) => e.call === 'end-run').result, 'left');
  assert.deepEqual(b.record(), { ...before, rerun: { ...before.rerun, waits_on: b.pid } }, 'its mark names the run it waits on');
  assert.ok(before.done && before.handed_back && before.rerun);
  assert.deepEqual(waitingNews(b.site, before), [['orchestrator', 'Make it a button']]);
  assert.equal(b.item().next, "Verify the builder's judgment calls");
  assert.deepEqual(b.resumedLines(), []);

  await b.gone(b.pid);
  assert.deepEqual(await b.tick(), { held: false, refused: false });
  assert.deepEqual([b.launched.length, b.launched[1].resume], [2, 'sess-1']);
  assert.match(b.launched[1].prompt, /^The orchestrator resumes your handed-back build of task R1 to change it\./);
  assert.match(b.launched[1].prompt, /the orchestrator wrote: Make it a button/);
  assert.doesNotMatch(b.launched[1].prompt, /Use the blue/, 'its session read that one already');
  const { done, handed_back, rerun, session, calls } = b.record();
  assert.deepEqual(calls.map((c) => c.text), ['Kept the sheet'], 'its calls come back with its next hand-back');
  assert.deepEqual([done, handed_back, rerun, waitingNews(b.site, b.record()), session.pid], [undefined, undefined, undefined, [], b.launched[1].pid]);
  assert.equal(b.item().next, undefined);
  assert.deepEqual(b.resumedLines(), ['Resumed: sent back by the orchestrator']);
  assert.equal(readJSON(path.join(b.data, 'headless-builders.json'))['t/R1'].pid, b.launched[1].pid);
});

test('a builder resume a server took and died before launching is launched by the next one, with no wait between', async (t) => {
  const b = await handedBackBuild(t);
  await b.gone(b.pid);
  await runs.takeRerun(b.site, 't/R1');
  assert.deepEqual([b.record().done, Boolean(b.record().rerun.taken)], [undefined, true]);
  const owed = (await built(b.site)()).find((i) => i.key === 't/R1').waits.filter((w) => w.owed !== null);
  assert.deepEqual(owed, []);
  await b.tick();
  assert.deepEqual([b.launched.length, b.launched[1].resume, b.record().rerun], [2, 'sess-1', undefined]);
  assert.match(b.launched[1].prompt, /the orchestrator wrote: Make it a button/);
});

test('a builder resume whose spawn throws puts its mark, news and hand-back back, says so once, and tries again a minute later', async (t) => {
  const b = await handedBackBuild(t);
  await b.gone(b.pid);
  const before = b.record();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  let tried = 0;
  const failing = { ...b.io, launch: async () => { tried += 1; throw new Error('spawn claude ENOENT'); } };
  assert.equal((await b.tick(failing)).refused, true);
  const failed = { at: new Date().toISOString(), error: 'spawn claude ENOENT' };
  assert.deepEqual(b.record(), { ...before, rerun: { ...before.rerun, failed } }, 'the mark keeps the failure');
  assert.equal(b.item().next, "Verify the builder's judgment calls");
  assert.deepEqual([b.resumedLines(), b.failedLines()], [[], 1]);

  assert.equal((await b.tick(failing)).refused, true);
  assert.equal(tried, 1, "the tick the failed launch's own writes bring in leaves it");
  t.mock.timers.tick(60_000);
  await b.tick(failing);
  assert.deepEqual([tried, b.failedLines()], [2, 1]);
  assert.deepEqual(b.record().rerun.failed, failed, 'from its first failure, so its wait opens once');
  await builderResume(b.site, 't/R1', 'Make it a button');
  assert.equal(b.record().rerun.failed, undefined, "asked for again, it is the board's again");
  t.mock.timers.tick(60_000);
  await b.tick();
  assert.equal(b.record().rerun, undefined);
  assert.match(b.launched[1].prompt, /the orchestrator wrote: Make it a button/);
  assert.deepEqual(b.resumedLines(), ['Resumed: sent back by the orchestrator']);
});

// docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md
// The same build handed back with a call, its calls verified, its process gone, and its land failed.
const LAND_FAILED = 'tests failed in board/a.test.mjs';
async function failedLand(t) {
  const b = await runningBuild(t);
  await recordCall(b.site, 't/R1', 'Kept the sheet', {});
  await handBackCalls(b.site, 't/R1', {});
  await verifyCalls(b.site, 't/R1', {});
  await b.gone(b.pid);
  assert.equal(await runs.landFailed(b.site, 't/R1', `${LAND_FAILED}\na holds\n  /wt/board/a.test.mjs:3:1`, { tests: ['a holds'] }), true);
  return b;
}

test("a failed land resumes its builder with the failure, not a lander, and the build stays verified", async (t) => {
  const b = await failedLand(t);
  const card = buildBoard(await readSnapshot(b.site, await outsideData(b.site))).items.find((i) => i.key === 't/R1');
  assert.deepEqual([card.land.state, card.land.reason, card.landLine.words], ['fixing', LAND_FAILED, 'Builder fixing what stopped its merge']);
  await b.tick();
  assert.deepEqual([b.launched.length, b.launched[1].resume], [2, 'sess-1']);
  assert.match(b.launched[1].prompt, /^The board resumes your handed-back build of task R1: its land failed\. Carry on in /);
  assert.match(b.launched[1].prompt, /^New on t\/R1 while you build: its land failed: tests failed in board\/a\.test\.mjs\na holds\n  \/wt\/board\/a\.test\.mjs:3:1\nWhere the land failed tests, rerun those files yourself until they pass, .*"file":\["<test file>"\]/m);
  assert.deepEqual(b.logged.filter((e) => e.call === 'lander'), []);
  assert.equal(b.logged.find((e) => e.call === 'rerun').result, 'resumed');
  const { done, handed_back, rerun, verified } = b.record();
  assert.deepEqual([done, handed_back, rerun, waitingNews(b.site, b.record()), typeof verified.at], [undefined, undefined, undefined, [], 'string']);
  assert.deepEqual(b.resumedLines(), ['Resumed: its merge failed on 1 test: a holds']);
});

test("the orchestrator's builder resume after a failed land joins its words to the builder's resume, in the same tick", async (t) => {
  const b = await failedLand(t);
  assert.deepEqual(await builderResume(b.site, 't/R1', 'The flake is the wait in a.test.mjs'), { running: false });
  await b.tick();
  assert.equal(b.launched.length, 2, 'one run resumes, and no lander launches');
  assert.equal(b.launched[1].resume, 'sess-1');
  assert.match(b.launched[1].prompt, /its land failed: tests failed in board\/a\.test\.mjs/);
  assert.match(b.launched[1].prompt, /the orchestrator wrote: The flake is the wait in a\.test\.mjs/);
  assert.deepEqual(b.logged.map((e) => [e.call, e.result]).filter(([call]) => ['lander', 'rerun'].includes(call)), [['rerun', 'resumed']]);
});

test('a failed land on a blocked card is no try: it marks no resume, and the card lands once nothing blocks it', async (t) => {
  const b = await runningBuild(t);
  await recordCall(b.site, 't/R1', 'Kept the sheet', {});
  await handBackCalls(b.site, 't/R1', {});
  await verifyCalls(b.site, 't/R1', {});
  const items = path.join(b.data, 'items.json');
  const file = readJSON(items);
  file.items[0].blocked_until = 'CI is green';
  fs.writeFileSync(items, JSON.stringify(file));
  assert.equal(await runs.landFailed(b.site, 't/R1', "R1 is blocked until CI is green, so it can't land"), false);
  assert.equal(b.record().rerun, undefined);
});

// The board server takes the mark from any pass that reads it, so what the card holds as the record first reads marked
// is what the resumed builder may start with. → {news, land} at that moment, or null when the record never read marked
async function atFirstMark(b, resume) {
  const items = path.join(b.data, 'items.json');
  const file = readJSON(items);
  file.items[0].land = { state: 'verified', since: new Date().toISOString() };
  fs.writeFileSync(items, JSON.stringify(file));
  let seen = null;
  const untell = tellOnWrite(b.site, (written) => {
    if (seen || written !== b.file || !b.record().rerun) return;
    seen = { news: waitingNews(b.site, b.record()), land: b.item().land?.state };
  });
  try { await resume(); } finally { untell(); }
  return seen;
}

async function handedBackVerified(t) {
  const b = await runningBuild(t);
  await recordCall(b.site, 't/R1', 'Kept the sheet', {});
  await handBackCalls(b.site, 't/R1', {});
  await verifyCalls(b.site, 't/R1', {});
  await b.gone(b.pid);
  return b;
}

test("builder resume never shows its rerun mark without its words, nor with the land still verified", async (t) => {
  const b = await handedBackVerified(t);
  assert.deepEqual(await atFirstMark(b, () => builderResume(b.site, 't/R1', 'Make it a button')),
    { news: [['orchestrator', 'Make it a button']], land: 'fixing' });
});

test("a failed land never shows its rerun mark without what it hit, nor with the land still verified", async (t) => {
  const b = await handedBackVerified(t);
  assert.deepEqual(await atFirstMark(b, () => runs.landFailed(b.site, 't/R1', LAND_FAILED)),
    { news: [['land', LAND_FAILED]], land: 'fixing' });
});

const PAUSE = { cause: 'blocked',words: 'blocked by ENG-1', at: '2026-12-02T10:00:00.000Z', paused: '2026-12-02T10:01:00.000Z' };
const pauseIt = (b) => fs.writeFileSync(b.file, JSON.stringify({ ...b.record(), pause: PAUSE }));

test('a cleared pause whose claim is held keeps its pause and writes no line, and resumes once the claim is free', async (t) => {
  const b = await runningBuild(t);
  pauseIt(b);
  await b.gone(b.pid);
  const claim = heldClaim(b.data, 't/R1');
  claim.hold();
  assert.equal((await b.tick()).refused, true);
  assert.deepEqual([b.record().pause, b.launched.length, b.resumedLines()], [PAUSE, 1, []]);
  assert.equal(b.logged.find((e) => e.call === 'resume').result, 'claimed elsewhere');

  claim.free();
  await b.tick();
  assert.deepEqual([b.record().pause, b.launched.length, b.launched[1].resume, b.resumedLines()], [undefined, 2, 'sess-1', ['Resumed: nothing blocks it']]);
});

test("a lander's cleared pause resumes its own session on its own record and launch claim, the build's record as it closed", async (t) => {
  const b = await runningBuild(t);
  const build = { ...b.record(), done: '2026-12-02T09:00:00.000Z', handed_back: '2026-12-02T09:00:00.000Z' };
  fs.writeFileSync(b.file, JSON.stringify(build));
  const landerFile = path.join(b.data, 'agents', 'R1@lander.json');
  const session = { id: 'sess-l', pid: b.pid, log: 'builder-R1.log', at: '2026-12-02T09:30:00.000Z' };
  fs.writeFileSync(landerFile, JSON.stringify({ label: 'Lander', kind: 'claude', started: '2026-12-02T09:30:00.000Z', session, pause: PAUSE }));
  await b.gone(b.pid);
  await b.tick();
  assert.deepEqual([b.launched.length, b.launched[1].resume, b.resumedLines()], [2, 'sess-l', ['Resumed: nothing blocks it']]);
  const lander = readJSON(landerFile);
  assert.deepEqual([lander.pause, lander.session.pid], [undefined, b.launched[1].pid]);
  assert.ok(fs.existsSync(path.join(b.data, 'launches', encodeURIComponent('t/R1~lander'))));
  assert.deepEqual(b.record(), build);
});

test('a cleared pause whose spawn throws keeps its pause', async (t) => {
  const b = await runningBuild(t);
  pauseIt(b);
  await b.gone(b.pid);
  await b.tick({ ...b.io, launch: async () => { throw new Error('spawn claude ENOENT'); } });
  const { failed, ...pause } = b.record().pause;
  assert.deepEqual([pause, failed.error, b.resumedLines(), b.failedLines()], [PAUSE, 'spawn claude ENOENT', [], 1]);
});

test('a build started while its last run still exits waits for its launch, and revive launches it once that run is gone', async (t) => {
  const b = await runningBuild(t);
  await recordCall(b.site, 't/R1', 'Kept the sheet', {});
  await handBackCalls(b.site, 't/R1', {});
  await runs.start(b.site, 't/R1', 'build', b.io);
  const tracked = () => readJSON(path.join(b.data, 'headless-builders.json'))['t/R1'];
  assert.deepEqual([b.launched.length, tracked().pid], [1, null]);
  assert.equal((await runs.alive(b.site))['t/R1'], 'held');
  await runs.revive(b.site, built(b.site), b.io);
  assert.deepEqual([b.launched.length, tracked().pid], [1, null], 'still refused');
  await b.gone(b.pid);
  await runs.revive(b.site, built(b.site), b.io);
  assert.deepEqual([b.launched.length, tracked().pid, tracked().relaunched], [2, b.launched[1].pid, false]);
});

test('a dead builder whose relaunch is refused its claim keeps its one relaunch', async () => {
  const tracked = { 'w/A': { kind: 'claude', model: 'opus', pid: 1, relaunched: false } };
  const next = await runs.reviveBuilders(tracked, new Set(['w/A']), { launch: async () => null, handBack: async () => assert.fail('nothing is handed back'), look: async () => ({ alive: false, limited: null }) });
  assert.deepEqual(next, tracked);
});

test("a planner refused its card's claim opens no record and leaves its brief due, and its stopped run paused, and goes on once the claim is free", async (t) => {
  const { site, data } = board([{ id: 'G1', title: 'Grill me', phase: 'discussing' }]);
  const { launched, launch } = launcher(t);
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Cover the footer.');
  await writeBrief(site, 't/G1', { kind: 'grill', file: draft });
  const briefs = () => readJSON(path.join(data, 'items.json')).items[0].briefs;
  const record = path.join(data, 'agents', 'G1.json');
  const claim = heldClaim(data, 't/G1');
  const tick = async () => tickOver(site, await built(site)(), { launch });
  claim.hold();
  assert.equal((await tick()).refused, true);
  assert.deepEqual([launched.length, fs.existsSync(record), briefs().length], [0, false, 1]);
  claim.free();
  await tick();
  assert.equal(launched.length, 1);
  assert.match(launched[0].prompt, /Cover the footer\./);

  const at = new Date().toISOString();
  const pause = { cause: 'held', at, paused: at };
  fs.writeFileSync(record, JSON.stringify({ ...readJSON(record), done: at, pause }));
  claim.hold();
  assert.equal((await tick()).refused, true);
  assert.deepEqual([launched.length, readJSON(record).done, readJSON(record).pause], [1, at, pause], 'it stays paused while refused');
  claim.free();
  await tick();
  assert.deepEqual([launched.length, launched[1].resume, readJSON(record).done, readJSON(record).pause], [2, 'sess-1', undefined, undefined]);
});

// docs/adr/2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md
test("a verified build whose record closed in Landing without a hand-back lands once its block ends, and the lander command takes it", async (t) => {
  const { site, data, repo } = board([{ id: 'L1', title: 'fix(board): stranded', lane: 'progress', blocked_until: 'main is fixed', land: { state: 'verified', since: '2026-12-09T21:00:00.000Z' } }, { id: 'L2', title: 'fix(board): rebuilding', lane: 'progress' }]);
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  // Each build was verified, and its resumed builder closed its record with no hand-back mark: L1's was fixing its land,
  // which waits again, and L2's was on new work, which leaves it no land.
  for (const id of ['L1', 'L2']) fs.writeFileSync(path.join(data, 'agents', `${id}.json`), JSON.stringify({ started: '2026-12-09T20:00:00.000Z', done: '2026-12-09T21:00:00.000Z', kind: 'claude', model: 'opus', calls: [{ at: '2026-12-09T20:30:00.000Z', text: 'Kept it small' }], verified: { at: '2026-12-09T20:50:00.000Z' }, session: { id: `s-${id}`, pid: 2 ** 22 + 12345, log: 'x.log', at: '2026-12-09T20:55:00.000Z' }, worktree: { path: worktree, branch: id, repo } }));
  const { launched, launch, startLand } = launcher(t);
  const io = { launch, startLand };
  const card = async (key) => buildBoard(await readSnapshot(site, await outsideData(site))).items.find((i) => i.key === key);
  const tick = async () => tickOver(site, buildBoard(await readSnapshot(site, await outsideData(site))).items, io);

  await tick();
  assert.equal(launched.length, 0, 'a block holds its land');
  assert.equal((await card('t/L1')).land.hold.step, 'blocked');
  await runs.restartLander(site, 't/L1');

  const items = path.join(data, 'items.json');
  const file = readJSON(items);
  delete file.items[0].blocked_until;
  fs.writeFileSync(items, JSON.stringify(file));
  await tick();
  assert.deepEqual(launched.map((l) => [l.kind, l.prompt]), [['land', 't/L1']], 'its block ending starts its land, and only its');
  assert.equal(readJSON(path.join(data, 'landers.json'))['t/L1'].pid, launched[0].pid);
  assert.equal((await card('t/L2')).land, null);
  await assert.rejects(runs.restartLander(site, 't/L2'), /has no open builder and no lander/);

  // Once its land is stored, it launches.
  const waiting = readJSON(items);
  waiting.items[1].land = { state: 'verified', since: '2026-12-09T21:00:00.000Z' };
  fs.writeFileSync(items, JSON.stringify(waiting));
  await tick();
  assert.equal(launched.length, 2);
  assert.ok(readJSON(path.join(data, 'landers.json'))['t/L2']);
});
