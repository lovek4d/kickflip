// [The owner stops any running agent, and it stays stopped](../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)
// The owner's stop on a running agent's row, by its record's start: it stops that run alone, says so in their words, and
// nothing starts the run again or is owed for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { at, itemOf, onHome, read, scratchRepo, site, threadOf as linesOf, write } from './board-fixture.mjs';
import { briefsDue } from './briefs-due.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { waitHelper } from './helpers.mjs';
import { launchState, revive } from './runs.mjs';
import { TRACKED } from './run-files.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { stopAgent } from './stop.mjs';
import { BY_OWNER, ownerStopOf } from './stop-words.mjs';

const KEY = 'w/A1';
const NOW = Date.now();
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const orch = () => site('orch');
const recordFile = (agent = 'main') => at('waves', 'w', 'agents', agent === 'main' ? 'A1.json' : `A1@${agent}.json`);
const record = (agent) => read(recordFile(agent));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const never = async () => assert.fail('nothing launches');

// The orch board with task A1, item its fields, on a repo of its own, and its runs' records by agent name.
function boardOf(t, item, records = {}) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  fs.rmSync(at('waves', 'w', 'agents'), { recursive: true, force: true });
  fs.rmSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), { force: true });
  fs.rmSync(site('orch', 'data', TRACKED), { force: true });
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', phase: 'building', ...item }] });
  for (const [agent, fields] of Object.entries(records)) write(recordFile(agent), { label: 'Builder', kind: 'claude', model: 'opus', ...fields });
}
async function agent(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  await once(child, 'spawn');
  return child.pid;
}
const session = (pid) => ({ session: { id: 's1', pid, at: new Date().toISOString(), log: 'x.log' } });
const tap = (started) => stopAgent(orch(), KEY, { started, by: BY_OWNER, grace: Infinity });
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()), { items: true })).items;
const card = async () => (await items()).find((i) => i.key === KEY);
const says = () => linesOf('A1').at(-1).text;
const brief = (kind) => ({ kind, at: ago(9), ask: { text: 'Which way?' }, brief: { heading: 'h', text: 't', at: ago(8) } });

// Nothing launches A1, no brief is owed, and its one wait on a stopped run says the owner's words come first.
async function staysStopped(run) {
  assert.deepEqual(launchesDue(await items(), await launchState(orch(), { grace: 0 })), []);
  await revive(orch(), items, { launch: never });
  const it = await card();
  assert.deepEqual([briefsDue([it]), itemOf('A1').briefs], [[], undefined]);
  assert.deepEqual(it.waits.map((w) => w.kind), ['stopped']);
  assert.match(it.waits[0].next, new RegExp(`^The owner stopped its ${run}: .*Never brief, resume or land it again unasked$`));
}

test('a tap on a build stops it alone: its record says who, and nothing brings it back', async (t) => {
  const [build, reader, helper] = [await agent(t), await agent(t), await agent(t)];
  const starts = { main: ago(5), 'reader-1': ago(4), tests: ago(3) };
  boardOf(t, {}, {
    main: { started: starts.main, dispatched: 'hub', ...session(build) },
    'reader-1': { kind: 'reader', beside: true, started: starts['reader-1'], dispatched: 'hub', brief: brief('reader'), ...session(reader) },
    tests: { kind: 'helper', label: 'tests', task: 'Write them', started: starts.tests, ...session(helper) },
  });
  write(site('orch', 'data', TRACKED), { [KEY]: { kind: 'claude', model: 'opus', pid: build, log: 'x.log', relaunched: false } });
  await tap(starts.main);
  assert.deepEqual([build, reader, helper].map(alive), [false, true, true]);
  const { stopped, done } = record();
  assert.deepEqual([stopped.run, stopped.by, done], ['build', BY_OWNER, undefined]);
  assert.equal(says(), 'You stopped the build');
  assert.equal((await card()).builder.words, 'You stopped the build');
  await assert.rejects(tap(starts.main), /has just ended/);

  await tap(starts.tests);
  assert.deepEqual([reader, helper].map(alive), [true, false]);
  assert.equal(says(), 'You stopped helper tests');
  const { lines: [said] } = await waitHelper(orch(), KEY, { name: 'tests', alive: () => false });
  assert.match(said, /^helper tests was stopped by the owner/);

  await tap(starts['reader-1']);
  assert.equal(alive(reader), false);
  assert.equal(says(), 'You stopped the reader');
  assert.equal(itemOf('A1').lane, 'progress');
  await staysStopped('reader');
});

test("the wait after the owner's stop ends once the orchestrator writes, and the build still isn't its to restart", async (t) => {
  const pid = await agent(t);
  const started = ago(5);
  boardOf(t, {}, { main: { started, dispatched: 'hub', ...session(pid) } });
  await tap(started);
  await staysStopped('build');
  const file = site('orch', 'data', 'threads', 'w__A1.jsonl');
  fs.appendFileSync(file, `${JSON.stringify({ ts: new Date(Date.now() + 1000).toISOString(), who: 'claude', text: 'What comes next?', actor: { role: 'orchestrator' } })}\n`);
  assert.deepEqual((await card()).waits, []);
});

