// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropLand, LAND_STATES, landAsWritten, moveLand, readLand, WAITING } from './land-state.mjs';

// The fields each state is written with.
const FIELDS = { landing: { run: { pid: 7 } }, fixing: { from: 'land', reason: 'tests failed' }, failed: { reason: 'tests failed' }, unpushed: { base: 'main', error: 'rejected' }, landed: { sha: 'abc1234' } };
const held = (state) => ({ id: 'A1', land: { state, since: '2026-12-18T10:00:00.000Z', ...FIELDS[state] } });
const states = Object.keys(LAND_STATES);

test('every land state names who moves it, its words on the card, its Next and commands, and where it may go', () => {
  assert.deepEqual(states, ['verified', 'landing', 'fixing', 'failed', 'unpushed', 'landed']);
  for (const [state, row] of Object.entries(LAND_STATES)) {
    assert.deepEqual(Object.keys(row).sort(), ['card', 'commands', 'mover', 'next', 'to'], state);
    assert.ok(row.mover, `${state} names its mover`);
    for (const words of [row.card, row.next]) assert.match(words(held(state).land), /^(?!.*undefined).+/, `${state} has its words`);
    assert.ok(row.commands.length || row.mover === 'nobody', `${state} names its commands`);
    assert.ok(row.to.length && row.to.every((to) => states.includes(to)), `${state} moves to states of the table`);
  }
  assert.ok(WAITING.every((state) => LAND_STATES[state].to.includes('landing')), 'a land that waits can start');
});

test('a land moves only where its state allows, keeps only its new fields, and any other move throws', () => {
  for (const from of states) {
    for (const to of states) {
      const item = held(from);
      if (LAND_STATES[from].to.includes(to)) {
        moveLand(item, to, FIELDS[to]);
        assert.deepEqual({ ...item.land, since: null }, { state: to, since: null, ...FIELDS[to] });
        assert.ok(Date.parse(item.land.since) > Date.parse('2026-12-18T10:00:00.000Z'));
      } else {
        assert.throws(() => moveLand(item, to, FIELDS[to]), new Error(`the land of A1 can't move from ${from} to ${to}`));
        assert.deepEqual(item, held(from));
      }
    }
  }
  assert.throws(() => moveLand({ id: 'A1' }, 'unpushed'), /can't move from none to unpushed/);
  assert.throws(() => moveLand({ id: 'A1' }, 'parked'), /can't move from none to parked/);
});

test('a card with no land reads as none, and a state the table lacks as failed with that reason', () => {
  assert.equal(readLand({}), null);
  const unknown = { id: 'A1', land: { state: 'parked', since: '2026-12-18T10:00:00.000Z' } };
  assert.deepEqual(readLand(unknown), { state: 'failed', since: '2026-12-18T10:00:00.000Z', reason: 'its land state "parked" isn\'t one this kickflip knows' });
  assert.equal(readLand({ land: { state: 'toString', since: '' } }).state, 'failed');
  moveLand(unknown, 'landing', FIELDS.landing);
  assert.equal(unknown.land.state, 'landing', 'it lands as a failed one does');
  dropLand(unknown);
  assert.deepEqual(unknown, { id: 'A1' });
});

test("a card's own write leaves its land landed, waiting for the owner's Merge, or gone", () => {
  const after = (state, flags) => {
    const item = state ? held(state) : { id: 'A1' };
    landAsWritten(item, flags);
    return item.land && { ...item.land, since: undefined };
  };
  assert.deepEqual(after('landing', { done: true, landed: 'f00' }), { state: 'landed', since: undefined, sha: 'f00' });
  assert.deepEqual(after('landing', { nothingLanded: true }), { state: 'landed', since: undefined });
  assert.deepEqual(after('landing', { mergeReady: 'f00' }), { state: 'verified', since: undefined });
  assert.equal(after('landing', { pr: 7 }), undefined);
  assert.equal(after('landing', { pushed: 'f00' }), undefined);
  assert.equal(after('failed', { done: true }), undefined, 'a card closed another way has no land');
  assert.equal(after('landed', { done: true }).state, 'landed', "the owner's Done keeps what landed");
  assert.equal(after('verified', { next: 'Later' }).state, 'verified', 'any other write leaves it');
  assert.equal(after(null, { next: 'Later' }), undefined);
});
