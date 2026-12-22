// [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md):
// how a land's time splits, and the figures command's lands and hand-backs lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLand } from './land-times.mjs';
import { board, site, write } from './board-fixture.mjs';

// Local times, so a land's day is the day written here.
const at = (minute, day = '2026-12-08') => new Date(`${day}T10:${String(minute).padStart(2, '0')}:00`).toISOString();
const MINUTE = 60_000;
const minutes = ({ why, ...split }) => [...Object.values(split).map((ms) => ms / MINUTE), why];

test("a land's time is waiting to test, testing and landing, over each of its test runs, and they add up to it", () => {
  const times = { asked: at(0), waits: [{ from: at(1), to: at(11) }, { from: at(20), to: at(22) }], ended: at(40), end: 'landed' };
  const tries = [{ at: at(12), ended: at(19), why: 'first', result: 'passed' }, { at: at(23), ended: at(38), why: 'base-moved', base: 'main', result: 'passed' }];
  assert.deepEqual(minutes(splitLand(times, tries)), [40, 12, 22, 6, ['first', 'base-moved']]);
  assert.deepEqual(minutes(splitLand({ asked: at(0), ended: at(1) }, [])), [1, 0, 0, 1, []], 'a land with nothing to test');
});

test("a land stopped while it waited or tested counts that until its end, and another land's tries are not its own", () => {
  assert.deepEqual(minutes(splitLand({ asked: at(0), waits: [{ from: at(0) }], ended: at(9) }, [])), [9, 9, 0, 0, []]);
  const tries = [{ at: at(2), ended: at(5), why: 'first', result: 'failed' }, { at: at(12), why: 'tests-failed' }];
  assert.deepEqual(minutes(splitLand({ asked: at(10), waits: [{ from: at(10), to: at(12) }], ended: at(20) }, tries)), [10, 2, 8, 0, ['tests-failed']]);
});

function landed() {
  write(site('audit', 'data', 'items.json'), { items: [
    { id: 'A1', title: 'feat: one', lane: 'progress',
      past_lands: [{ times: [{ asked: at(0), waits: [{ from: at(0), to: at(5) }], ended: at(16), end: 'landed' }], tries: [{ at: at(5), ended: at(15), why: 'first', result: 'passed' }] }],
      hand_back_tests: [{ asked: at(0), at: at(1), ended: at(4), result: 'failed' }, { asked: at(5), at: at(5), ended: at(7), result: 'passed' }, { asked: at(8), at: at(8) }],
      land: { state: 'landing', since: at(50), times: [{ asked: at(50) }] } },
    // A land from before its times were kept.
    { id: 'A2', title: 'feat: two', lane: 'done', land: { state: 'landed', since: at(9), sha: 'f00', tries: [{ at: at(5), why: 'first', result: 'passed' }] } },
  ] });
  const day = '2026-12-09';
  write(site('audit', 'data', 'done-archive.json'), { cards: [{ key: 'audit/A3', file: 'audit', closed_at: at(40, day), asks: [], questions: [],
    item: { id: 'A3', title: 'fix: three', lane: 'done', land: { state: 'landed', since: at(40, day), sha: 'f01',
      times: [{ asked: at(0, day), waits: [{ from: at(0, day), to: at(2, day) }], ended: at(10, day), end: 'tests-failed' }, { asked: at(20, day), waits: [{ from: at(20, day), to: at(21, day) }, { from: at(30, day), to: at(30, day) }], ended: at(40, day), end: 'landed' }],
      tries: [{ at: at(2, day), ended: at(10, day), why: 'first', result: 'failed' }, { at: at(21, day), ended: at(29, day), why: 'tests-failed', result: 'passed' }, { at: at(30, day), ended: at(39, day), why: 'base-moved', base: 'main', result: 'passed' }] } } }] });
}
const figures = (...args) => board('--site', 'audit', 'figures', '--since', '2026-12-07', '--until', '2026-12-10', ...args);

test('figures adds up the waiting, testing and landing of each land on the day it ended, with why it tested again', async () => {
  landed();
  const r = await figures();
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `audit, 2026-12-07 to 2026-12-10
2026-12-08
  lands: 1 land · 16 m in all · 5 m waiting to test · 10 m testing · 1 m landing · 1 test run · 1 landed
    audit/A1 feat: one: 16 m in all · 5 m waiting to test · 10 m testing · 1 m landing · 1 test run · landed
  hand-backs: 3 test runs · 1 m waiting to test · 5 m testing · 1 passed, 1 failed, 1 unfinished
2026-12-09
  lands: 2 lands · 30 m in all · 3 m waiting to test · 25 m testing · 2 m landing · 3 test runs, 2 retests (1 after the base branch moved, 1 after failing tests) · 1 landed, 1 failed its tests
    audit/A3 fix: three: 10 m in all · 2 m waiting to test · 8 m testing · 0 s landing · 1 test run · failed its tests
    audit/A3 fix: three: 20 m in all · 1 m waiting to test · 17 m testing · 2 m landing · 2 test runs, 2 retests (1 after the base branch moved, 1 after failing tests) · landed
total
  lands: 3 lands · 46 m in all · 8 m waiting to test · 35 m testing · 3 m landing · 4 test runs, 2 retests (1 after the base branch moved, 1 after failing tests) · 2 landed, 1 failed its tests
  hand-backs: 3 test runs · 1 m waiting to test · 5 m testing · 1 passed, 1 failed, 1 unfinished
`);
});

test('figures --json holds each land of a period, and the hand-backs apart from them', async () => {
  landed();
  const { boards: [b] } = JSON.parse((await figures('--json')).out);
  const { lands, 'hand-backs': handBacks } = b.periods.find((p) => p.from === '2026-12-08');
  const split = { ms: 16 * MINUTE, waited_ms: 5 * MINUTE, tested_ms: 10 * MINUTE, landing_ms: MINUTE, test_runs: 1, retests: { 'base-moved': 0, 'tests-failed': 0, stopped: 0, 'build-changed': 0 } };
  assert.deepEqual(lands.by_land, [{ key: 'audit/A1', title: 'feat: one', ended: at(16), end: 'landed', ...split }]);
  assert.deepEqual([lands.count, lands.ends.landed, lands.ends.stopped], [1, 1, 0]);
  assert.deepEqual(handBacks, { count: 3, waited_ms: MINUTE, tested_ms: 5 * MINUTE, results: { passed: 1, failed: 1 }, unfinished: 1 });
  assert.deepEqual([b.total.lands.count, b.total.lands.retests['base-moved'], b.total.lands.retests['tests-failed']], [3, 1, 1]);
});
