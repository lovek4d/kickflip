import test from 'node:test';
import assert from 'node:assert/strict';
import { placeIn } from './cards.mjs';

test("a move to Done drops the briefs the card still owes and keeps the written ones", () => {
  const written = { kind: 'grill', at: 'a', brief: { heading: 'h', text: 't', at: 'b' } };
  const item = { lane: 'progress', briefs: [{ kind: 'prototype', at: 'c' }, written] };
  placeIn(item, 'done', undefined, undefined, 'land');
  assert.deepEqual(item.briefs, [written]);
  const owing = { lane: 'review', briefs: [{ kind: 'prototype', at: 'c' }] };
  placeIn(owing, 'done', undefined, undefined, 'land');
  assert.equal(owing.briefs, undefined);
});

test('a move to Done keeps the reopen it clears as last_reopened_at, the bound of the next close', () => {
  const item = { lane: 'review', reopened_at: '2026-12-01T10:10:00.000Z' };
  placeIn(item, 'done', '2026-12-01T10:20:00.000Z', undefined, 'land');
  assert.deepEqual([item.last_reopened_at, item.reopened_at, item.closed_at], ['2026-12-01T10:10:00.000Z', undefined, '2026-12-01T10:20:00.000Z']);
  placeIn(item, 'done', '2026-12-01T10:30:00.000Z', undefined, 'land');
  assert.equal(item.last_reopened_at, '2026-12-01T10:10:00.000Z', 'a repeat move to Done keeps it');
});
