// A change to a question or a run's record is decided on what its file holds as it is saved
// ([Every change to a shared file is an edit](../docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)).
// Each test holds the file's lock until every writer waits at it, so what a writer read before then is old, and reads
// the file afterwards: an edit that changed a copy would save nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { atOnce } from '../shared/test-helpers.mjs';
import { passNews } from './builder-news.mjs';
import { at, lines, newsOf, onHome, question, read, site, wave, write } from './board-fixture.mjs';
import { fileAsks } from './asks.mjs';
import { dropPause, dropRerun, resumePaused } from './build-resume.mjs';
import { archiveCards, loadToChange } from './cards.mjs';
import { editOwner } from './edit-item.mjs';
import { requestHelper, waitHelper } from './helpers.mjs';
import { addCall } from './judgment-calls.mjs';
import { addPrototype } from './prototypes.mjs';
import { addQuestions, moveQuestions, resolveAnswered, resolveNoteAnswers, resolveQuestion, resolveSentAnswers, settleQuestion, settleRequested, stageImplement } from './questions.mjs';
import { restampReady } from './ready-land.mjs';
import { abandonPlanner, builderProgress, closeBuilders, closeRecord, markPaused, markStopped, requestPause, takeHoldStopped, verifyCalls } from './runs.mjs';
import { recordSummary } from './hand-back-calls.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const TS = '2026-12-22T10:00:00.000Z';
const LATER = '2026-12-22T11:00:00.000Z';
const orch = () => site('orch');
const ownerJSON = () => site('orch', 'data', 'owner.json');
const asked = (...items) => write(ownerJSON(), { topics: [], items });
const stored = (id) => read(ownerJSON()).items.find((q) => q.id === id);
const thread = () => { const file = site('orch', 'data', 'threads', 'w__A1.jsonl'); return fs.existsSync(file) ? lines(file) : []; };
const lined = (line) => thread().filter((m) => m.line === line).length;
const answer = (id) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: `e-${id}`, ts: new Date().toISOString(), kind: 'owner-answer', data: { id, choice: 'B' } }) + '\n');
const card = () => read(at('waves', 'w', 'wave.json')).items.find((it) => it.id === 'A1');
// Another writer's change to a question as run waits to save its own.
const beside = (run) => atOnce(ownerJSON(), [run, () => editOwner(orch(), (owner) => { owner.items.push(question('q-new', { topic: 'item:w/ENG-1' })); })]);

const recordFile = (agent) => at('waves', 'w', 'agents', `A1${agent ? `@${agent}` : ''}.json`);
const recorded = (fields = {}, agent = undefined) => { write(recordFile(agent), { label: 'Builder', started: TS, ...fields }); return recordFile(agent); };
const CALL = { at: LATER, text: 'Kept' };
// run at once with a judgment call recorded on the same record. → the record afterwards
const withCall = async (file, run) => {
  await atOnce(file, [run, () => addCall(file, CALL)]);
  assert.deepEqual(read(file).calls?.at(-1), CALL, 'the call recorded meanwhile stays');
  return read(file);
};

test('an answer that arrives while the orchestrator settles its question is kept, and the settle says so', async (t) => {
  onHome(t);
  asked(question('q1'));
  const settle = () => assert.rejects(settleQuestion(orch(), 'q1', 'The board keeps one list.', 'T-9'), /q1 was answered as this ran/);
  await atOnce(ownerJSON(), [settle], () => answer('q1'));
  assert.equal(stored('q1').resolved, undefined);
  assert.equal(lined('question-resolved'), 0);
  assert.equal(card().plan, undefined, 'nothing goes into the notes');
});

