import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addQuestions, followUp, readThread, resolveQuestion, settleAnswers } from './store.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-11-06-0130-every-grill-ends-with-a-prototype-question-the-board-acts-on.md
const yesNo = [{ id: 'yes', label: 'Yes', recommended: true }, { id: 'no', label: 'No' }];
const other = { id: 'q-other', topic: 'item:t/A1', question: 'Which?', options: [{ id: 'a', label: 'A' }] };
const gate = { id: 'q-gate', topic: 'item:t/A1', question: 'Prototype round first?', options: yesNo, prototype_gate: true };

function world(phase = 'discussing') {
  const site = tempDir('gate-');
  const data = path.join(site, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'notes.md'), 'q-other: A\n');
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'Card', phase, size: 'small', plan: 'notes.md' }] }));
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [] }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  const answer = (id, choice, note = '') => {
    const a = { id, choice, note };
    fs.appendFileSync(path.join(data, 'events.jsonl'), JSON.stringify({ id: `e-${id}`, ts: new Date().toISOString(), kind: 'owner-answer', data: a }) + '\n');
    return a;
  };
  const read = () => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items[0];
  const item = (fields) => fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ ...read(), ...fields }] }));
  const card = () => read().phase;
  const owes = () => (read().briefs ?? []).map((b) => b.kind);
  const notes = (file) => fs.readFileSync(path.join(data, file), 'utf8');
  const thread = () => fs.readFileSync(path.join(data, 'threads', 't__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const resolved = (id) => JSON.parse(fs.readFileSync(path.join(data, 'owner.json'), 'utf8')).items.find((q) => q.id === id).resolved ?? null;
  // A question written straight into owner.json, as a prototype planner's would be once its prototype is recorded.
  const put = (q) => {
    const owner = JSON.parse(fs.readFileSync(path.join(data, 'owner.json'), 'utf8'));
    fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ ...owner, items: [...owner.items, q] }));
  };
  return { site, answer, read, item, card, owes, notes, thread, resolved, put };
}

test('a prototype_gate question takes exactly yes and no, on a card', async () => {
  const { site } = world();
  await assert.rejects(addQuestions(site, { ...gate, options: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] }), /takes exactly the options yes, no, in that order; mark the pick with `recommended: true`, don't reorder them/);
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), JSON.stringify({ topics: [{ id: 'general', title: 'General' }], items: [] }));
  await assert.rejects(addQuestions(site, { ...gate, topic: 'general' }), /every question sits on a task/);
  await assert.rejects(addQuestions(site, { ...gate, prototype_gate: 'yes' }), /must be true or false/);
  await addQuestions(site, gate);
});

test("yes owes the card its prototype's brief and asks for its planner, resolving the question", async () => {
  const { site, answer, card, owes, resolved } = world();
  await addQuestions(site, [other, gate]);
  assert.deepEqual(await settleAnswers(site, [answer('q-other', 'a'), answer('q-gate', 'yes')]), { prototype: ['t/A1'] });
  assert.deepEqual([card(), owes()], ['discussing', ['prototype']]);
  assert.match(resolved('q-gate'), /^Prototype round: yes/);
});

// docs/adr/2026-11-07-1213-a-grill-waits-for-every-answer-before-it-changes-phase.md
test("yes waits for every question: the prototype's brief is owed on the Send that answers the last, in either order", async () => {
  const first = world();
  await addQuestions(first.site, [other, gate]);
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-gate', 'yes')]), { prototype: [] });
  assert.deepEqual(first.owes(), [], 'q-other is still open');
  assert.match(first.resolved('q-gate'), /^Prototype round: yes/);
  assert.equal(first.thread().at(-1).text, 'Prototype round asked: it starts once every question is answered');
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-other', 'a')]), { prototype: ['t/A1'] });
  assert.deepEqual(first.owes(), ['prototype']);
  assert.equal(first.thread().at(-1).text, 'Prototype round asked: it starts once every question is answered', 'the round that starts writes no line');

  const last = world();
  await addQuestions(last.site, [other, gate]);
  await settleAnswers(last.site, [last.answer('q-other', 'a')]);
  assert.deepEqual(last.owes(), []);
  assert.deepEqual(await settleAnswers(last.site, [last.answer('q-gate', 'yes')]), { prototype: ['t/A1'] });
  assert.deepEqual(last.owes(), ['prototype']);
});

