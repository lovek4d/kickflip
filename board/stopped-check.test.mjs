// [A builder that comes up ends a failed land](../docs/adr/2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md)
// A stop on a build that is only being checked fails no land, and a builder up again ends one that had failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { ps } from '../hub/live.mjs';
import { at, itemOf, onHome, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { launchState, tick } from './runs.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { stallCard, stopBuild } from './stop.mjs';
import { builderResume } from './resume.mjs';

const KEY = 'w/A1';
const TS = '2026-12-22T10:00:00.000Z';
const GONE = 2 ** 22 + 12345;
const orch = () => site('orch');
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// The cards as the board draws them, with what each run's process and log show.
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()))).items;
const card = async () => (await items()).find((i) => i.key === KEY);
const waits = async () => (await card()).waits.map((w) => w.kind);

// The orch board with task A1, item its fields, and run its build's record, on a repo of its own.
function boardOf(t, item, run) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', phase: 'building', ...item }] });
  write(recordFile(), { label: 'Builder', kind: 'claude', model: 'opus', started: TS, worktree: { path: repo, branch: 'main', repo },
    session: { id: 's0', pid: GONE, log: 'x.log', at: TS }, ...run });
}

// A process of its own group, as a builder's is.
async function process_(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  return child.pid;
}

// One launch pass, whose builder runs as a process of its own and writes its log, as a launched one does. → its pid, or
// null when it launched none
async function pass(t) {
  let pid = null;
  const launch = async ({ log, onSpawn }) => {
    write(at('kickflip', 'logs', path.basename(log)), '');
    pid = await process_(t);
    onSpawn?.(pid);
    return { pid, sessionId: 's0', log };
  };
  const built = await items();
  await tick(orch(), built, { launch }, launchesDue(built, await launchState(orch(), { grace: 0 })));
  return pid;
}

// The build handed back with a judgment call, its check waiting its turn, and its process still up.
async function handedBack(t, land) {
  const pid = await process_(t);
  boardOf(t, { land, next: "Verify the builder's judgment calls" }, { done: TS, handed_back: TS, calls: [{ at: TS, text: 'Kept the name' }],
    session: { id: 's0', pid, log: 'x.log', at: new Date(Date.now() + 1000).toISOString() } });
  write(path.join(orch(), 'data', 'launches', encodeURIComponent(`${KEY}~main`)), { owner: pid, pid, agent: true });
  return pid;
}
const checking = { state: 'checking', since: TS, check: { at: TS, commit: 'abc' } };

async function waitsStopped() {
  assert.equal(itemOf('A1').land, undefined, 'a check is no land, so none failed');
  assert.equal(itemOf('A1').next, undefined);
  assert.deepEqual([record().done, record().stopped.run], [undefined, 'build']);
  const shown = await card();
  assert.equal(shown.builder.words, 'build stopped by orchestrator');
  assert.deepEqual(shown.waits.map((w) => w.kind), ['stale']);
  assert.match(shown.waits[0].next, /^build stopped by orchestrator: /);
}
async function runsWithNoWait(t) {
  await builderResume(orch(), KEY, 'Carry on');
  assert.ok(await pass(t), 'the board resumes its builder');
  assert.deepEqual([itemOf('A1').land, record().stopped, record().done], [undefined, undefined, undefined]);
  assert.deepEqual(await waits(), []);
}

// The check's own process, as the land pass starts it, holding the card's lander claim as no agent's.
async function checkRuns(t) {
  const pid = await process_(t);
  write(path.join(orch(), 'data', 'launches', encodeURIComponent(`${KEY}~lander`)), { owner: pid, pid, agent: false });
  return pid;
}

