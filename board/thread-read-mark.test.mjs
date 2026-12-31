import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, threadOf } from './domain.mjs';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const { readMark, shownNow, unreadStamps, threadMessages } = context.BoardUI;

test('the read mark is the newest line of the run of shown lines from the oldest', () => {
  assert.equal(readMark(['a', 'b', 'c'], new Set(['a', 'b', 'c'])), 'c');
  assert.equal(readMark(['a', 'b', 'c'], new Set(['a', 'b'])), 'b');
});

test('a line shown past one that has not shown leaves the mark at the line before the gap', () => {
  assert.equal(readMark(['a', 'b', 'c'], new Set(['a', 'c'])), 'a');
  assert.equal(readMark(['a', 'b', 'c'], new Set(['c'])), null);
  assert.equal(readMark([], new Set()), null);
});

test('lines in view count as shown only while the page is visible and the owner is not away; shown stays shown', () => {
  const inView = new Set(['a']);
  assert.deepEqual([...shownNow(new Set(), inView, { visible: true, away: false })], ['a']);
  assert.deepEqual([...shownNow(new Set(), inView, { visible: false, away: false })], []);
  assert.deepEqual([...shownNow(new Set(), inView, { visible: true, away: true })], []);
  assert.deepEqual([...shownNow(new Set(['z']), inView, { visible: false, away: true })], ['z']);
});

test("an open thread's unread lines carry their time for the page to watch, and read ones do not", () => {
  const msg = (ts, who) => ({ ts, who, kind: 'message', text: ts, place: ts });
  const html = threadMessages([msg('2026-12-09T01:00:00Z', 'claude'), msg('2026-12-09T02:00:00Z', 'claude'), msg('2026-12-09T03:00:00Z', 'love')], {}, { seenAt: '2026-12-09T01:00:00Z', more: 0, upto: null, from: null });
  assert.deepEqual([...html.matchAll(/data-unread="([^"]+)"/g)].map((m) => m[1]), ['2026-12-09T02:00:00Z']);
});

const minute = (n) => `2026-12-24T10:${String(n).padStart(2, '0')}:00.000Z`;
const drawnUnread = (html) => [...html.matchAll(/data-unread="([^"]+)"/g)].map((m) => m[1]);
const whole = { seenAt: minute(0), more: 0, upto: null, from: null };

test("the task's number and its thread count the same lines, and reading all the thread draws clears the number", () => {
  const lines = [
    { ts: minute(1), who: 'claude', text: 'Done.' },
    { ts: minute(2), who: 'love', kind: 'item-message', text: 'Thanks' },
    { ts: minute(3), who: 'claude', kind: 'hub', line: 'relaunch-failed', text: "Couldn't relaunch the builder headless: spawn ENOENT" },
    { ts: minute(4), who: 'claude', kind: 'hub', line: 'pulled', text: 'Pulled in: a task slot was free.' },
    { ts: minute(5), who: 'claude', kind: 'hub', line: 'resume-failed', run: minute(0), text: "Couldn't resume the builder headless: spawn ENOENT" },
    { ts: minute(6), who: 'claude', kind: 'status', run: minute(0), fault: true, text: 'Auto mode denied action' },
    { ts: minute(7), who: 'claude', kind: 'status', run: minute(0), text: 'Working: the limiter' },
  ];
  const items = [{ id: 'A1', title: 'One', lane: 'progress' }];
  const board = buildBoard({ fromWaves: false, now: Date.parse(minute(30)), files: [{ slug: 'w', agents: {}, itemFile: { items } }], events: [], threads: { 'w/A1': lines } });
  const { othersAt } = board.items.find((i) => i.key === 'w/A1');
  assert.deepEqual(othersAt, [minute(1), minute(3), minute(5)], "the builder's denial is its progress");
  const page = threadOf('w/A1', { lines });
  const stamps = unreadStamps(page, minute(0));
  assert.deepEqual(drawnUnread(threadMessages(page, {}, whole)), [...stamps], 'every counted line is drawn to be watched');
  const mark = readMark(stamps, new Set(stamps));
  assert.deepEqual(othersAt.filter((t) => t > mark), []);
});

test("a run's row is unread while a line folded into it is, a running one's too, and reads up to its newest line", () => {
  const line = (n, more) => ({ ts: minute(n), who: 'claude', kind: 'status', run: 'r1', agent: 'Builder', text: 'x', place: minute(n), ...more });
  for (const running of [false, true]) {
    const msgs = [line(1, { running, kind: 'hub', line: 'resume-failed', fault: true }), line(2, { running })];
    assert.deepEqual([...unreadStamps(msgs, minute(0))], [minute(2)], running ? 'running' : 'ended');
    assert.deepEqual(drawnUnread(threadMessages(msgs, {}, whole)), [minute(2)], running ? 'running' : 'ended');
    assert.deepEqual([...unreadStamps(msgs, minute(1))], [], 'read past the fault, its newer quiet lines are not unread');
  }
});

test('a waiting Run card above Show more is watched like any unread line', () => {
  const msg = (n, more) => ({ ts: minute(n), who: 'claude', text: `At ${n}`, place: minute(n), ...more });
  const card = msg(1, { script: { id: 's1', state: 'waiting', body: 'echo hi', sha: 'x', host: 'h', user: 'u' } });
  const msgs = [card, msg(2), msg(3), msg(4)];
  const html = threadMessages(msgs, {}, { ...whole, from: minute(3) });
  assert.match(html, /data-thread-more/);
  assert.deepEqual(drawnUnread(html), [1, 3, 4].map(minute));
});

test('unread lines above the thread window are a gap: with more than ten unread, a shown newer line leaves the mark before them', () => {
  const stamp = (n) => `2026-12-09T${String(n).padStart(2, '0')}:00:00Z`;
  const msgs = Array.from({ length: 13 }, (_, i) => ({ ts: stamp(i + 1), who: 'claude', kind: 'message', text: 'x', place: stamp(i + 1) }));
  const stamps = unreadStamps(msgs, stamp(0));
  assert.equal(stamps.length, 13);
  const drawn = [...threadMessages(msgs, {}, { seenAt: stamp(0), more: 0, upto: null, from: null }).matchAll(/data-unread="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(drawn.length, 10);
  assert.equal(readMark(stamps, new Set(drawn)), null);
});