test("a remaining question the orchestrator resolves counts as answered: the card owes the orchestrator's prototype brief as after a Send", async () => {
  const yes = world();
  await addQuestions(yes.site, [other, gate]);
  await settleAnswers(yes.site, [yes.answer('q-gate', 'yes', 'Show it as a badge, so Which? is settled')]);
  await resolveQuestion(yes.site, 'q-other', 'Settled by your note on q-gate');
  // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: the board launches its planner from the brief.
  assert.deepEqual(yes.read().briefs.map((b) => [b.kind, b.brief]), [['prototype', undefined]]);

  const no = world();
  await addQuestions(no.site, [other, gate]);
  await settleAnswers(no.site, [no.answer('q-gate', 'no')]);
  await resolveQuestion(no.site, 'q-other', 'Settled by your note');
  assert.deepEqual([no.card(), no.owes()], ['discussing', []]);
  assert.equal(no.read().waits_on_owner, undefined);
});

// docs/adr/2026-11-18-0100-implement-is-only-the-cards-tap.md: no is not Start; the card goes back to discussing owing the orchestrator's review.
test("no leaves the card discussing, owing the review once its other questions are answered, in either order, unstaged", async () => {
  const first = world();
  await addQuestions(first.site, [other, gate]);
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-gate', 'no')]), { prototype: [] });
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-other', 'a')]), { prototype: [] });
  assert.equal(first.card(), 'discussing');
  assert.equal(first.read().waits_on_owner, undefined);
  assert.equal(first.read().staged_at, undefined);
  assert.deepEqual(first.read().gates, { prototype: 'no' });

  const last = world();
  await addQuestions(last.site, [other, gate]);
  await settleAnswers(last.site, [last.answer('q-other', 'a')]);
  await settleAnswers(last.site, [last.answer('q-gate', 'no')]);
  assert.equal(last.card(), 'discussing');
  assert.equal(last.read().waits_on_owner, undefined);
  assert.deepEqual(last.read().gates, { prototype: 'no' });
  assert.ok(!last.thread().some((l) => l.command === 'staged'));
});

test('a gate asked alone, answered no, leaves the card discussing, owing the review; yes leaves a staged card alone', async () => {
  const alone = world();
  await addQuestions(alone.site, gate);
  await settleAnswers(alone.site, [alone.answer('q-gate', 'no')]);
  assert.equal(alone.card(), 'discussing');
  assert.equal(alone.read().waits_on_owner, undefined);
  assert.deepEqual(alone.read().gates, { prototype: 'no' });

  const moved = world();
  await addQuestions(moved.site, gate);
  moved.item({ phase: 'staging' });
  assert.deepEqual(await settleAnswers(moved.site, [moved.answer('q-gate', 'yes')]), { prototype: [] });
  assert.deepEqual([moved.card(), moved.owes()], ['staging', []]);
});

test("a Send that answers a planner's last question ends the ask for the owner's tap made before it, a note-only answer included, with an option picked or not; another's question and a started card keep it", async () => {
  const waits_on_owner = { on: 'implement', at: '2026-12-01T00:00:00.000Z' };
  const planners = { ...other, asked_by: { role: 'planner', run: { key: 't/A1', agent: 'main', label: 'Grill planner' } } };
  const round = { ...planners, id: 'q-look', url: 'prototype-look.html?q=q-look', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }] };
  for (const [q, choice, note] of /** @type {[any, string | null, string][]} */ ([[planners, 'a', ''], [planners, null, 'Neither, follow the nightly time'], [round, 'B', ''], [round, null, 'Neither']])) {
    const w = world();
    w.item({ waits_on_owner });
    w.put(q);
    assert.deepEqual(await settleAnswers(w.site, [w.answer(q.id, choice, note)]), { prototype: [] });
    assert.deepEqual([w.card(), w.owes(), w.read().waits_on_owner], ['discussing', [], undefined], `${q.id} ${choice}`);
  }

  for (const [q, fields] of /** @type {[any, {lane?: string}][]} */ ([[other, {}], [planners, { lane: 'progress' }]])) {
    const w = world();
    w.item({ waits_on_owner, ...fields });
    w.put(q);
    await settleAnswers(w.site, [w.answer(q.id, 'a')]);
    assert.deepEqual([w.card(), w.read().waits_on_owner], ['discussing', waits_on_owner], fields.lane ?? "the orchestrator's own question");
  }
});

// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
test('an answer on a card stays out of its notes, which item thread still shows with the owner\'s note', async () => {
  const { site, answer, notes, read } = world();
  await addQuestions(site, [other, gate]);
  await settleAnswers(site, [answer('q-other', 'a', 'Bigger, "please"'), answer('q-gate', 'no')]);
  assert.equal(notes('notes.md'), 'q-other: A\n');
  assert.match((await readThread(site, 't/A1')).join('\n'), /Bigger, "please"/);

  const bare = world();
  bare.item({ plan: undefined });
  await addQuestions(bare.site, other);
  await settleAnswers(bare.site, [bare.answer('q-other', null, 'Only a note')]);
  assert.equal(bare.read().plan, undefined);
  assert.equal(read().plan, 'notes.md');
});

test("a follow-up that fails, whatever the error, posts its reason to its card as a fault line", async () => {
  const w = world();
  await followUp(w.site, 't/A1', 'moving the card on', async () => { throw new Error('boom'); });
  assert.match(w.thread().at(-1).text, /^Answers recorded, but moving the card on failed: boom/);
});

test("answers on two cards each owe their card's prototype", async () => {
  const w = world();
  w.item({ gates: { prototype: 'yes' } });
  const wave = JSON.parse(fs.readFileSync(path.join(w.site, 'data', 'items.json'), 'utf8'));
  fs.writeFileSync(path.join(w.site, 'data', 'items.json'), JSON.stringify({ items: [wave.items[0], { id: 'A2', title: 'Second', phase: 'discussing', gates: { prototype: 'yes' }, size: 'small', plan: 'notes.md' }] }));
  await addQuestions(w.site, other);
  await addQuestions(w.site, { ...other, id: 'q-second', topic: 'item:t/A2' });
  const result = await settleAnswers(w.site, [w.answer('q-other', 'a'), w.answer('q-second', 'a')]);
  assert.deepEqual(result.prototype, ['t/A1', 't/A2']);
  const owed = JSON.parse(fs.readFileSync(path.join(w.site, 'data', 'items.json'), 'utf8')).items.map((i) => [i.phase, i.briefs.map((b) => b.kind)]);
  assert.deepEqual(owed, [['discussing', ['prototype']], ['discussing', ['prototype']]]);
});

// docs/adr/2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md
test("an answer to a prototype, a pick or only a note, leaves its card discussing, owes no brief and writes no design into the notes", async () => {
  const round = { id: 'q-look', topic: 'item:t/A1', question: 'Which way do you lean?', url: 'prototype-look.html?q=q-look', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }] };
  for (const [choice, note] of [['B', 'Round the corners'], [null, "A's badge in B's place"]]) {
    const w = world();
    fs.writeFileSync(path.join(w.site, 'data', 'prototypes.json'), JSON.stringify({ prototypes: [{ id: 'look', topic: 'look', title: 'Look', options: [{ key: 'A', label: 'Badge' }, { key: 'B', label: 'Dot' }] }] }));
    w.put(round);
    const before = w.notes('notes.md');
    await settleAnswers(w.site, [w.answer('q-look', choice, note)]);
    assert.equal(w.card(), 'discussing');
    assert.equal(w.read().briefs, undefined);
    assert.equal(w.notes('notes.md'), before);
  }
});

test('a pick on a card Start already staged or readied keeps it there', async () => {
  const round = { id: 'q-look', topic: 'item:t/A1', question: 'Which option?', url: 'prototype-look.html?q=q-look', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }] };
  for (const phase of ['staging', 'ready']) {
    const held = world(phase);
    held.put(round);
    await settleAnswers(held.site, [held.answer('q-look', 'B', 'Round the corners')]);
    assert.equal(held.card(), phase);
    assert.equal(held.read().briefs, undefined);
  }
});
