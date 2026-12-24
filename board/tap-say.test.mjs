import test from 'node:test';
import assert from 'node:assert/strict';
import { tapPlan } from './domain.mjs';
import { tapPlanSaying } from './tap-say.mjs';

const card = /** @type {any} */ ({ key: 'w/A1', ref: '#1', kind: 'work', lane: 'progress', storedPhase: 'discussing', phase: 'discussing', version: 'progress/new' });

// docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md
test("a Block, Unblock, Done, Reopen or Cancel carrying the thread box's text or files says it first, and a bare tap plans as tapPlan does", () => {
  for (const [kind, body] of /** @type {[string, any][]} */ ([['card-hold', { hold: true }], ['card-hold', { hold: false }], ['card-block', { until: 'the API ships', on: true }], ['card-block', { until: '', on: false }], ['card-done', {}], ['card-reopen', {}], ['card-cancel', {}]])) {
    const bare = { key: 'w/A1', ...body };
    const plan = /** @type {any[]} */ (tapPlan(card, kind, bare));
    assert.deepEqual(tapPlanSaying(card, kind, { ...bare, text: 'one thing' }), [{ do: 'say' }, ...plan], `${kind} with text`);
    assert.deepEqual(tapPlanSaying(card, kind, { ...bare, text: '', files: ['a.png'] }), [{ do: 'say' }, ...plan], `${kind} with files`);
    assert.deepEqual(tapPlanSaying(card, kind, { ...bare, text: '  ', files: [] }), plan, `${kind} with an empty box`);
  }
});

test('a tap that takes no box text plans as tapPlan does, text or not, and a refusal stands', () => {
  const bump = { key: 'w/A1', text: 'hello' };
  assert.deepEqual(tapPlanSaying(card, 'card-bump', bump), tapPlan(card, 'card-bump', bump));
  const stale = { key: 'w/A1', text: 'hello', version: 'todo/ready' };
  assert.deepEqual(tapPlanSaying(card, 'card-done', stale), tapPlan(card, 'card-done', stale));
  assert.ok('refuse' in tapPlanSaying(card, 'card-done', stale));
});
