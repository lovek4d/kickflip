// [One place says what a stop or a restart does to a landing](../docs/adr/2026-12-31-1547-one-place-says-what-a-stop-or-a-restart-does-to-a-landing.md)
// A rebase run that was paused, and a landing agent that died, each go on once resumed, and on a closed or blocked task
// neither does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { at, itemOf, onHome, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { boardSteps } from './board-steps.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { launchState, tick } from './runs.mjs';
import { builderResume } from './resume.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

const KEY = 'w/A1';
const TS = '2026-12-22T10:00:00.000Z';
const GONE = 2 ** 22 + 12345;
const orch = () => site('orch');
const recordFile = (agent = '') => at('waves', 'w', 'agents', `A1${agent}.json`);
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()))).items;
const card = async () => (await items()).find((i) => i.key === KEY);
const dataFile = (name) => path.join(orch(), 'data', name);
const setItem = (fields) => {
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  Object.assign(wave.items[0], fields);
  write(file, wave);
};

// The orch board, on a repo of its own, with task A1 of item's fields. → what each run record of A1's shares
function boardOf(t, item) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(at('waves', 'w', 'wave.json'), { title: 'W', repo: 'owner/project', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', phase: 'building', ...item }] });
  return { kind: 'claude', model: 'opus', started: TS, worktree: { path: repo, branch: 'main', repo } };
}

// The board server's launch passes, each agent they launch a process of its own. → {pass: runs them once, launched: the
// session each launch resumed, prompts: what each was told, stop: ends the newest agent, pid: its pid}
function server(t) {
  const launched = [];
  const prompts = [];
  let last = null;
  const launch = async ({ log, resume, prompt, onSpawn }) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
    t.after(() => child.kill('SIGKILL'));
    await once(child, 'spawn');
    write(at('kickflip', 'logs', path.basename(log)), '');
    onSpawn?.(child.pid);
    launched.push(resume);
    prompts.push(prompt);
    last = child;
    return { pid: child.pid, sessionId: resume ?? `s-new-${launched.length}`, log };
  };
  const pass = async () => {
    const built = await items();
    await tick(orch(), built, { launch, startLand: async () => assert.fail('no land starts beside the run') }, launchesDue(built, await launchState(orch(), { grace: 0 })));
  };
  const stop = async () => { const exited = once(last, 'exit'); last.kill('SIGKILL'); await exited; };
  return { pass, launched, prompts, stop, pid: () => last.pid };
}

// A rebase run on A1's open PR, which a block paused, its process gone.
function pausedRebase(t, item = {}) {
  const run = boardOf(t, { lane: 'review', phase: null, prs: [{ number: 100 }], rebase_run: { pr: 100, base: 'main', conflict: 'a@main', at: TS }, ...item });
  write(at('kickflip', 'github-state.json'), { prs: { 'owner/project#100': { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {} } } });
  write(recordFile(), { ...run, label: 'Rebase', session: { id: 's-rebase', pid: GONE, log: 'x.log', at: TS }, pause: { cause: 'held', words: 'blocked', at: TS, paused: TS } });
  write(dataFile('rebases.json'), { [KEY]: { conflict: 'a@main', of: '#100', at: TS, pid: GONE, log: 'x.log', relaunched: 0 } });
}

test("a paused rebase run goes on in its own session once its pause clears, and stays the rebase pass's to start again", async (t) => {
  pausedRebase(t);
  assert.equal((await card()).lane, 'review');
  const { pass, launched, stop, pid } = server(t);
  await pass();
  assert.deepEqual(launched, ['s-rebase']);
  assert.equal(read(recordFile()).pause, undefined);
  assert.equal(threadOf().at(-1).text, 'Resumed: unblocked');
  const kept = read(dataFile('rebases.json'))[KEY];
  assert.deepEqual([kept.pid, kept.conflict, kept.relaunched], [pid(), 'a@main', 0], 'its one relaunch is unspent');
  assert.equal(fs.existsSync(dataFile('headless-builders.json')) ? read(dataFile('headless-builders.json'))[KEY] : undefined, undefined, 'the build pass has no part in it');
  await pass();
  assert.equal(launched.length, 1, 'it runs, so nothing starts beside it');
  await stop();
  await pass();
  assert.deepEqual([launched.length, read(dataFile('rebases.json'))[KEY].relaunched], [2, 1], 'dead later, it is started again once');
});

// What stops a task's runs from going on.
const ENDS = { blocked: { held: true }, closed: { lane: 'done', phase: 'closed', closed_at: '2026-12-22T11:00:00.000Z' } };

for (const [what, item] of Object.entries(ENDS)) {
  test(`a paused rebase run on a ${what} task starts nothing`, async (t) => {
    pausedRebase(t, item);
    const { pass, launched } = server(t);
    await pass();
    assert.deepEqual(launched, []);
    assert.ok(read(recordFile()).pause.paused, 'its pause stays');
  });
}

