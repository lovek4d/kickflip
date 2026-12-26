// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropLand, endTimes, endTry, endWait, LAND_ENDS, LAND_STATES, landAsWritten, moveLand, readLand, startTry, startWait, WAITING } from './land-state.mjs';

// The fields each state is written with.
const FIELDS = { checking: { check: { at: '2026-12-18T09:00:00.000Z', commit: 'abc1234' } }, landing: { run: { pid: 7 } }, fixing: { from: 'land', reason: 'tests failed' }, failed: { reason: 'tests failed' }, unpushed: { base: 'main', error: 'rejected' }, landed: { sha: 'abc1234' } };
const held = (state) => ({ id: 'A1', land: { state, since: '2026-12-18T10:00:00.000Z', ...FIELDS[state] } });
const states = Object.keys(LAND_STATES);

test('every land state names who moves it, its words on the card, its Next and commands, and where it may go', () => {
  assert.deepEqual(states, ['checking', 'verified', 'landing', 'fixing', 'failed', 'unpushed', 'landed']);
  for (const [state, row] of Object.entries(LAND_STATES)) {
    assert.deepEqual(Object.keys(row).sort(), ['card', 'commands', 'mover', 'next', 'to', 'tone'], state);
    assert.ok(row.mover, `${state} names its mover`);
    assert.equal(row.tone, ['failed', 'unpushed'].includes(state) ? 'danger' : 'live', state);
    for (const words of [row.card, row.next]) assert.match(words(held(state).land, { key: 'w/A1', stall: 'stall it' }), /^(?!.*undefined).+/, `${state} has its words`);
    assert.ok(row.commands.length || row.mover === 'nobody', `${state} names its commands`);
    assert.ok(row.to.length && row.to.every((to) => states.includes(to)), `${state} moves to states of the table`);
  }
  assert.ok(WAITING.every((state) => LAND_STATES[state].to.includes('landing')), 'a land that waits can start');
});

test("a build's failed check, and its builder's fix, read as the check's and not a land's", () => {
  const ways = { key: 'w/A1', stall: 'stall it' };
  const { check } = FIELDS.checking;
  const words = (state) => { const land = { ...held(state).land, check }; return [LAND_STATES[state].card(land), LAND_STATES[state].next(land, ways)]; };
  const [failed, next] = words('failed');
  assert.equal(failed, 'Quick check failed: tests failed');
  assert.match(next, /^Its check failed: tests failed\. .*board\.mjs lander w\/A1 to check it again/);
  const [fixing, fix] = words('fixing');
  assert.equal(fixing, 'Builder fixing what its quick check found');
  assert.match(fix, /^Its builder fixes what its check hit: tests failed\. .*board\.mjs lander w\/A1 checks the build as it is$/);
});

