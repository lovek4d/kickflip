import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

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

test('unread lines above the thread window are a gap: with more than ten unread, a shown newer line leaves the mark before them', () => {
  const stamp = (n) => `2026-12-09T${String(n).padStart(2, '0')}:00:00Z`;
  const msgs = Array.from({ length: 13 }, (_, i) => ({ ts: stamp(i + 1), who: 'claude', kind: 'message', text: 'x', place: stamp(i + 1) }));
  const stamps = unreadStamps(msgs, stamp(0));
  assert.equal(stamps.length, 13);
  const drawn = [...threadMessages(msgs, {}, { seenAt: stamp(0), more: 0, upto: null, from: null }).matchAll(/data-unread="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(drawn.length, 10);
  assert.equal(readMark(stamps, new Set(drawn)), null);
});
