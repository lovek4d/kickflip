import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { tempDir } from '../shared/temp-dir.mjs';
import { COMMANDS, REQUEST_COMMANDS, TAP_KINDS, threadOf } from './domain.mjs';
import { ASK_REQUESTS } from './agent-kinds.mjs';
import { readEvents } from './files.mjs';
import { appendEvent } from '../hub/boards.mjs';

// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the page's one table of requests names each request the board takes, with the board's event, brief kind and words", () => {
  const requests = plain(ui.REQUESTS);
  assert.deepEqual(requests.map((r) => r.flag), ['grill', 'prototype', 'visual'], "the request row's order");
  for (const r of requests) {
    assert.equal(REQUEST_COMMANDS[r.event], r.brief, `${r.flag}: the board reads its event as its brief`);
    assert.equal(COMMANDS[r.brief], r.words, `${r.flag}: the board's words`);
  }
  assert.deepEqual(ASK_REQUESTS, [...requests.map((r) => r.brief), 'reviewer', 'research'], "an ask's --request also names the orchestrator's own two");
  assert.deepEqual(plain(ui.requestBy('event', 'visual-request')), requests[2]);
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

// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
test('an ask written to a board through the hub, as Slack, handoff and item add --ask write theirs, keeps its words, a /name among them, and asks for nothing by them', async () => {
  const dir = tempDir('slash-intake-');
  const asks = ['/grill the flow', 'Is the CLI slow? /research', '/tdd it'].map((text) => ({ text }));
  for (const ask of [...asks, { text: 'the flow', request: 'grill' }]) await appendEvent({ dir }, 'ask', ask);
  assert.deepEqual((await readEvents(dir)).map((e) => e.data), [...asks, { text: 'the flow', request: 'grill' }]);
});

// docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md
test("Review and Research are no taps of the owner's, and a thread that holds one from before reads it still", () => {
  for (const [kind, words] of [['review-request', 'Review requested'], ['research-request', 'Research requested']]) {
    assert.equal(TAP_KINDS.has(kind), false, kind);
    const event = { id: 'e1', ts: '2026-12-02T10:00:00Z', kind, data: { key: 'w/A1' }, reply: null };
    const [bare] = threadOf('w/A1', { events: [event] });
    assert.deepEqual([bare.text, bare.request], [words, true], kind);
    const [typed] = threadOf('w/A1', { events: [{ ...event, data: { key: 'w/A1', text: 'How slow is it?' } }] });
    assert.deepEqual([typed.text, typed.status], ['How slow is it?', words], kind);
  }
});