test('an answer that arrives while its question is resolved is kept, and the task is not marked as waiting', async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: wave().items.map((it) => ({ ...it, phase: 'discussing' })) });
  asked(question('q1'));
  for (const waitsOn of [undefined, 'implement']) {
    fs.rmSync(site('orch', 'data', 'events.jsonl'), { force: true });
    const resolve = () => assert.rejects(resolveQuestion(orch(), 'q1', 'Not needed.', { waitsOn }), /q1 was answered as this ran/);
    await atOnce(ownerJSON(), [resolve], () => answer('q1'));
    assert.equal(stored('q1').resolved, undefined);
    assert.equal(card().waits_on_owner, undefined);
  }
});

test("a question closed to wait on the owner's Start is resolved and its task marked", async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: wave().items.map((it) => ({ ...it, phase: 'discussing' })) });
  asked(question('q1'));
  await beside(() => resolveQuestion(orch(), 'q1', 'All clear.', { waitsOn: 'implement' }));
  assert.equal(stored('q1').resolved, 'All clear.');
  assert.equal(card().waits_on_owner.on, 'implement');
  assert.ok(stored('q-new'));
});

test("the owner's request from a question leaves it to the answer they sent meanwhile", async (t) => {
  onHome(t);
  asked(question('q1'));
  await atOnce(ownerJSON(), [() => settleRequested(orch(), 'visual-request', { question: 'q1' })], () => answer('q1'));
  assert.equal(stored('q1').resolved, undefined);
});

test('an answer that arrives while its question moves to another task is kept where it was asked', async (t) => {
  onHome(t);
  asked(question('q1'), question('q2', { topic: 'item:w/ENG-1' }));
  const move = () => assert.rejects(moveQuestions(orch(), ['q1', 'q2'], 'w/A1'), /q2 is answered; question move takes open questions/);
  await atOnce(ownerJSON(), [move], () => answer('q2'));
  assert.deepEqual([stored('q2').topic, stored('q2').resolved], ['item:w/ENG-1', undefined]);
});

test('questions added at once all stay, and an id taken meanwhile is refused', async (t) => {
  onHome(t);
  asked();
  await atOnce(ownerJSON(), ['q1', 'q2'].map((id) => () => addQuestions(orch(), question(id))));
  assert.deepEqual(read(ownerJSON()).items.map((q) => q.id).sort(), ['q1', 'q2']);
  const said = await atOnce(ownerJSON(), ['One?', 'Two?'].map((words) => () => addQuestions(orch(), question('q3', { question: words })).then(() => 'added', (e) => e.message)));
  assert.deepEqual(said.sort(), ['added', 'question id "q3" is already used']);
  assert.equal(read(ownerJSON()).items.filter((q) => q.id === 'q3').length, 1);
});

test('a question answered while the next one is added is followed by it', async (t) => {
  onHome(t);
  asked(question('q1'));
  await atOnce(ownerJSON(), [() => addQuestions(orch(), question('q2'))], () => answer('q1'));
  assert.ok(stored('q2'));
  assert.equal(stored('q1').resolved, 'Followed by q2');
});

test("each of the board's own closes of a question keeps a question added meanwhile", async (t) => {
  onHome(t);
  const closes = {
    'Answered with a note': () => resolveNoteAnswers(orch(), [{ id: 'q1', note: 'Neither' }]),
    Answered: () => resolveSentAnswers(orch(), [{ id: 'q1', choice: 'B' }]),
    'Acted on': () => resolveAnswered(orch(), 'w/A1', 'Acted on'),
    'Skipped: you tapped Start': () => stageImplement(orch(), 'w/A1', {}, 'tap'),
  };
  for (const [words, close] of Object.entries(closes)) {
    asked(question('q1'));
    answer('q1');
    await beside(close);
    assert.equal(stored('q1').resolved, words);
    assert.ok(stored('q-new'), words);
  }
});

