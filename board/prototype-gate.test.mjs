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

function world(phase = 'grilling') {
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
  const notes = (file) => fs.readFileSync(path.join(data, file), 'utf8');
  const thread = () => fs.readFileSync(path.join(data, 'threads', 't__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const resolved = (id) => JSON.parse(fs.readFileSync(path.join(data, 'owner.json'), 'utf8')).items.find((q) => q.id === id).resolved ?? null;
  // A question written straight into owner.json, as a prototype planner's would be once its prototype is recorded.
  const put = (q) => {
    const owner = JSON.parse(fs.readFileSync(path.join(data, 'owner.json'), 'utf8'));
    fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ ...owner, items: [...owner.items, q] }));
  };
  return { site, answer, read, item, card, notes, thread, resolved, put };
}

test('a prototype_gate question takes exactly yes and no, on a card', async () => {
  const { site } = world();
  await assert.rejects(addQuestions(site, { ...gate, options: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] }), /takes exactly the options yes, no, in that order; mark the pick with `recommended: true`, don't reorder them/);
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), JSON.stringify({ topics: [{ id: 'general', title: 'General' }], items: [] }));
  await assert.rejects(addQuestions(site, { ...gate, topic: 'general' }), /every question sits on a task/);
  await assert.rejects(addQuestions(site, { ...gate, prototype_gate: 'yes' }), /must be true or false/);
  await addQuestions(site, gate);
});

test('yes moves a grilling card to prototyping and asks for its prototype planner, resolving the question', async () => {
  const { site, answer, card, resolved } = world();
  await addQuestions(site, [other, gate]);
  assert.deepEqual(await settleAnswers(site, [answer('q-other', 'a'), answer('q-gate', 'yes')]), { prototype: ['t/A1'] });
  assert.equal(card(), 'prototyping');
  assert.match(resolved('q-gate'), /^Prototype round: yes/);
});

// docs/adr/2026-11-07-1213-a-grill-waits-for-every-answer-before-it-changes-phase.md
test('yes waits for every question: the card stays grilling while another is open and moves to prototyping on the Send that answers the last, in either order', async () => {
  const first = world();
  await addQuestions(first.site, [other, gate]);
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-gate', 'yes')]), { prototype: [] });
  assert.equal(first.card(), 'grilling', 'q-other is still open');
  assert.match(first.resolved('q-gate'), /^Prototype round: yes/);
  assert.equal(first.thread().at(-1).text, 'Prototype round asked: it moves to prototyping once every question is answered');
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-other', 'a')]), { prototype: ['t/A1'] });
  assert.equal(first.card(), 'prototyping');
  assert.equal(first.thread().at(-1).text, 'Prototype round asked: it moves to prototyping once every question is answered', 'moving to prototyping writes no line');

  const last = world();
  await addQuestions(last.site, [other, gate]);
  await settleAnswers(last.site, [last.answer('q-other', 'a')]);
  assert.equal(last.card(), 'grilling');
  assert.deepEqual(await settleAnswers(last.site, [last.answer('q-gate', 'yes')]), { prototype: ['t/A1'] });
  assert.equal(last.card(), 'prototyping');
});

test("a remaining question the orchestrator resolves counts as answered: the grilling card moves on as a Send would, and owes the orchestrator's prototype brief", async () => {
  const yes = world();
  await addQuestions(yes.site, [other, gate]);
  await settleAnswers(yes.site, [yes.answer('q-gate', 'yes', 'Show it as a badge, so Which? is settled')]);
  await resolveQuestion(yes.site, 'q-other', 'Settled by your note on q-gate');
  assert.equal(yes.card(), 'prototyping');
  // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: the board launches its planner from the brief.
  assert.deepEqual(yes.read().briefs.map((b) => [b.kind, b.brief]), [['prototype', undefined]]);

  const no = world();
  await addQuestions(no.site, [other, gate]);
  await settleAnswers(no.site, [no.answer('q-gate', 'no')]);
  await resolveQuestion(no.site, 'q-other', 'Settled by your note');
  assert.equal(no.card(), 'discussing');
  assert.equal(no.read().waits_on_owner, undefined);

  const prototyping = world('prototyping');
  await addQuestions(prototyping.site, other);
  await resolveQuestion(prototyping.site, 'q-other', 'Not needed');
  assert.equal(prototyping.card(), 'prototyping', 'a task not grilling keeps its phase');
});

