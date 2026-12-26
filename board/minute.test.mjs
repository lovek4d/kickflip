// [The hub's 15 second check never waits on a command](../docs/adr/2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LONGEST_OFFSET, everyMinute, minuteOffset } from './minute.mjs';
import { nextDue } from './schedules.mjs';

const at = (time) => new Date(`2026-12-26T${time}`).getTime();
const time = (ms) => new Date(ms).toTimeString().slice(0, 8);

// The minute checks of the board at site, from a clock the test sets: pass(ms) moves it on and ends the wait, the whole
// wait by default, and ran holds when each check ran.
function ticking(start, site, options = {}) {
  let now = start;
  let pending = null;
  const ran = [];
  everyMinute(() => ran.push(now), site, { ...options, clock: () => now, wait: (step, ms) => { pending = { step, ms }; return { unref() {} }; } });
  return { ran, times: () => ran.map(time), waits: () => pending.ms, pass: (ms = pending.ms) => { now += ms; pending.step(); } };
}
const four = { offset: 4000 };

test("a board's minute checks run on the clock's minute plus its offset, whenever its server started", () => {
  const t = ticking(at('08:58:41'), '/sites/shop', four);
  assert.equal(t.waits(), 23_000);
  for (let i = 0; i < 3; i++) t.pass();
  assert.deepEqual(t.times(), ['08:59:04', '09:00:04', '09:01:04']);
});

test('a 09:00 schedule falls due at the first check of 09:00, within the offset, on every board', () => {
  const due = nextDue('at 09:00', new Date(at('08:58:41'))).getTime();
  for (let i = 0; i < 40; i++) {
    const t = ticking(at('08:58:41') + i * 1000, `/sites/board-${i}`);
    while (!(t.ran.at(-1) >= due)) t.pass();
    assert.ok(t.ran.at(-1) - due < LONGEST_OFFSET, `board-${i} at ${time(t.ran.at(-1))}`);
  }
});

test('a timer that ends early runs once, at its time, and one a sleep held is back on the minute after it', () => {
  const t = ticking(at('08:59:30'), '/sites/shop', four);
  t.pass(33_999);
  assert.deepEqual(t.times(), []);
  assert.equal(t.waits(), 1);
  t.pass();
  assert.deepEqual(t.times(), ['09:00:04']);
  t.pass(3600_000 + 20_000);
  t.pass();
  assert.deepEqual(t.times(), ['09:00:04', '10:00:24', '10:01:04']);
});

test("each board's offset is its own and the same at every start", () => {
  const sites = Array.from({ length: 40 }, (_, i) => `/sites/board-${i}`);
  const offsets = sites.map(minuteOffset);
  assert.deepEqual(sites.map(minuteOffset), offsets);
  assert.ok(new Set(offsets).size > 30, 'boards spread over it');
});