test('a question added as a Done task leaves the board or comes back is kept', async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [...wave().items, { id: 'D1', title: 'feat: old', lane: 'done' }] });
  asked(question('q-old', { topic: 'item:w/D1', resolved: 'Done', resolved_at: TS }));
  await beside(() => archiveCards(orch(), [{ key: 'w/D1', closed_at: TS }]));
  assert.deepEqual(read(ownerJSON()).items.map((q) => q.id), ['q-new']);
  asked();
  await beside(() => loadToChange(orch(), 'w/D1'));
  assert.deepEqual(read(ownerJSON()).items.map((q) => q.id).sort(), ['q-new', 'q-old']);
});

test("an old ask's question moves to the ask's task beside one added meanwhile", async (t) => {
  onHome(t);
  write(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'e1', ts: TS, kind: 'ask', data: { text: 'Ask one' } }) + '\n');
  asked(question('q1', { topic: 'item:ask:e1' }));
  let filed;
  await beside(async () => { filed = await fileAsks(orch()); });
  assert.equal(stored('q1').topic, `item:${filed[0]}`);
  assert.ok(stored('q-new'));
});

test('two prototypes recorded at once both stay, and one topic is recorded once', async (t) => {
  onHome(t);
  const file = site('orch', 'data', 'prototypes.json');
  const add = (topic) => () => addPrototype(orch(), { topic, title: topic, options: ['A:One'] }).then(() => 'added', (e) => e.message);
  await atOnce(file, [add('one'), add('two')]);
  assert.deepEqual(read(file).prototypes.map((p) => p.topic).sort(), ['one', 'two']);
  const said = await atOnce(file, [add('three'), add('three')]);
  assert.match(said.sort().at(-1), /prototype three is already recorded/);
  assert.equal(read(file).prototypes.length, 3);
});

test('two helpers asked for under one name at once: the first is launched, the second refused', async (t) => {
  onHome(t);
  const ask = (task) => () => requestHelper(orch(), 'w/A1', { name: 'tests', task }).then(() => task, (e) => e.message);
  const said = await atOnce(recordFile('tests'), [ask('One'), ask('Two')]);
  const refused = said.findIndex((s) => /already has an agent named tests/.test(s));
  assert.ok(refused >= 0, said.join());
  assert.equal(read(recordFile('tests')).task, said[1 - refused]);
  assert.equal(lined('helper-asked'), 1);
});

test('each change to a build record keeps a judgment call recorded meanwhile', async (t) => {
  onHome(t);
  const pause = { cause: 'usage', words: 'usage limit', at: TS };
  const agents = at('waves', 'w');

  assert.equal((await withCall(recorded(), () => requestPause(orch(), 'w/A1', { cause: 'held', words: 'blocked' }))).pause.words, 'blocked');
  assert.ok((await withCall(recorded({ pause }), () => markPaused(orch(), 'w/A1'))).pause.paused);
  assert.equal((await withCall(recorded({ pause }), () => dropPause(orch(), 'w/A1'))).pause, undefined);
  assert.equal((await withCall(recorded({ pause: { ...pause, paused: TS } }), async () => (await resumePaused(orch(), 'w/A1')).resumed(true))).pause, undefined);
  assert.equal((await withCall(recorded(), () => builderProgress(orch(), 'w/A1', 'Writing it', { phase: 'building', eta: LATER }))).eta, LATER);
  assert.equal((await withCall(recorded(), () => markStopped(orch(), 'w/A1', 'build'))).stopped.run, 'build');
  assert.equal((await withCall(recorded({ calls: [{ at: TS, text: 'One' }] }), () => recordSummary(orch(), 'w/A1', { summary: 'Built it.', calls: '1' }, {}))).summary, 'Built it.');
  assert.ok((await withCall(recorded({ eta: LATER }), () => closeRecord(orch(), 'w/A1', {}))).done);
  assert.equal((await withCall(recorded(), () => closeBuilders(agents, 'A1', false, { handedBack: LATER }))).handed_back, LATER);
  assert.equal((await withCall(recorded({ done: TS, handed_back: TS }), () => closeBuilders(agents, 'A1', false, { endHandBack: true }))).handed_back, undefined);
  assert.equal((await withCall(recorded({ done: TS, hold_stopped: true }), () => takeHoldStopped(orch(), 'w/A1'))).hold_stopped, undefined);
  assert.ok((await withCall(recorded({ done: TS, finished: { at: TS, text: 'Done.' } }), () => restampReady(orch(), 'w/A1', 'Done.'))).finished.at > LATER);
  assert.ok((await withCall(recorded({ kind: 'grill' }), () => abandonPlanner(orch(), 'w/A1', ['planner-failed', { kind: 'grill', error: 'x' }]))).done);
  assert.ok((await withCall(recorded({ kind: 'grill' }), () => stageImplement(orch(), 'w/A1', {}, 'tap'))).done);
  const brief = { kind: 'reader', at: TS, brief: { heading: 'H', text: 'T', at: TS } };
  fs.rmSync(recordFile());
  assert.equal((await withCall(recorded({ kind: 'reader', beside: true, brief }, 'reader-1'), () => closeBuilders(agents, 'A1', false, { held: true }))).pause.cause, 'held');
  assert.equal((await withCall(recorded({ kind: 'reader', beside: true, done: TS, brief, pause: { cause: 'held', paused: TS } }, 'reader-1'), () => closeBuilders(agents, 'A1', true))).pause, undefined);
});

