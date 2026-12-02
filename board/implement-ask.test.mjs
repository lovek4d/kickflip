// docs/adr/2026-11-18-0100-implement-is-only-the-cards-tap.md: no question offers Implement. A grill ends its round
// with no Implement ask; the card goes back to discussing once every question is answered, owing the orchestrator's
// review, which offers Implement (docs/adr/2026-12-01-1700-a-grills-last-answer-waits-on-the-orchestrators-review.md);
// only the owner's tap stages it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addQuestions, appendMessage, recordOwnerTap, settleAnswers, stageImplement, stopPlanner } from './store.mjs';
import { dropNextGates } from './migrations.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const other = (id = 'q-other') => ({ id, topic: 'item:t/A1', question: 'Which?', options: [{ id: 'a', label: 'A' }] });
const oldNext = (id = 'q-next') => ({ id, topic: 'item:t/A1', question: 'What next, given these answers?', options: [{ id: 'implement', label: 'Implement' }, { id: 'prototype', label: 'Prototype first' }, { id: 'discuss', label: 'Keep discussing' }], next_gate: true });
const oldGate = (id = 'q-gate') => ({ id, topic: 'item:t/A1', question: 'Prototype round first?', options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], prototype_gate: true });
const ASK = 'Answer the questions, then tap Implement when the plan reads right.';

function world(fields = {}) {
  const site = tempDir('implement-ask-');
  const data = path.join(site, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'notes.md'), '# Task\n');
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'Card', lane: 'todo', phase: 'grilling', size: 'small', plan: 'notes.md', ...fields }] }));
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [] }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  const answer = (id, choice) => {
    const a = { id, choice, note: '' };
    fs.appendFileSync(path.join(data, 'events.jsonl'), JSON.stringify({ id: `e-${id}`, ts: new Date().toISOString(), kind: 'owner-answer', data: a }) + '\n');
    return a;
  };
  const read = () => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items[0];
  const owner = () => JSON.parse(fs.readFileSync(path.join(data, 'owner.json'), 'utf8'));
  const resolved = (id) => owner().items.find((q) => q.id === id).resolved ?? null;
  const threadFile = path.join(data, 'threads', 't__A1.jsonl');
  const thread = () => (fs.existsSync(threadFile) ? fs.readFileSync(threadFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  // Questions already in owner.json, as an older board published them.
  const published = (...qs) => fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: qs.map((q) => ({ ...q, asked_at: new Date().toISOString() })) }));
  const grill = () => {
    fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(data, 'agents', 'A1.json'), JSON.stringify({ kind: 'grill', label: 'Grilling', started: new Date().toISOString() }));
  };
  return { site, data, answer, read, owner, resolved, thread, published, grill };
}