test('a land moves only where its state allows, keeps only its new fields, and any other move throws', () => {
  for (const from of states) {
    for (const to of states) {
      const item = held(from);
      if (LAND_STATES[from].to.includes(to)) {
        moveLand(item, to, FIELDS[to]);
        const { times, ...land } = item.land;
        assert.deepEqual({ ...land, since: null }, { state: to, since: null, ...FIELDS[to] });
        assert.deepEqual(times, to === 'landing' ? [{ asked: land.since }] : undefined);
        assert.ok(Date.parse(item.land.since) > Date.parse('2026-12-18T10:00:00.000Z'));
      } else {
        assert.throws(() => moveLand(item, to, FIELDS[to]), new Error(`the land of A1 can't move from ${from} to ${to}`));
        assert.deepEqual(item, held(from));
      }
    }
  }
  assert.throws(() => moveLand({ id: 'A1' }, 'fixing'), /can't move from none to fixing/);
  assert.throws(() => moveLand({ id: 'A1' }, 'parked'), /can't move from none to parked/);
});

// [A land keeps each of its test tries](../docs/adr/2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md)
test('a land keeps each test run as a try with why it ran, and its card says so from the second on, while it runs', () => {
  const item = held('landing');
  const words = () => LAND_STATES.landing.card(item.land);
  const newest = () => {
    const { at, ended, ...rest } = item.land.tries.at(-1);
    assert.ok(Date.parse(at));
    assert.equal(ended >= at, Boolean(rest.result), 'a try with a result has its end');
    return rest;
  };
  assert.equal(words(), 'Verifying · full tests');
  startTry(item, null);
  assert.deepEqual([newest(), words()], [{ why: 'first' }, 'Verifying · full tests']);
  endTry(item, 'passed');
  startTry(item, 'main');
  assert.deepEqual([newest(), words()], [{ why: 'base-moved', base: 'main' }, 'Verifying · full tests (try 2), main moved']);
  endTry(item, 'failed');
  assert.deepEqual([newest(), words()], [{ why: 'base-moved', base: 'main', result: 'failed' }, 'Verifying · full tests']);
  startTry(item, 'main');
  assert.deepEqual([newest(), words()], [{ why: 'tests-failed' }, 'Verifying · full tests (try 3), after failing tests'], 'the failure is why, whatever the base did since');
  startTry(item, null);
  assert.deepEqual([newest(), words()], [{ why: 'stopped' }, 'Verifying · full tests (try 4), after a stopped run'], 'a try with no result never ended');
  endTry(item, 'passed');
  startTry(item, null);
  assert.deepEqual([newest(), words()], [{ why: 'build-changed' }, 'Verifying · full tests (try 5), the build changed']);
  assert.deepEqual([item.land.state, item.land.since], ['landing', held('landing').land.since], 'a try moves no land');
});

test('the tries outlast every move of their land, and a landed or dropped land leaves none to the next', () => {
  const item = held('landing');
  startTry(item, null);
  endTry(item, 'failed');
  const { tries } = item.land;
  for (const to of ['fixing', 'verified', 'landing', 'unpushed', 'failed', 'landing', 'landed', 'landed']) {
    moveLand(item, to, FIELDS[to]);
    assert.deepEqual(item.land.tries, tries, to);
  }
  moveLand(item, 'landing', FIELDS.landing);
  assert.equal(item.land.tries, undefined, 'a landed card lands anew');
  startTry(item, null);
  assert.equal(item.land.tries[0].why, 'first');
  dropLand(item);
  moveLand(item, 'landing', FIELDS.landing);
  assert.equal(item.land.tries, undefined);
});

// [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md)
test('each landing starts new times, a move ends the ones that run as stopped, and an end once said stays', () => {
  const item = { id: 'A1' };
  const ends = () => item.land.times.map((t) => t.end);
  moveLand(item, 'landing', FIELDS.landing);
  startWait(item);
  assert.equal(item.land.times[0].waits[0].to, undefined);
  endWait(item);
  assert.ok(item.land.times[0].waits[0].to >= item.land.times[0].waits[0].from);
  assert.deepEqual(ends(), [undefined]);
  endTimes(item, 'tests-failed');
  const { ended } = item.land.times[0];
  assert.ok(ended >= item.land.times[0].asked);
  moveLand(item, 'fixing', FIELDS.fixing);
  assert.deepEqual([ends(), item.land.times[0].ended], [['tests-failed'], ended]);
  moveLand(item, 'landing', FIELDS.landing);
  moveLand(item, 'landing', FIELDS.landing);
  assert.deepEqual(ends(), ['tests-failed', 'stopped', undefined], 'a land whose process died is stopped by the next');
  endTimes(item, 'landed');
  assert.ok(ends().every((end) => LAND_ENDS[end]));
});

test('the times and tries of a landed or dropped land stay on the card for good, apart from the next land', () => {
  const item = { id: 'A1' };
  dropLand(item);
  assert.equal(item.past_lands, undefined, 'a card with no land has none to keep');
  moveLand(item, 'landing', FIELDS.landing);
  startTry(item, null);
  endTry(item, 'passed');
  endTimes(item, 'landed');
  moveLand(item, 'landed', FIELDS.landed);
  const { times, tries } = item.land;
  moveLand(item, 'landing', FIELDS.landing);
  assert.deepEqual([item.past_lands, item.land.times.length, item.land.tries], [[{ times, tries }], 1, undefined]);
  dropLand(item);
  assert.deepEqual([item.land, item.past_lands.length, item.past_lands[1].times[0].end], [undefined, 2, 'stopped']);
});

test('a card with no land reads as none, and a state the table lacks as failed with that reason', () => {
  assert.equal(readLand({}), null);
  const unknown = { id: 'A1', land: { state: 'parked', since: '2026-12-18T10:00:00.000Z' } };
  assert.deepEqual(readLand(unknown), { state: 'failed', since: '2026-12-18T10:00:00.000Z', reason: 'its land state "parked" isn\'t one this kickflip knows' });
  assert.equal(readLand({ land: { state: 'toString', since: '' } }).state, 'failed');
  moveLand(unknown, 'landing', FIELDS.landing);
  assert.equal(unknown.land.state, 'landing', 'it lands as a failed one does');
  dropLand(unknown);
  assert.equal(unknown.land, undefined);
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
