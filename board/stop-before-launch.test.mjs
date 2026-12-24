// [A stop ends a build at any point of its start](../docs/adr/2026-12-23-1614-a-stop-ends-a-build-at-any-point-of-its-start.md)
// What a stop, or a Done, does to a build whose record is open and whose agent isn't on it yet: its launch held, about to
// be made, or made with its session still unnamed. A start still making its worktree is start-while-copying.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { at, itemOf, newsOf, onHome, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { setItem } from './cards.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { landByBuilder, launchBuilder, launchLives, resumeBuilder } from './headless.mjs';
import { builderResume } from './resume.mjs';
import { launchState, revive, startBuilder, tick } from './runs.mjs';
import { TRACKED } from './run-files.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { stopBuild } from './stop.mjs';

const TS = '2026-12-22T10:00:00.000Z';
const GONE = 2 ** 22 + 12345;
const KEY = 'w/A1';
const orch = () => site('orch');
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const data = (name) => site('orch', 'data', name);
const record = () => read(recordFile());
const busy = (state) => write(at('kickflip', 'machine-state.json'), { state, reason: 'load high' });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The orch board with task A1, item its fields, on a repo of its own, and run its run's record.
function boardOf(t, item, run) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', phase: 'building', ...item }] });
  if (run) write(recordFile(), { label: 'Builder', kind: 'claude', model: 'opus', started: TS, worktree: { path: repo, branch: 'main', repo }, ...run });
}
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()), { items: true })).items;
const due = async () => launchesDue(await items(), await launchState(orch(), { grace: 0 })).map((d) => d.run);
const ran = { session: { id: 's0', pid: GONE, log: 'x.log', at: '2026-12-22T10:00:01.000Z' } };
const never = async () => assert.fail('nothing launches');

// An agent as the board launches one: a process of its own group, whose session id arrives only once it exits.
// during(pid) runs before the launch hears of the spawn. → {launch, pid()}
function agent(t, during = async (_pid) => {}) {
  let child;
  /** @type {any} */
  const launch = async ({ log, onSpawn }) => {
    child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
    t.after(() => child.kill('SIGKILL'));
    const exited = once(child, 'exit');
    await once(child, 'spawn');
    await during(child.pid);
    onSpawn(child.pid);
    await exited;
    return { pid: child.pid, sessionId: null, log };
  };
  return { launch, pid: () => child.pid };
}
const recorded = async (file) => { while (!(fs.existsSync(file) && read(file).session?.pid > 0 && alive(read(file).session.pid))) await new Promise((r) => setImmediate(r)); };

test('a stop on a launch a busy host holds puts the task back in Todo, and nothing launches once the host is quiet', async (t) => {
  boardOf(t, {}, { dispatched: 'hub' });
  write(data(TRACKED), { [KEY]: { kind: 'claude', model: 'opus', pid: null, relaunched: false } });
  busy('busy');
  const { lines } = await stopBuild(orch(), KEY);
  assert.deepEqual(lines, ['A1: build stopped by orchestrator before its builder ran']);
  assert.equal(itemOf('A1').lane, 'todo');
  assert.ok(record().done, 'its record is closed');
  assert.equal(threadOf('A1').at(-1).line, 'build-refused');
  busy('normal');
  assert.deepEqual(await due(), [], 'no launch is due, so none is owed to the orchestrator');
  await revive(orch(), items, { launch: never });
  assert.equal(read(data(TRACKED))[KEY], undefined);
});

const close = () => setItem(orch(), KEY, { done: true, text: 'Not needed.' });
/** @param {any} card @param {any} io */
const launched = (card, io) => launchBuilder(orch(), card, io);

for (const [what, end] of /** @type {[string, () => Promise<any>][]} */ ([['stopped', () => stopBuild(orch(), KEY)], ['whose task is closed', close]])) {
  test(`a build ${what} between its record and its launch gets no agent and frees its claim`, async (t) => {
    boardOf(t, {});
    const { kind, model } = await startBuilder(orch(), KEY, { kind: 'build', dispatch: 'hub' });
    await end();
    assert.equal((await launched({ key: KEY, kind, model }, { launch: never })).runEnded, true);
    assert.equal(launchLives(orch(), KEY), false);
  });
}

