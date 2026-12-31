import assert from 'node:assert/strict';
import test from 'node:test';
import { byRank, inTurns, turnAfter } from './turns.mjs';

const w = (site, key, first = null) => ({ site, key, first });
const keys = (list) => list.map((x) => x.key);

// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
test('waiters go round the boards one each, from the board after the last served, each board in its own order', () => {
  const waiters = [w('/a', 'a1'), w('/a', 'a2'), w('/a', 'a3'), w('/b', 'b1'), w('/c', 'c1'), w('/c', 'c2')];
  assert.deepEqual(keys(inTurns(waiters)), ['a1', 'b1', 'c1', 'a2', 'c2', 'a3'], 'a board with nothing left gives its turn up');
  assert.deepEqual(keys(inTurns(waiters, '/a')), ['b1', 'c1', 'a1', 'c2', 'a2', 'a3']);
  assert.deepEqual(keys(inTurns(waiters, '/bb')), ['c1', 'a1', 'b1', 'c2', 'a2', 'a3'], 'a last board gone hands the turn to the next by name');
});

// [Force run is a group of its own, one step above a bump](../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
test('byRank puts the highest rank first and keeps the order given within each', () => {
  const list = [{ key: 'a', rank: 0 }, { key: 'b', rank: 1 }, { key: 'c', rank: 2 }, { key: 'd', rank: 0 }, { key: 'e', rank: 1 }, { key: 'f', rank: 2 }];
  assert.deepEqual(keys(byRank(list, (e) => e.rank)), ['c', 'f', 'b', 'e', 'a', 'd']);
});

test('forced waiters go ahead of bumped ones whichever board each is on, and move no turn either', () => {
  const waiters = [w('/a', 'a1'), w('/a', 'a2', 1), w('/b', 'b1', 1), w('/b', 'b2', 2), w('/a', 'a3', 2)];
  const order = inTurns(waiters, '/b');
  assert.deepEqual(keys(order), ['b2', 'a3', 'a2', 'b1', 'a1']);
  assert.equal(turnAfter(order.slice(0, 4), '/b'), '/b');
});

test("what an older kickflip wrote as first, true or the bump's time, reads as bumped", () => {
  const waiters = [w('/a', 'plain', false), w('/a', 'yes', true), w('/b', 'time', '2026-11-16T11:00:00.000Z'), w('/b', 'forced', 2)];
  assert.deepEqual(keys(inTurns(waiters)), ['forced', 'yes', 'time', 'plain']);
});

test('bumped waiters go first, in the order given whichever board, and move no turn', () => {
  const waiters = [w('/a', 'a1'), w('/b', 'b1'), w('/b', 'b2', true), w('/c', 'c1', true)];
  const order = inTurns(waiters, '/c');
  assert.deepEqual(keys(order), ['b2', 'c1', 'a1', 'b1']);
  assert.equal(turnAfter(order.slice(0, 2), '/c'), '/c', 'only bumps taken: the turn stays');
  assert.equal(turnAfter(order.slice(0, 3), '/c'), '/a');
});

test('waiters with no board share one turn, in their own order', () => {
  assert.deepEqual(keys(inTurns([w(null, 'x1'), w(null, 'x2'), w('/a', 'a1')], '')), ['a1', 'x1', 'x2']);
  assert.equal(turnAfter([w(null, 'x1')], '/a'), '');
});