test('a check that passes while a stop reads its claim leaves what holds the claim running', async (t) => {
  await handedBack(t, checking);
  const check = await checkRuns(t);
  const passed = (argv) => {
    const wave = read(at('waves', 'w', 'wave.json'));
    wave.items[0].land = { state: 'verified', since: TS };
    write(at('waves', 'w', 'wave.json'), wave);
    return ps(argv);
  };
  await assert.rejects(stopBuild(orch(), KEY, { ps: passed, grace: Infinity }), /builder isn't running/);
  assert.equal(alive(check), true);
});

test('a stop while a resume waits on a handed-back build being checked fails no land, and the next resume leaves no wait', async (t) => {
  const pid = await handedBack(t, checking);
  const check = await checkRuns(t);
  await builderResume(orch(), KEY, 'Go on');
  const { lines } = await stopBuild(orch(), KEY, { grace: Infinity });
  assert.equal(lines[0], 'A1: build stopped by orchestrator: its waiting resume and its last run, still going');
  assert.deepEqual([alive(pid), alive(check)], [false, false], 'the check ends too');
  await waitsStopped();
  assert.equal(threadOf('A1').at(-1).line, 'run-stopped');
  await runsWithNoWait(t);
});

for (const [what, running] of Object.entries({ 'whose process runs': true, 'waiting its turn': false })) {
  test(`a stop on a check ${what}, with no resume waiting, fails no land`, async (t) => {
    const pid = await handedBack(t, checking);
    const check = running ? await checkRuns(t) : null;
    const { lines } = await stopBuild(orch(), KEY, { grace: Infinity });
    assert.equal(lines[0], 'A1: build stopped by orchestrator');
    assert.deepEqual([alive(pid), check !== null && alive(check)], [false, false]);
    await waitsStopped();
    await runsWithNoWait(t);
  });
}

test('a stall while the check runs ends it and fails no land', async (t) => {
  await handedBack(t, checking);
  const check = await checkRuns(t);
  await stallCard(orch(), KEY, 'Its packages are broken', { grace: Infinity });
  assert.equal(alive(check), false);
  assert.deepEqual([itemOf('A1').land, record().done, record().stopped.run], [undefined, undefined, 'build']);
});

test('a builder resumed after the stop of a real land ends the failed one', async (t) => {
  boardOf(t, { land: { state: 'failed', since: TS, reason: 'you stopped it' } }, { stopped: { run: 'land', at: TS } });
  await builderResume(orch(), KEY, 'Carry on');
  assert.ok(await pass(t));
  assert.deepEqual([itemOf('A1').land, record().stopped], [undefined, undefined]);
  assert.deepEqual(await waits(), []);
});

test('a stop on the resumed builder of a build that was only being checked fails no land', async (t) => {
  boardOf(t, { land: { state: 'fixing', since: TS, from: 'orchestrator', reason: 'Rename it' } }, {});
  await builderResume(orch(), KEY, 'Rename it');
  const pid = await pass(t);
  await stopBuild(orch(), KEY, { grace: Infinity });
  assert.equal(alive(pid), false);
  await waitsStopped();
  await runsWithNoWait(t);
});

test('a failed land shows until answered, and ends once the resumed builder is up', async (t) => {
  boardOf(t, { land: { state: 'failed', since: TS, reason: 'tests failed' } }, { done: TS, handed_back: TS, finished: { at: TS, text: 'Checked it.' } });
  assert.deepEqual(await waits(), ['stale']);
  await builderResume(orch(), KEY, 'Fix the tests');
  assert.ok(await pass(t));
  assert.equal(itemOf('A1').land?.state === 'failed', false);
  assert.deepEqual(await waits(), []);
});

test('a builder a cleared pause wakes ends a failed land', async (t) => {
  boardOf(t, { land: { state: 'failed', since: TS, reason: 'you stopped it' } }, { pause: { cause: 'usage', words: 'usage limit', at: TS, paused: TS } });
  assert.ok(await pass(t));
  assert.deepEqual([itemOf('A1').land, record().pause], [undefined, undefined]);
  assert.deepEqual(await waits(), []);
});
