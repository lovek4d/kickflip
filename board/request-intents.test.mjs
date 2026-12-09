import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { COMMANDS, ASK_REQUESTS, REQUEST_COMMANDS, threadOf } from './domain.mjs';

// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the page's one table of requests names each request the board takes, with the board's event, brief kind and words", () => {
  const requests = plain(ui.REQUESTS);
  assert.deepEqual(requests.map((r) => r.flag), ['grill', 'prototype', 'visual', 'review'], "the request row's order");
  for (const r of requests) {
    assert.equal(REQUEST_COMMANDS[r.event], r.brief, `${r.flag}: the board reads its event as its brief`);
    assert.equal(COMMANDS[r.brief], r.words, `${r.flag}: the board's words`);
  }
  assert.deepEqual(requests.map((r) => r.brief).sort(), [...ASK_REQUESTS].sort(), "one row for each brief kind an ask's --request names");
  assert.deepEqual(plain(ui.requestBy('event', 'review-request')), requests[3]);
  assert.equal(ui.requestBy('event', 'item-message'), undefined);
});

test("a question's request line reads as the board's line for the event it sends, for every request, with and without a pick and a note", () => {
  const options = [{ id: 'A', label: 'Top' }, { id: 'B', label: 'Bottom' }];
  const owner = { items: [{ id: 'q0', topic: 'item:w/A1', question: 'Earlier?', options }, { id: 'q1', topic: 'item:w/A1', question: 'Where does the bar go?', options }] };
  for (const r of ui.REQUESTS) {
    for (const [choice, note] of [[null, ''], ['B', ''], [null, 'on a phone'], ['A', 'on a phone']]) {
      const event = { id: 'e1', ts: '2026-12-02T10:00:00Z', kind: r.event, data: { key: 'w/A1', question: 'q1', note, choice }, reply: null };
      const line = threadOf('w/A1', { events: [event], owner }).find((m) => m.eventId === 'e1');
      const words = ui.requestWords({ number: 2, question: 'Where does the bar go?', options, choice, note });
      assert.deepEqual([words, r.words], [line.text, line.status], `${r.flag} ${choice} ${note}`);
    }
  }
});