// docs/adr/2026-11-18-0100-implement-is-only-the-cards-tap.md: no is not Implement; the card goes back to discussing owing the orchestrator's review.
test("no returns the card to discussing owing the review once its other questions are answered, in either order, unstaged", async () => {
  const first = world();
  await addQuestions(first.site, [other, gate]);
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-gate', 'no')]), { prototype: [] });
  assert.equal(first.card(), 'grilling', 'q-other is still open');
  assert.deepEqual(await settleAnswers(first.site, [first.answer('q-other', 'a')]), { prototype: [] });
  assert.equal(first.card(), 'discussing');
  assert.equal(first.read().waits_on_owner, undefined);
  assert.equal(first.read().staged_at, undefined);
  assert.deepEqual(first.read().gates, { prototype: 'no' });

  const last = world();
  await addQuestions(last.site, [other, gate]);
  await settleAnswers(last.site, [last.answer('q-other', 'a')]);
  assert.equal(last.card(), 'grilling');
  await settleAnswers(last.site, [last.answer('q-gate', 'no')]);
  assert.equal(last.card(), 'discussing');
  assert.equal(last.read().waits_on_owner, undefined);
  assert.deepEqual(last.read().gates, { prototype: 'no' });
  assert.ok(!last.thread().some((l) => l.command === 'staged'));
});

test('a gate asked alone, answered no, returns the card to discussing owing the review; yes leaves a card no longer grilling alone', async () => {
  const alone = world();
  await addQuestions(alone.site, gate);
  await settleAnswers(alone.site, [alone.answer('q-gate', 'no')]);
  assert.equal(alone.card(), 'discussing');
  assert.equal(alone.read().waits_on_owner, undefined);
  assert.deepEqual(alone.read().gates, { prototype: 'no' });

  const moved = world('prototyping');
  await addQuestions(moved.site, [other, gate]);
  assert.deepEqual(await settleAnswers(moved.site, [moved.answer('q-gate', 'yes')]), { prototype: [] });
  assert.equal(moved.card(), 'prototyping');
});

test('a Send that leaves an unstarted grilling card with nothing open sends it to discussing, a note-only answer included, as a prototyping card does a prototyping card to discussing; no take picked, a running planner or a started card leaves it', async () => {
  const noted = world();
  await addQuestions(noted.site, other);
  await settleAnswers(noted.site, [noted.answer('q-other', null, 'Neither, follow the nightly time')]);
  assert.equal(noted.card(), 'discussing', 'a note-only answer leaves the card discussing, never staged');
  assert.equal(noted.read().waits_on_owner, undefined);

  // docs/adr/2026-11-12-0500-a-new-task-is-a-conversation.md: a prototype round's answer goes back to the conversation.
  const talked = world('prototyping');
  await addQuestions(talked.site, other);
  assert.deepEqual(await settleAnswers(talked.site, [talked.answer('q-other', 'a')]), { prototype: [] });
  assert.equal(talked.card(), 'discussing');
  assert.equal(talked.thread().at(-1).text, 'Marked as discussing');
  const discussing = world('discussing');
  await addQuestions(discussing.site, other);
  await settleAnswers(discussing.site, [discussing.answer('q-other', 'a')]);
  assert.equal(discussing.card(), 'discussing', "a discussion's own question keeps it discussing");

  const take = { id: 'q-take', topic: 'item:t/A1', question: 'Which take?', url: 'prototype-look.html?q=q-take', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }] };
  const none = world('prototyping');
  none.put(take);
  assert.deepEqual(await settleAnswers(none.site, [none.answer('q-take', null, 'Neither')]), { prototype: [] });
  assert.equal(none.card(), 'prototyping', 'no take picked, so it prototypes again');
  // The next round names q-take in round_of, so its pick settles q-take's chain.
  none.put({ ...take, id: 'q-take-2', url: 'prototype-look.html?q=q-take-2', round_of: 'q-take', round: 2 });
  await settleAnswers(none.site, [none.answer('q-take-2', 'B')]);
  assert.equal(none.card(), 'discussing', 'a picked take goes back to the conversation');

  const running = world();
  await addQuestions(running.site, other);
  fs.mkdirSync(path.join(running.site, 'data', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(running.site, 'data', 'agents', 'A1.json'), JSON.stringify({ kind: 'prototype', started: new Date().toISOString() }));
  await settleAnswers(running.site, [running.answer('q-other', 'a')]);
  assert.equal(running.card(), 'grilling', 'a planner still runs on it');

  const started = world();
  await addQuestions(started.site, other);
  started.item({ lane: 'progress' });
  await settleAnswers(started.site, [started.answer('q-other', 'a')]);
  assert.equal(started.card(), 'grilling');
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
  const w = world('grilling');
  await followUp(w.site, 't/A1', 'moving the card on', async () => { throw new Error('boom'); });
  assert.match(w.thread().at(-1).text, /^Answers recorded, but moving the card on failed: boom/);
});

