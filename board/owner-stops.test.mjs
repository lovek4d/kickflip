// [The owner stops any running agent, and it stays stopped](../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)
// The owner's stop on a running agent's row, by its record's start: it stops that run alone, says so in their words, and
// nothing starts the run again or is owed for it. Beside it, what each other way a brief is dropped does with the
// question the owner's request was tapped on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { at, itemOf, onHome, onOrch, read, scratchRepo, site, threadOf as linesOf, write } from './board-fixture.mjs';
import { briefsDue } from './briefs-due.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { readDrafts, saveDraft } from '../shared/drafts.mjs';
import { readEvents } from './files.mjs';
import { waitHelper } from './helpers.mjs';
import { overduePrototypes, PROTOTYPE_WAIT } from './prototype-waits.mjs';
import { handedOver, unrecorded } from './questions.mjs';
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

for (const kind of ['grill', 'prototype', 'reader']) {
  test(`a tap on a ${kind} ends it, owes nobody its brief, and leaves its task discussing`, async (t) => {
    const pid = await agent(t);
    const started = ago(5);
    boardOf(t, { lane: 'todo', phase: 'discussing' }, { main: { kind, started, dispatched: 'hub', brief: brief(kind), ...session(pid) } });
    await tap(started);
    assert.equal(alive(pid), false);
    assert.deepEqual([record().stopped.run, record().stopped.by, record().stopped.at], [kind, BY_OWNER, record().done]);
    assert.ok(linesOf('A1').some((l) => l.text === `You stopped the ${kind}`));
    assert.equal(itemOf('A1').phase, 'discussing');
    await staysStopped(kind);
  });
}

const REQUEST = { grill: 'grill-more', prototype: 'prototype-request' };
const events = () => site('orch', 'data', 'events.jsonl');
const tapped = (kind, id, question, fields = { note: 'Bigger', choice: 'B' }) => ({ id, ts: ago(9), kind: REQUEST[kind], data: { key: KEY, question, ...fields } });
const asking = (id) => ({ id, topic: `item:${KEY}`, question: 'Keep it?', options: [{ id: 'A', label: 'Keep' }, { id: 'B', label: 'Drop' }] });
const boardNow = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch())));
const questionNow = async (id = 'q1') => (await boardNow()).owner.find((q) => q.id === id);
const draftOf = async (id = 'q1') => {
  const { text, choice } = (await readDrafts(orch()))[`q:${id}`] ?? {};
  return { text, choice };
};

// A planner of kind on A1's question q1, sent there by the owner's request r1, its brief holding requests.
/** @param {any} t @param {string} kind @param {any} [how] */
async function planning(t, kind, { events: log = [tapped(kind, 'r1', 'q1')], requests = [{ event: 'r1', question: 'q1' }], tap: theirs = true, ...item } = {}) {
  const pid = await agent(t);
  const started = ago(5);
  boardOf(t, { lane: 'todo', phase: 'discussing', ...item }, { main: { kind, started, dispatched: 'hub', brief: { ...brief(kind), ...(theirs ? { tap: true } : {}), requests }, ...session(pid) } });
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [asking('q1')] });
  write(events(), log.map((e) => `${JSON.stringify(e)}\n`).join(''));
  fs.rmSync(site('orch', 'data', 'drafts.json'), { force: true });
  return { started };
}

for (const kind of ['grill', 'prototype']) {
  test(`a tap on a ${kind} a question was sent to opens it again, with the owner's pick and note, and nothing is overdue`, async (t) => {
    const { started } = await planning(t, kind);
    assert.equal((await questionNow()).state, 'requested');
    await tap(started);
    assert.equal((await questionNow()).state, 'open');
    assert.deepEqual(await draftOf(), { text: 'Bigger', choice: 'B' });
    assert.equal(await handedOver(orch(), [{ id: 'q1' }]), null);
    assert.equal((await unrecorded(orch(), [{ id: 'q1' }])).length, 1);
    assert.deepEqual(overduePrototypes(await boardNow(), await readEvents(orch()), NOW + PROTOTYPE_WAIT), []);
    assert.equal(itemOf('A1').phase, 'discussing');
    await staysStopped(kind);
  });
}

test('a question asked for again since the run started still waits, on the newer request alone', async (t) => {
  const owed = { kind: 'prototype', at: ago(2), tap: true, requests: [{ event: 'r2', question: 'q1' }] };
  const { started } = await planning(t, 'prototype', { events: [tapped('prototype', 'r1', 'q1'), { ...tapped('prototype', 'r2', 'q1'), ts: ago(2) }], briefs: [owed] });
  await tap(started);
  const { state, request } = await questionNow();
  assert.deepEqual([state, request.id], ['requested', 'r2']);
  assert.deepEqual(await draftOf(), { text: undefined, choice: undefined });
  assert.deepEqual([itemOf('A1').phase, itemOf('A1').briefs], ['discussing', [owed]]);
});