test('an agent spawned as its task closes is stopped, and its record names no session', async (t) => {
  boardOf(t, {}, { dispatched: 'hub' });
  const { launch, pid } = agent(t, close);
  const { runEnded } = await launched({ key: KEY }, { launch });
  assert.deepEqual([runEnded, alive(pid()), record().session], [true, false, undefined]);
});

test("a stop on a resumed build whose session isn't named yet ends its process and leaves the task In Progress", async (t) => {
  boardOf(t, {}, ran);
  const { launch, pid } = agent(t);
  /** @type {any} */
  const resume = { key: KEY, session: { id: 's0', log: null }, brief: () => 'Carry on.', why: 'it paused', launch };
  const resumed = resumeBuilder(orch(), resume);
  await recorded(recordFile());
  assert.equal(record().session.id, 's0');
  await stopBuild(orch(), KEY, { grace: Infinity });
  assert.equal(alive(pid()), false);
  await resumed;
  assert.deepEqual([record().stopped.run, itemOf('A1').lane, threadOf('A1').at(-1).line], ['build', 'progress', 'run-stopped']);
});

for (const [what, run, launch] of /** @type {[string, any, string][]} */ ([
  ['paused', { pause: { cause: 'usage', words: 'usage limit', at: TS, paused: TS } }, 'resume'],
  ['whose process died', {}, 'relaunch'],
])) {
  test(`a stop on a build ${what} sticks: nothing brings it back but the orchestrator`, async (t) => {
    boardOf(t, {}, { ...ran, ...run });
    write(data(TRACKED), { [KEY]: { kind: 'claude', model: 'opus', pid: GONE, log: 'x.log', relaunched: false } });
    assert.deepEqual(await due(), [launch]);
    await stopBuild(orch(), KEY);
    assert.deepEqual(await due(), []);
    await revive(orch(), items, { launch: never });
    assert.equal(itemOf('A1').lane, 'progress');
    await assert.rejects(stopBuild(orch(), KEY), /isn't running/);
    await builderResume(orch(), KEY, 'Carry on');
    const resumed = [];
    await tick(orch(), await items(), { launch: async ({ resume, log }) => { resumed.push(resume); return { pid: process.pid, sessionId: 's0', log }; } }, launchesDue(await items(), await launchState(orch(), { grace: 0 })));
    assert.deepEqual([resumed, record().stopped], [['s0'], undefined]);
  });
}

test("a stop on a lander's session before it checks in ends its process, and its land reads failed", async (t) => {
  const done = { done: TS, handed_back: TS, finished: { at: TS, text: 'Checked it.' } };
  boardOf(t, { land: { state: 'verified', since: TS, refused: 'a conflict' } }, { ...ran, ...done });
  const { launch, pid } = agent(t);
  const landing = landByBuilder(orch(), { key: KEY, kind: 'claude', model: 'opus' }, { launch });
  await recorded(recordFile().replace('A1.json', 'A1@lander.json'));
  await stopBuild(orch(), KEY, { grace: Infinity });
  await landing;
  const { state, reason } = itemOf('A1').land;
  assert.deepEqual([alive(pid()), state, reason], [false, 'failed', 'its land was stopped']);
  assert.equal((await landByBuilder(orch(), { key: KEY }, { launch: never })).runEnded, true, 'a launch that comes after the stop is not made');
});

test('a stop on a fix run whose launch is held leaves its task In Review, stopped', async (t) => {
  boardOf(t, { lane: 'review', fix_run: { pr: 5, fix: 'a', failing: ['ci'], at: TS } }, { label: 'Fix CI', dispatched: 'hub' });
  write(data(TRACKED), { [KEY]: { kind: 'claude', model: 'opus', pid: null, relaunched: false } });
  await stopBuild(orch(), KEY);
  assert.deepEqual([itemOf('A1').lane, record().stopped.run, record().done], ['review', 'build', undefined]);
  await revive(orch(), items, { launch: never });
});

const CAUSE = 'its land hit a conflict';
const fixing = { land: { state: 'fixing', since: TS, from: 'land', reason: CAUSE } };
// A build handed back, or with handed false one a finish closed, marked rerun for the board server to resume.
const waiting = (handed = true) => ({ ...ran, done: TS, ...(handed ? { handed_back: TS } : { finished: { at: TS, text: 'Checked it.' } }),
  rerun: { at: TS, from: 'land', text: CAUSE }, told: 'told.json' });
const boardWaiting = (t, item, run) => {
  boardOf(t, item, run);
  write(data('run-notes/told.json'), { entries: [{ id: 1, at: TS, from: 'land', text: CAUSE, line: 0 }] });
};
const marks = () => ({ rerun: record().rerun, stopped: record().stopped?.run, closed: record().done, news: newsOf(record()).map(([, text]) => text) });
const STOPPED = { rerun: undefined, stopped: 'build', closed: TS, news: [CAUSE] };
const passes = async (launch) => tick(orch(), await items(), { launch }, launchesDue(await items(), await launchState(orch(), { grace: 0 })));
// What the next resume of A1 is told, after the orchestrator's builder resume.
async function resumedPrompt() {
  await builderResume(orch(), KEY, 'Carry on');
  const prompts = [];
  await passes(async ({ prompt, log }) => { prompts.push(prompt); return { pid: process.pid, sessionId: 's0', log }; });
  assert.equal(prompts.length, 1);
  assert.equal(record().stopped, undefined);
  return prompts[0];
}

for (const [what, item, handed] of /** @type {[string, any, boolean][]} */ ([['handed-back', fixing, true], ['finished', {}, false]])) {
  test(`a stop on a ${what} build waiting to resume takes its mark off, and a later resume still prints its news`, async (t) => {
    boardWaiting(t, item, waiting(handed));
    busy('busy');
    const { lines } = await stopBuild(orch(), KEY);
    assert.deepEqual(lines, ['A1: build stopped by orchestrator: its waiting resume']);
    assert.deepEqual(marks(), STOPPED);
    assert.equal(itemOf('A1').land?.state, item.land && 'failed');
    assert.equal(threadOf('A1').at(-1).line, 'run-stopped');
    busy('normal');
    assert.deepEqual(await due(), [], 'neither a resume nor a land is due');
    await assert.rejects(stopBuild(orch(), KEY), /isn't running/);
    assert.match(await resumedPrompt(), new RegExp(`${CAUSE}[^]*Carry on`));
  });
}

// The launch of a resume that a stop comes during: one that then fails, and one whose agent the stop ends.
for (const [what, launchOf] of /** @type {[string, (t: any) => any][]} */ ([
  ['then fails', () => async () => { await stopBuild(orch(), KEY); throw new Error('no claude'); }],
  ['spawns its agent', (t) => agent(t, async () => { await stopBuild(orch(), KEY, { grace: Infinity }); }).launch],
])) {
  test(`a stop on a resume under way whose launch ${what} leaves no mark, and keeps its news`, async (t) => {
    boardWaiting(t, fixing, waiting());
    await passes(launchOf(t));
    assert.deepEqual(marks(), STOPPED);
    assert.equal(itemOf('A1').land.state, 'failed');
    assert.deepEqual(await due(), []);
    // Past the minute a failed launch waits before its next try.
    const now = Date.now;
    t.mock.method(Date, 'now', () => now() + 61_000);
    assert.match(await resumedPrompt(), new RegExp(CAUSE));
  });
}

test("a stop on a paused build's resume under way takes its pause off for good when the launch fails", async (t) => {
  boardOf(t, {}, { ...ran, pause: { cause: 'usage', words: 'usage limit', at: TS, paused: TS } });
  await passes(async () => { await stopBuild(orch(), KEY); throw new Error('no claude'); });
  assert.deepEqual([record().pause, record().stopped?.run], [undefined, 'build']);
  assert.deepEqual(await due(), []);
});

test('a stop leaves the claim of a launch under way, so no second launch of the run wins it', async (t) => {
  boardOf(t, {}, { dispatched: 'hub' });
  /** @type {boolean[]} */
  const held = [];
  const { launch } = agent(t, async () => { await stopBuild(orch(), KEY); held.push(launchLives(orch(), KEY)); });
  await launched({ key: KEY }, { launch });
  assert.deepEqual([held, launchLives(orch(), KEY)], [[true], false]);
});