// A1's verified build, whose lander, an agent of the board's, died with its record open.
function deadLander(t) {
  const run = boardOf(t, { land: { state: 'landing', since: TS, run: { pid: GONE } } });
  write(recordFile(), { ...run, label: 'Builder', done: TS, handed_back: TS, verified: { at: TS }, session: { id: 's-build', pid: GONE, log: 'x.log', at: TS } });
  write(recordFile('@lander'), { ...run, label: 'Lander', started: '2026-12-22T10:30:00.000Z', verified: { at: TS }, session: { id: 's-lander', pid: GONE, log: 'x.log', at: TS } });
  write(dataFile('landers.json'), { [KEY]: { verified: TS, session: true, at: TS, pid: GONE, log: 'x.log', relaunched: 0 } });
}

test('a dead lander the orchestrator resumes starts again with its words', async (t) => {
  deadLander(t);
  await builderResume(orch(), KEY, "Take main's side");
  assert.equal(read(recordFile('@lander')).rerun.text, "Take main's side");
  const due = launchesDue(await items());
  assert.deepEqual(due.filter((d) => d.key === KEY).map((d) => d.run), ['rerun']);
  assert.ok(boardSteps([], await items(), due, usageGate({})).some((w) => w.key === KEY && w.free), 'one that lasts is said');
  const { pass, launched, prompts, pid } = server(t);
  await pass();
  assert.deepEqual(launched, ['s-lander']);
  const lander = read(recordFile('@lander'));
  assert.deepEqual([lander.rerun, lander.done, lander.session.pid], [undefined, undefined, pid()]);
  assert.match(prompts[0], /the orchestrator wrote: Take main's side/);
  assert.equal(threadOf().at(-1).text, 'Resumed: sent back by the orchestrator');
  assert.equal(itemOf().land.state, 'fixing');
});

for (const [what, item] of Object.entries(ENDS)) {
  test(`a dead lander marked to resume starts nothing once its task is ${what}`, async (t) => {
    deadLander(t);
    await builderResume(orch(), KEY, 'Go on');
    setItem(item);
    const { pass, launched } = server(t);
    await pass();
    assert.deepEqual(launched, []);
    assert.equal(read(recordFile('@lander')).rerun.text, 'Go on', 'its words stay');
  });
}

// The key's entry in the run-state file name, or undefined.
const entryIn = (name) => (fs.existsSync(dataFile(name)) ? read(dataFile(name))[KEY] : undefined);

// [A task asked for Done owes nothing about its build](../docs/adr/2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md)
test("a dead lander marked to resume starts nothing while the owner is asked for its task's Done", async (t) => {
  deadLander(t);
  await builderResume(orch(), KEY, 'Go on');
  setItem({ done_asked: TS });
  const { pass, launched } = server(t);
  await pass();
  assert.deepEqual(launched, []);
  assert.equal(read(recordFile('@lander')).rerun.text, 'Go on', 'its words stay');
});

test('a dead lander that was resumed and dies again is started again once, as a lander, with its words', async (t) => {
  deadLander(t);
  await builderResume(orch(), KEY, "Take main's side");
  const { pass, launched, prompts, stop, pid } = server(t);
  await pass();
  assert.deepEqual([entryIn('landers.json').pid, entryIn('landers.json').relaunched], [pid(), 0]);
  assert.equal(entryIn('headless-builders.json'), undefined, 'the build pass has no part in it');
  await pass();
  assert.equal(launched.length, 1, 'it runs, so nothing starts beside it');
  await stop();
  await pass();
  assert.deepEqual([launched, entryIn('landers.json').relaunched, entryIn('headless-builders.json')], [['s-lander', undefined], 1, undefined]);
  assert.match(prompts[1], /You are the headless lander .*Take main's side/);
  await stop();
  await pass();
  assert.deepEqual([launched.length, itemOf().land.state], [2, 'failed'], 'its one relaunch is spent');
});

// The marker a land of A1's leaves when its process is killed.
const landKilled = () => write(at('kickflip', 'landing', encodeURIComponent(KEY)), { pid: GONE, at: TS });

for (const [how, killed] of /** @type {[string, () => void][]} */ ([['its process gone', () => {}], ['its land killed with it', landKilled]])) {
  test(`a paused lander, ${how}, waits while its block stands, then goes on in its own session`, async (t) => {
    deadLander(t);
    setItem({ held: true });
    write(recordFile('@lander'), { ...read(recordFile('@lander')), pause: { cause: 'held', words: 'blocked', at: TS, paused: TS } });
    killed();
    const { pass, launched, pid } = server(t);
    await pass();
    await pass();
    const lander = read(recordFile('@lander'));
    assert.deepEqual([launched, lander.done, Boolean(lander.pause?.paused)], [[], undefined, true]);
    setItem({ held: undefined });
    await pass();
    assert.deepEqual(launched, ['s-lander']);
    assert.deepEqual([read(recordFile('@lander')).pause, threadOf().at(-1).text], [undefined, 'Resumed: unblocked']);
    assert.deepEqual([entryIn('landers.json').pid, entryIn('headless-builders.json')], [pid(), undefined]);
  });
}