test('answers on two cards each move their card on', async () => {
  const w = world('grilling');
  const wave = JSON.parse(fs.readFileSync(path.join(w.site, 'data', 'items.json'), 'utf8'));
  fs.writeFileSync(path.join(w.site, 'data', 'items.json'), JSON.stringify({ items: [wave.items[0], { id: 'A2', title: 'Second', phase: 'grilling', size: 'small', plan: 'notes.md' }] }));
  await addQuestions(w.site, other);
  await addQuestions(w.site, { ...other, id: 'q-second', topic: 'item:t/A2' });
  const result = await settleAnswers(w.site, [w.answer('q-other', 'a'), w.answer('q-second', 'a')]);
  assert.equal(result.prototype.length, 0);
  const phases = JSON.parse(fs.readFileSync(path.join(w.site, 'data', 'items.json'), 'utf8')).items.map((i) => i.phase);
  assert.deepEqual(phases, ['discussing', 'discussing']);
});

// docs/adr/2026-12-05-0100-a-prototype-pick-is-the-design-and-the-final-visual-goes.md
test("a take pick on a prototyped card leaves it discussing and owes no brief: the picked take is the design the build follows", async () => {
  const take = { id: 'q-take', topic: 'item:t/A1', question: 'Which take?', url: 'prototype-look.html?q=q-take', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }] };
  const picked = world('prototyping');
  picked.put(take);
  await settleAnswers(picked.site, [picked.answer('q-take', 'B', 'Round the corners')]);
  assert.equal(picked.card(), 'discussing');
  assert.equal(picked.read().briefs, undefined);

  // The pick names the picked take's file in the notes, for the builder: a take file, or a served round's page.
  const recorded = (w, record) => fs.writeFileSync(path.join(w.site, 'data', 'prototypes.json'), JSON.stringify({ prototypes: [{ id: 'look', topic: 'look', title: 'Look', takes: [{ key: 'A', label: 'Badge' }, { key: 'B', label: 'Dot' }], ...record }] }));
  const filed = world('prototyping');
  recorded(filed, {});
  filed.put(take);
  await settleAnswers(filed.site, [filed.answer('q-take', 'B', 'Round the corners')]);
  assert.match(filed.notes('notes.md'), /Picked take/);
  assert.ok(filed.notes('notes.md').includes(`take B, "Dot", of prototype look: ${path.join(filed.site, 'public', 'prototypes', 'look', 'B.js')}`), filed.notes('notes.md'));
  const served = world('prototyping');
  recorded(served, { served: 'board/public/look.html' });
  served.put(take);
  await settleAnswers(served.site, [served.answer('q-take', 'A')]);
  assert.ok(served.notes('notes.md').includes('take A, "Badge", of prototype look: board/public/look.html?variant=A in the base prototype worktree'), served.notes('notes.md'));

  const none = world('prototyping');
  none.put(take);
  await settleAnswers(none.site, [none.answer('q-take', null, 'Neither')]);
  assert.equal(none.read().briefs, undefined);
});

test('a take pick on a card Implement already staged or readied keeps it there', async () => {
  const take = { id: 'q-take', topic: 'item:t/A1', question: 'Which take?', url: 'prototype-look.html?q=q-take', options: [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot' }] };
  for (const phase of ['staging', 'ready']) {
    const held = world(phase);
    held.put(take);
    await settleAnswers(held.site, [held.answer('q-take', 'B', 'Round the corners')]);
    assert.equal(held.card(), phase);
    assert.equal(held.read().briefs, undefined);
  }
});