test("a request the run didn't hold stays, and no earlier one of the run's comes back once a later one ends", async (t) => {
  const log = [tapped('prototype', 'r1', 'q1'), { ...tapped('prototype', 'r2', 'q1'), ts: ago(7) }];
  const { started } = await planning(t, 'prototype', { events: log, requests: log.map(({ id }) => ({ event: id, question: 'q1' })) });
  await tap(started);
  assert.equal((await questionNow()).state, 'open');
});

test("a brief from before requests were stored withdraws what its question waits on", async (t) => {
  const { started } = await planning(t, 'prototype', { requests: undefined });
  const record = read(recordFile());
  write(recordFile(), { ...record, brief: { ...record.brief, ask: { question: 'q1', note: 'Bigger' } } });
  await tap(started);
  assert.equal((await questionNow()).state, 'open');
});

test('what the owner has typed on the question since the request stays', async (t) => {
  const { started } = await planning(t, 'prototype');
  await saveDraft(orch(), { id: 'q:q1', text: 'Never mind', files: [] });
  await tap(started);
  assert.deepEqual(await draftOf(), { text: 'Never mind', choice: undefined });
});

// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md
test('a file attached to the question since the request stays, beside the pick and note that come back', async (t) => {
  const { started } = await planning(t, 'prototype');
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  await saveDraft(orch(), { id: 'q:q1', text: '', files: [shot], times: { files: new Date().toISOString() } });
  await tap(started);
  assert.deepEqual([await draftOf(), (await readDrafts(orch()))['q:q1'].files], [{ text: 'Bigger', choice: 'B' }, [shot]]);
});

for (const field of ['text', 'choice']) {
  test(`a draft whose ${field === 'text' ? 'note' : 'pick'} the owner emptied since the request stays empty`, async (t) => {
    const { started } = await planning(t, 'prototype');
    await saveDraft(orch(), { id: 'q:q1', text: '', files: [], times: { [field]: ago(1) } });
    await tap(started);
    assert.deepEqual(await draftOf(), { text: '', choice: undefined });
  });
}

// The page empties what a send took as of when it was typed (ui-questions.js questionDrafts.taken), before the request.
test("the pick and note a request's send emptied come back", async (t) => {
  const { started } = await planning(t, 'prototype');
  await saveDraft(orch(), { id: 'q:q1', text: '', files: [], times: { text: ago(10), choice: ago(10) } });
  await tap(started);
  assert.deepEqual(await draftOf(), { text: 'Bigger', choice: 'B' });
});

// A request keeps when the page made it, by the device's clock, which a draft's times are by.
test('an emptying is since the request by when the page made it, not when it arrived', async (t) => {
  const { started } = await planning(t, 'prototype', { events: [{ ...tapped('prototype', 'r1', 'q1'), made: ago(20) }] });
  await saveDraft(orch(), { id: 'q:q1', text: '', files: [], times: { text: ago(15) } });
  await tap(started);
  assert.deepEqual(await draftOf(), { text: '', choice: undefined });
});

test('a request with a note and no pick preselects none', async (t) => {
  const { started } = await planning(t, 'prototype', { events: [tapped('prototype', 'r1', 'q1', { note: 'Bigger', choice: null })] });
  await tap(started);
  assert.deepEqual(await draftOf(), { text: 'Bigger', choice: undefined });
});

test("the orchestrator's stop leaves the question waiting, and owes its request again", async (t) => {
  await planning(t, 'prototype');
  await stopAgent(orch(), KEY, { grace: Infinity });
  assert.equal((await questionNow()).state, 'requested');
  assert.deepEqual(itemOf('A1').briefs.map((b) => [b.kind, b.requests]), [['prototype', [{ event: 'r1', question: 'q1' }]]]);
  assert.deepEqual(await draftOf(), { text: undefined, choice: undefined });
});

// [A request ends on its question wherever its brief is dropped](../docs/adr/2026-12-26-2255-a-request-ends-on-its-question-wherever-its-brief-is-dropped.md)
const orchestratorStops = () => stopAgent(orch(), KEY, { grace: Infinity });
const openAgain = async () => {
  assert.equal((await questionNow()).state, 'open');
  assert.deepEqual(await draftOf(), { text: 'Bigger', choice: 'B' });
  assert.deepEqual(overduePrototypes(await boardNow(), await readEvents(orch()), NOW + PROTOTYPE_WAIT), []);
};
const cli = async (...args) => {
  const r = await onOrch(...args);
  assert.equal(r.code, 0, r.err);
  return r.out;
};
const owedOn = (kind, extra = {}) => ({ kind, at: ago(2), tap: true, requests: [{ event: 'r1', question: 'q1' }], ...extra });
// A1 owes a prototype brief for the owner's request on q1, with no agent on it.
async function owing(t, fields = {}) {
  await planning(t, 'prototype', { briefs: [owedOn('prototype')], ...fields });
  fs.rmSync(recordFile(), { force: true });
}