for (const [kind, phase] of [['grill', 'grilling'], ['prototype', 'prototyping'], ['reader', 'reading']]) {
  test(`a tap on a ${kind} ends it, owes nobody its brief, and leaves its task discussing`, async (t) => {
    const pid = await agent(t);
    const started = ago(5);
    boardOf(t, { lane: 'todo', phase }, { main: { kind, started, dispatched: 'hub', brief: brief(kind), ...session(pid) } });
    await tap(started);
    assert.equal(alive(pid), false);
    assert.deepEqual([record().stopped.run, record().stopped.by, record().stopped.at], [kind, BY_OWNER, record().done]);
    assert.ok(linesOf('A1').some((l) => l.text === `You stopped the ${kind}`));
    assert.equal(itemOf('A1').phase, 'discussing');
    await staysStopped(kind);
  });
}

test("a tap on the reader drawing the owner's Visual requests drops them, and one on a newer reader's stay", async (t) => {
  const pid = await agent(t);
  const started = ago(5);
  const entry = brief('reader');
  const request = (text, reader) => ({ at: ago(20), text, readers: [reader] });
  boardOf(t, { visual_requests: [request('mine', entry.brief.at), request('later', ago(1))] },
    { 'reader-1': { kind: 'reader', beside: true, started, dispatched: 'hub', brief: entry, ...session(pid) } });
  await tap(started);
  assert.deepEqual(itemOf('A1').visual_requests.map((r) => r.text), ['later']);
});

test('a tap on a build whose builder never ran puts the task back in Todo, in words that name the owner', async (t) => {
  const started = ago(5);
  boardOf(t, {}, { main: { started, dispatched: 'hub' } });
  await tap(started);
  assert.equal(itemOf('A1').lane, 'todo');
  assert.match(says(), /you stopped it before its builder ran/);
  assert.equal(linesOf('A1').at(-1).stopped_by, BY_OWNER);
  await staysStopped('build');
});

test('a tap on a build paused for the host ends its pause', async (t) => {
  const started = ago(5);
  boardOf(t, {}, { main: { started, dispatched: 'hub', session: { id: 's0', pid: 2 ** 22 + 12345, log: 'x.log', at: ago(4) }, pause: { cause: 'usage', words: 'usage limit', at: ago(3), paused: ago(3) } } });
  await tap(started);
  assert.equal(record().stopped.by, BY_OWNER);
  await staysStopped('build');
});

const handed = (started) => ({ started, dispatched: 'hub', done: ago(4), handed_back: ago(4), finished: { at: ago(4), text: 'Checked it.' } });

test("a tap on the row of a build whose land runs stops the land's process", async (t) => {
  const pid = await agent(t);
  const started = ago(9);
  boardOf(t, { land: { state: 'landing', since: ago(2), run: { pid } } }, { main: handed(started) });
  write(at('kickflip', 'landing', 'A1'), { pid, at: new Date().toISOString() });
  await tap(started);
  assert.equal(alive(pid), false);
  const { state, reason, stopped_by: by } = itemOf('A1').land;
  assert.deepEqual([state, reason, by, says()], ['failed', 'you stopped it', BY_OWNER, 'You stopped the merge']);
  await staysStopped('land');
});

test("a tap on a lander's own row stops the lander, and its land fails", async (t) => {
  const pid = await agent(t);
  const started = ago(1);
  boardOf(t, { land: { state: 'fixing', since: ago(1), from: 'land', reason: 'a conflict' } }, { main: handed(ago(9)), lander: { label: 'Lander', started, ...session(pid) } });
  await tap(started);
  assert.equal(alive(pid), false);
  assert.deepEqual([record('lander').stopped.by, itemOf('A1').land.state], [BY_OWNER, 'failed']);
  assert.match(says(), /^You stopped the (build|merge)$/);
});

test("a stopped build stays the owner's to restart whatever runs beside it since, and only a build started since ends that", () => {
  const stopped = { name: 'main', kind: 'claude', label: 'Builder', started: ago(9), stopped: { run: 'build', at: ago(8), by: BY_OWNER } };
  const reader = { name: 'reader-1', kind: 'reader', started: ago(7) };
  const stopOf = (...agents) => ownerStopOf({}, agents, [], null);
  assert.deepEqual(stopOf(stopped, reader), { at: stopped.stopped.at, run: 'build', build: true });
  assert.deepEqual(stopOf(stopped, { ...reader, stopped: { run: 'reader', at: ago(6), by: BY_OWNER } })?.build, true);
  assert.equal(stopOf(stopped, { ...stopped, name: 'lander', stopped: undefined, started: ago(5) }), null);
  assert.equal(stopOf({ ...stopped, stopped: { run: 'build', at: ago(8) } }), null, "the orchestrator's own stop is none");
});

for (const [what, land] of /** @type {[string, any][]} */ ([
  ['being checked', { state: 'checking', since: ago(2), check: { at: ago(4) } }],
  ['waiting its turn to land', { state: 'verified', since: ago(2) }],
])) {
  test(`a tap on a build ${what} with no process ends its land, so the board starts none`, async (t) => {
    const started = ago(9);
    boardOf(t, { land }, { main: handed(started) });
    await tap(started);
    const now = itemOf('A1').land;
    assert.deepEqual([now.state, now.stopped_by, now.check, says()], ['failed', BY_OWNER, land.check, 'You stopped the merge']);
    await staysStopped('land');
  });
}

test("a tap on a run the board didn't launch, or on one that ended, stops nothing and says why", async (t) => {
  const started = ago(5);
  boardOf(t, {}, { main: { started } });
  await assert.rejects(tap(started), /wasn't launched by the board/);
  await assert.rejects(tap(ago(60)), /has no agent running from then: it has just ended/);
  assert.equal(record().stopped, undefined);
});