test('a rerun mark comes off a build beside a call recorded meanwhile', async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: wave().items.map((it) => ({ ...it, lane: 'progress' })) });
  const file = recorded({ done: TS, handed_back: TS, rerun: { at: TS, from: 'land', text: 'x' } });
  await passNews(orch(), 'w/A1', { from: 'land', text: 'x' });
  assert.equal(newsOf(read(file)).length, 1);
  const { rerun, done } = await withCall(file, () => dropRerun(orch(), 'w/A1'));
  assert.deepEqual([rerun, newsOf(read(file)), done], [undefined, [], TS]);
});

test("a build closed while a change to it waits stays closed, with none of the change", async (t) => {
  onHome(t);
  for (const change of [() => requestPause(orch(), 'w/A1', { cause: 'held', words: 'blocked' }), () => markStopped(orch(), 'w/A1', 'build'), () => closeRecord(orch(), 'w/A1', { note: 'Closed twice' })]) {
    const file = recorded();
    await atOnce(file, [change], () => write(file, { ...read(file), done: LATER }));
    assert.deepEqual(read(file), { label: 'Builder', started: TS, done: LATER });
  }
});

test('a pause two commands reach at once is marked and told once', async (t) => {
  onHome(t);
  const file = recorded({ pause: { cause: 'usage', words: 'usage limit', at: TS } });
  const [one, two] = await atOnce(file, [1, 2].map(() => () => markPaused(orch(), 'w/A1')));
  assert.deepEqual(one, two);
  assert.equal(lined('paused'), 1);
});

test('a judgment call recorded while the calls are verified leaves them all unverified', async (t) => {
  onHome(t);
  const file = recorded({ done: LATER, handed_back: LATER, calls: [{ at: TS, text: 'One' }] });
  const verify = () => assert.rejects(verifyCalls(orch(), 'w/A1', {}), /recorded another judgment call as this ran/);
  await atOnce(file, [verify], () => write(file, { ...read(file), calls: [{ at: TS, text: 'One' }, CALL] }));
  assert.equal(read(file).verified, undefined);
  assert.equal(read(file).calls.length, 2);
});

test("a helper's wait marks its spawner beside a call recorded meanwhile, and a spawner with no record gets none", async (t) => {
  onHome(t);
  recorded({ kind: 'helper', done: LATER }, 'tests');
  const wait = () => waitHelper(orch(), 'w/A1', { name: 'tests', alive: () => true });
  await wait();
  assert.equal(fs.existsSync(path.join(recordFile())), false);
  assert.equal((await withCall(recorded(), wait)).waits, undefined);
});