for (const kind of ['grill', 'prototype']) {
  test(`the orchestrator's message after it stops a ${kind} opens the question it was sent from`, async (t) => {
    await planning(t, kind);
    await orchestratorStops();
    assert.equal((await questionNow()).state, 'requested', 'still its to brief');
    await cli('thread', KEY, '--text', 'No need');
    await openAgain();
    assert.equal(await handedOver(orch(), [{ id: 'q1' }]), null);
    assert.deepEqual([itemOf('A1').briefs, itemOf('A1').phase], [undefined, 'discussing']);
  });
}

test('a question asked for again before the orchestrator writes still waits', async (t) => {
  await planning(t, 'prototype', { events: [tapped('prototype', 'r1', 'q1'), { ...tapped('prototype', 'r2', 'q1'), ts: ago(2) }], briefs: [owedOn('prototype', { requests: [{ event: 'r2', question: 'q1' }] })] });
  await orchestratorStops();
  await cli('thread', KEY, '--text', 'Drawing it next');
  const { state, request } = await questionNow();
  assert.deepEqual([state, request.id], ['requested', 'r2']);
});

test('a question the orchestrator briefs again stays requested through its message', async (t) => {
  await planning(t, 'prototype');
  await orchestratorStops();
  const draft = at('draft.md');
  write(draft, 'Draw the two.');
  await cli('item', 'brief', KEY, '--kind', 'prototype', '--file', draft);
  await cli('thread', KEY, '--text', 'Briefed it again');
  assert.equal((await questionNow()).state, 'requested');
});

test("a stopped planner's request from a brief the orchestrator wrote is owed as the owner's", async (t) => {
  await planning(t, 'prototype', { tap: false });
  await orchestratorStops();
  assert.deepEqual(itemOf('A1').briefs.map((b) => [b.tap, b.requests]), [[true, [{ event: 'r1', question: 'q1' }]]]);
});

test('the orchestrator stopping a planner that drew a Visual request too opens its question, the request waiting again', async (t) => {
  await planning(t, 'prototype');
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  wave.items[0].visual_requests = [{ at: ago(20), text: 'The fold', readers: [read(recordFile()).brief.brief.at] }];
  write(file, wave);
  await orchestratorStops();
  await openAgain();
});

test('the orchestrator moving the task back to discussing opens the question', async (t) => {
  await owing(t);
  await cli('item', 'set', KEY, '--phase', 'discussing');
  assert.equal(itemOf('A1').briefs, undefined);
  await openAgain();
});

test("triage leaves the owner's request waiting", async (t) => {
  await owing(t, { phase: undefined, unfiled: true });
  await cli('item', 'triage', KEY, '--title', 'fix(board): fold', '--phase', 'discussing');
  assert.equal((await questionNow()).state, 'requested');
});

// A2 beside A1, the task that does A1's work.
const second = () => {
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: [...wave.items, { id: 'A2', title: 'feat: A2', lane: 'todo', phase: 'discussing' }] });
};

test('a task replaced by another, left for Done, opens the question its brief was for', async (t) => {
  await owing(t);
  second();
  await cli('item', 'replace', KEY, '--with', 'w/A2', '--text', 'same work.');
  assert.deepEqual([itemOf('A1').briefs, itemOf('A1').waits_on_owner.on], [undefined, 'close']);
  await openAgain();
});

test('a task split into parts, left for Done, opens the question its brief was for', async (t) => {
  await owing(t);
  const notes = at('part.md');
  write(notes, 'Its part.');
  await cli('item', 'split', KEY, '--into', `feat: one part|${notes}`, '--into', `feat: another part|${notes}`);
  assert.equal(itemOf('A1').briefs, undefined);
  await openAgain();
});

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

test('a tap on a build waiting its turn to land with no process ends its land, so the board starts none', async (t) => {
  const started = ago(9);
  boardOf(t, { land: { state: 'verified', since: ago(2) } }, { main: handed(started) });
  await tap(started);
  const now = itemOf('A1').land;
  assert.deepEqual([now.state, now.stopped_by, says()], ['failed', BY_OWNER, 'You stopped the merge']);
  await staysStopped('land');
});

test('a tap on a build being checked with no process fails no land: it reads stopped, and the board starts none', async (t) => {
  const started = ago(9);
  const { finished: _, ...unready } = handed(started);
  boardOf(t, { land: { state: 'checking', since: ago(2), check: { at: ago(4) } } }, { main: unready });
  await tap(started);
  assert.deepEqual([itemOf('A1').land, record().done, record().stopped.by, says()], [undefined, undefined, BY_OWNER, 'You stopped the build']);
  await staysStopped('build');
});

test("a tap on a run the board didn't launch, or on one that ended, stops nothing and says why", async (t) => {
  const started = ago(5);
  boardOf(t, {}, { main: { started } });
  await assert.rejects(tap(started), /wasn't launched by the board/);
  await assert.rejects(tap(ago(60)), /has no agent running from then: it has just ended/);
  assert.equal(record().stopped, undefined);
});
