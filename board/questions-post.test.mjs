// docs/adr/2026-12-09-0057-a-question-posts-when-it-is-added.md: the board holds no question behind a running planner;
// the orchestrator settles one the board already answers after it posted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, at, site, write, read, board, question } from './board-fixture.mjs';
import { publishStagedLeft } from './migrations.mjs';

const gate = (id) => question(id, { topic: 'item:w/A1', question: 'Prototype round first?', options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No', recommended: true }], prototype_gate: true });
const owner = () => read(site('orch', 'data', 'owner.json')).items;
const thread = () => fs.readFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const add = async (...questions) => {
  write(path.join(home, 'q.json'), questions);
  const r = await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'));
  assert.equal(r.code, 0, r.err);
  return r;
};
const heldFiles = () => ['staged-questions.json', 'screening.json'].filter((f) => fs.existsSync(site('orch', 'data', f)));

for (const kind of ['grill', 'prototype']) {
  test(`a question added while a ${kind} planner runs on its task posts at once, one batch after another, and the planner's end posts nothing more`, async () => {
    const start = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', kind);
    assert.equal(start.code, 0, start.err);
    const first = await add(question('q1', { topic: 'item:w/A1' }));
    assert.doesNotMatch(first.out, /staged/);
    assert.deepEqual(owner().map((q) => [q.id, Boolean(q.resolved)]), [['q1', false]]);
    assert.deepEqual(thread().filter((l) => l.line === 'questions-added').map((l) => l.questions), [['q1']]);
    await add(question('q2', { topic: 'item:w/A1' }), gate('q-gate'));
    assert.deepEqual(owner().map((q) => [q.id, Boolean(q.resolved)]), [['q1', false], ['q2', false], ['q-gate', false]]);
    assert.deepEqual(thread().filter((l) => l.line === 'questions-added').map((l) => l.questions), [['q1'], ['q2', 'q-gate']]);
    const done = await board('--site', 'orch', 'builder', 'done', 'w/A1', '--next', 'x');
    assert.equal(done.code, 0, done.err);
    assert.deepEqual(owner().map((q) => q.id), ['q1', 'q2', 'q-gate']);
    assert.deepEqual(heldFiles(), []);
  });
}

test('question settle closes an open question the board already answers, into the notes; never the prototype question, nor one answered already', async () => {
  await add(question('q1', { topic: 'item:w/A1' }), gate('q-gate'));
  const settle = (id, ...more) => board('question', 'settle', id, '--site', 'orch', '--answered-by', 'T-9', ...more);
  assert.match((await settle('q-gate', '--note', 'No.')).err, /prototype question, which is the owner's/);
  assert.match((await settle('nope', '--note', 'x')).err, /no question "nope"/);
  assert.match((await board('question', 'settle', 'q1', '--site', 'orch', '--note', 'x')).err, /--answered-by/);
  const settled = await settle('q1', '--note', 'The board already keeps one list.');
  assert.equal(settled.code, 0, settled.err);
  assert.deepEqual(owner().map((q) => [q.id, q.resolved ?? null]), [['q1', 'Settled by the orchestrator, answered in T-9: The board already keeps one list.'], ['q-gate', null]]);
  const notes = fs.readFileSync(at('waves', 'w', read(at('waves', 'w', 'wave.json')).items[0].plan), 'utf8');
  assert.match(notes, /## Answers \(orchestrator, \d\d\/\d\d \d\d:\d\d\)\n- q1 \(.*\): settled by the orchestrator, answered in T-9\. "The board already keeps one list\."/);
  assert.equal(thread().at(-1).line, 'question-resolved');
  assert.match((await settle('q1', '--note', 'Again.')).err, /isn't staged, so its question q1 stays answered as it is/);
});

test('question publish is gone', async () => {
  const r = await board('question', 'publish', 'w/A1', '--site', 'orch');
  assert.deepEqual([r.code, r.out], [2, '']);
});

test('questions staged or screening on disk publish, in the order added, and the files go; a gone task\'s are dropped', async (t) => {
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  write(site('orch', 'data', 'staged-questions.json'), {
    'w/A1': [question('q1', { topic: 'item:w/A1', asked_by: 'claude' }), question('q2', { topic: 'item:w/A1', asked_by: 'claude' })],
    'w/GONE': [question('q3', { topic: 'item:w/GONE' })],
  });
  write(site('orch', 'data', 'screening.json'), { 'w/A1': '2026-12-09T00:00:00.000Z' });
  assert.deepEqual(await publishStagedLeft(site('orch')), ['data/staged-questions.json: 2 held questions posted, 1 on a gone task dropped']);
  assert.deepEqual(owner().map((q) => [q.id, Boolean(q.asked_at), Boolean(q.resolved)]), [['q1', true, false], ['q2', true, false]]);
  assert.deepEqual(thread().filter((l) => l.line === 'questions-added').map((l) => l.questions), [['q1', 'q2']]);
  assert.deepEqual(heldFiles(), []);
  assert.deepEqual(await publishStagedLeft(site('orch')), []);
});