test('question add refuses next_gate as an unknown field, and an Implement option on any question', async () => {
  const { site } = world();
  await assert.rejects(addQuestions(site, oldNext()), /next_gate/);
  const asks = (options) => ({ ...other(), options });
  await assert.rejects(addQuestions(site, asks([{ id: 'implement', label: 'Build it' }, { id: 'a', label: 'A' }])), /Implement option.*card's Implement tap.*thread t\/A1 --implement/);
  await assert.rejects(addQuestions(site, asks([{ id: 'go', label: 'Implement as shown' }])), /Implement option/);
  await addQuestions(site, asks([{ id: 'a', label: 'Implementation notes first' }]));
});

test("a grill's card goes back to discussing once every question is answered, owing no tap until the orchestrator offers Implement, unstaged", async () => {
  const w = world();
  await addQuestions(w.site, [other(), other('q-two')]);
  assert.deepEqual(await settleAnswers(w.site, [w.answer('q-other', 'a')]), { prototype: [] });
  assert.equal(w.read().phase, 'grilling');
  assert.deepEqual(await settleAnswers(w.site, [w.answer('q-two', 'a')]), { prototype: [] });
  assert.equal(w.read().phase, 'discussing');
  assert.equal(w.read().waits_on_owner, undefined);
  await appendMessage(w.site, 't/A1', { text: ASK, implement: true });
  assert.deepEqual([w.read().waits_on_owner.on, w.read().waits_on_owner.phase], ['implement', 'discussing']);
  await stageImplement(w.site, 't/A1', { text: '' });
  assert.equal(w.read().phase, 'staging');
  assert.equal(w.read().waits_on_owner, undefined);
});

test("a grilling card's last answer leaves it discussing with no Implement ask, its answers waiting on the orchestrator; thread --implement then lights Implement", async () => {
  const w = world();
  await addQuestions(w.site, other());
  assert.deepEqual(await settleAnswers(w.site, [w.answer('q-other', 'a')]), { prototype: [] });
  assert.equal(w.read().phase, 'discussing');
  assert.equal(w.read().waits_on_owner, undefined);
  assert.equal(w.thread().some((l) => l.line === 'staged'), false);
  await appendMessage(w.site, 't/A1', { text: ASK, implement: true });
  assert.equal(w.read().waits_on_owner.on, 'implement');
});

test('a grill that asks nothing and ends still faults, its card staying in grilling for the orchestrator', async () => {
  const w = world();
  w.grill();
  await stopPlanner(w.site, 't/A1', { note: 'Asked nothing' });
  assert.equal(w.read().phase, 'grilling');
  assert.ok(w.thread().some((l) => l.line === 'planner-unasked'));
});

test("an open old prototype question's no is not Implement: the card returns to discussing owing the orchestrator's review, unstaged", async () => {
  const w = world();
  w.published(oldGate());
  assert.deepEqual(await settleAnswers(w.site, [w.answer('q-gate', 'no')]), { prototype: [] });
  assert.equal(w.read().phase, 'discussing');
  assert.equal(w.read().waits_on_owner, undefined);
});

test("the boot migration resolves an open next question with a note, and its card falls back to discussing owing the orchestrator's review; gates.next goes", async () => {
  const w = world({ gates: { next: 'discuss', prototype: 'no' } });
  w.published(oldNext());
  const lines = await dropNextGates(w.site);
  assert.deepEqual(lines, ['t: 1 closing questions resolved, Implement is only the tap', 't: 1 tasks dropped their Keep discussing']);
  assert.match(w.resolved('q-next'), /orchestrator offers it/);
  assert.equal(w.read().phase, 'discussing');
  assert.equal(w.read().waits_on_owner, undefined);
  assert.deepEqual(w.read().gates, { prototype: 'no' });
  assert.deepEqual(await dropNextGates(w.site), [], 'a second pass changes nothing');
});

test('the boot migration leaves a card with another open question grilling, discussing with no Implement ask once that is answered', async () => {
  const w = world();
  w.published(oldNext(), other());
  await dropNextGates(w.site);
  assert.ok(w.resolved('q-next'));
  assert.equal(w.read().phase, 'grilling');
  await settleAnswers(w.site, [w.answer('q-other', 'a')]);
  assert.equal(w.read().phase, 'discussing');
  assert.equal(w.read().waits_on_owner, undefined);
});

test('the boot migration resolves a next question on a card that has had Implement without marking it, and drops a staged one', async () => {
  const w = world({ phase: 'staging' });
  w.published(oldNext());
  fs.writeFileSync(path.join(w.data, 'staged-questions.json'), JSON.stringify({ 't/A1': [oldNext('q-staged'), other()] }));
  await dropNextGates(w.site);
  assert.ok(w.resolved('q-next'));
  assert.equal(w.read().phase, 'staging');
  assert.equal(w.read().waits_on_owner, undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.data, 'staged-questions.json'), 'utf8'))['t/A1'].map((q) => q.id), ['q-other']);
});

// docs/adr/2026-11-16-1030-implement-stages-a-blocked-card-and-keeps-the-block.md
test('an Implement on a held card stages it and keeps the block and its pick-up time, with no Unblocked line; Unblock still lifts it', async () => {
  const w = world({ phase: 'discussing', held: true, pick_up_at: '2026-11-18T00:00:00.000Z' });
  await stageImplement(w.site, 't/A1', { text: '' });
  assert.equal(w.read().phase, 'staging');
  assert.equal(w.read().held, true);
  assert.equal(w.read().pick_up_at, '2026-11-18T00:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(w.thread()), /Unblocked/);
  await recordOwnerTap(w.site, 'card-hold', { key: 't/A1', hold: false });
  assert.equal(w.read().held, undefined);
  assert.equal(w.read().phase, 'staging');
});

// docs/adr/2026-11-24-0200-a-read-only-helper-never-moves-a-card.md
test('the return-helper-cards migration sends a card only read-only helpers moved to In Progress back to Todo, discussing', async () => {
  const { returnHelperCards } = await import('./migrations.mjs');
  const w = world({ lane: 'progress', phase: 'reading' });
  const agents = path.join(w.site, 'data', 'agents');
  fs.mkdirSync(agents);
  fs.writeFileSync(path.join(agents, 'A1@measure.json'), JSON.stringify({ kind: 'helper', writes: false, started: '2026-11-23T10:00:00Z', done: '2026-11-23T10:05:00Z' }));
  assert.deepEqual(await returnHelperCards(w.site), ['t: 1 tasks a read-only helper had moved to In Progress went back to Todo']);
  assert.deepEqual([w.read().lane, w.read().phase], ['todo', 'discussing']);
  fs.writeFileSync(path.join(agents, 'A1.json'), JSON.stringify({ kind: 'claude', started: '2026-11-23T11:00:00Z' }));
  const b = world({ lane: 'progress', phase: 'reading' });
  fs.mkdirSync(path.join(b.site, 'data', 'agents'));
  fs.writeFileSync(path.join(b.site, 'data', 'agents', 'A1.json'), JSON.stringify({ kind: 'claude', started: '2026-11-23T11:00:00Z' }));
  assert.deepEqual(await returnHelperCards(b.site), [], 'a card with a builder stays');
});
