// A refused tap and a push name a task by its current number (its ticket once it has one), never its stored key
// (docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md); a CLI refusal keeps the key an agent passes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapPlan, ownerActions } from './domain.mjs';
import { bellStep } from './bell-step.mjs';

// A card stored as w/T-1 that has the ticket number #101.
const card = (more = {}) => ({ key: 'w/T-1', ref: '#101', kind: 'work', lane: 'todo', storedPhase: 'discussing', phase: 'discussing', version: 'todo/discussing', ...more });
const cards = new Map([['w/T-1', { ref: '#101' }], ['w/T-2', { ref: '#102' }]]);
const nothing = (plan) => plan[0].nothing;

test('a refused Done, Reopen, Cancel or staged-card request names the task by its current number', () => {
  assert.equal(nothing(tapPlan(card(), 'card-done', { key: 'w/T-1' })), '#101 is already in Done, so its item file stays as it is.');
  assert.equal(nothing(tapPlan(card(), 'card-hold', { key: 'w/T-1', hold: true })), '#101 is already in Done, so its item file stays as it is.');
  assert.equal(nothing(tapPlan(card(), 'card-reopen', { key: 'w/T-1' })), '#101 isn’t in Done, so there is nothing to reopen.');
  assert.equal(nothing(tapPlan(card(), 'card-cancel', { key: 'w/T-1' })), '#101 isn’t staged or ready, so there is no Start to cancel.');
  const staged = /** @type {any} */ (tapPlan(card({ storedPhase: 'staging' }), 'grill-more', { key: 'w/T-1' }));
  assert.match(staged.refuse.words, /^#101 is staged/);
});

test("a refused row tap names the other task it names by that task's current number", () => {
  const plan = (kind, body) => tapPlan(card(), kind, { key: 'w/T-1', ...body }, cards);
  assert.equal(nothing(plan('card-relate', { other: 'w/T-2', on: true })), '#101 is already related to #102, so nothing changed.');
  assert.equal(nothing(plan('card-block', { dep: 'w/T-2', on: false })), '#101 isn’t blocked by #102, so nothing changed.');
  assert.equal(nothing(plan('card-block', { dep: 'o/r#12', on: true })), '#101 is already blocked by o/r#12, so nothing changed.');
  assert.equal(nothing(plan('card-tag', { tag: 'x', on: true })), '#101 already carries the tag x, so nothing changed.');
});

test("a push body that names another task shows that task's current number", () => {
  const done = { key: 'w/T-1', file: 'w', ref: '#101', title: 'Fold it into T-2', lane: 'done', bell: true, waits: [], briefs: [], agents: [] };
  const other = { key: 'w/T-2', file: 'w', ref: '#102', title: 'Other', lane: 'progress' };
  const plain = bellStep([done, other], [], {}, { at: '2026-12-20T10:00:00.000Z', out: true });
  assert.deepEqual(plain.pushes.map((p) => [p.title, p.body]), [['#101 is done', 'Fold it into #102']]);
  const summed = bellStep([{ ...done, bellSummary: { at: '2026-12-20T10:01:00.000Z', text: 'T-2 comes next.' } }, other], [], { 'w/T-1': { busyAt: '2026-12-20T10:00:00.000Z', idle: null } }, { at: '2026-12-20T10:02:00.000Z' });
  assert.deepEqual(summed.pushes.map((p) => [p.title, p.body]), [['#101 is done', '#102 comes next.']]);
});

test("a needs-you action's body shows a task named in the task's title by its current number, an archived one's included", () => {
  const built = {
    needs: [], owner: [], reviews: { cards: [] }, offBoard: { 'w/T-9': '#109' },
    items: [
      { key: 'w/T-1', file: 'w', ref: '#101', title: 'Follow T-2 and T-9', lane: 'progress', it: 1, questions: { topic: 'item:w/T-1' }, action: { kind: 'implement', label: 'Start', url: '#x' } },
      { key: 'w/T-2', file: 'w', ref: '#102', title: 'Other', lane: 'progress' },
    ],
  };
  assert.equal(ownerActions(built)[0].body, 'Follow #102 and #109');
});
