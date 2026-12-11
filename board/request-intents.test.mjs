import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { tempDir } from '../shared/temp-dir.mjs';
import { COMMANDS, REQUEST_COMMANDS, threadOf, tapPlan } from './domain.mjs';
import { ASK_REQUESTS } from './agent-kinds.mjs';
import { askIntent } from './requests.mjs';
import { readEvents } from './files.mjs';
import { appendEvent } from '../hub/boards.mjs';

// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the page's one table of requests names each request the board takes, with the board's event, brief kind and words", () => {
  const requests = plain(ui.REQUESTS);
  assert.deepEqual(requests.map((r) => r.flag), ['grill', 'prototype', 'visual', 'review', 'research'], "the request row's order, then research, which has no button");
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
  for (const r of ui.REQUESTS.filter((x) => x.flag !== 'research')) {
    for (const [choice, note] of [[null, ''], ['B', ''], [null, 'on a phone'], ['A', 'on a phone']]) {
      const event = { id: 'e1', ts: '2026-12-02T10:00:00Z', kind: r.event, data: { key: 'w/A1', question: 'q1', note, choice }, reply: null };
      const line = threadOf('w/A1', { events: [event], owner }).find((m) => m.eventId === 'e1');
      const words = ui.requestWords({ number: 2, question: 'Where does the bar go?', options, choice, note });
      assert.deepEqual([words, r.words], [line.text, line.status], `${r.flag} ${choice} ${note}`);
    }
  }
});

// docs/adr/2026-12-09-0336-a-slash-word-is-its-buttons-intent-from-every-source.md
test('a slash word anywhere in the words asks for its request, the last one winning, and leaves the words without it', () => {
  const of = (v) => plain(ui.slashOf(v));
  assert.deepEqual(of('/research How slow is the CLI?\nAgainst an MCP server.'), { flag: 'research', text: 'How slow is the CLI?\nAgainst an MCP server.' });
  assert.deepEqual(of('How slow is the CLI? /research'), { flag: 'research', text: 'How slow is the CLI?' });
  assert.deepEqual(of('/grill the flow, then /prototype it'), { flag: 'prototype', text: 'the flow, then it' });
  assert.deepEqual(of('/artifact the flow'), { flag: 'visual', text: 'the flow' }, '/artifact, the visual\'s old word, still asks for one');
  for (const words of ['Research the CLI', '/researching x', 'a/research x', '/build x']) assert.equal(ui.slashOf(words).flag, null, words);
});

test("an ask from any source carries its slash word's request, as the page's ask does; an explicit request wins and the rest of the ask stays", () => {
  assert.deepEqual(askIntent({ text: '/grill the flow', asked: { by: 'external' } }), { text: 'the flow', asked: { by: 'external' }, request: 'grill' });
  assert.deepEqual(askIntent({ text: 'Is the CLI slow? /research' }), { text: 'Is the CLI slow?', request: 'research' });
  assert.deepEqual(askIntent({ text: 'the races /review', quick: true }), { text: 'the races', quick: true, request: 'reviewer' });
  assert.deepEqual(askIntent({ text: '/grill the flow', request: 'prototype' }), { text: 'the flow', request: 'prototype' });
  assert.deepEqual(askIntent({ text: 'Fix the flow', quick: true }), { text: 'Fix the flow', quick: true });
});

test('an ask written to a board through the hub, as Slack, handoff and item add --ask write theirs, is stored with its request', async () => {
  const dir = tempDir('slash-intake-');
  for (const text of ['/grill the flow', 'Is the CLI slow? /research', 'Fix it']) await appendEvent({ dir }, 'ask', { text });
  assert.deepEqual((await readEvents(dir)).map((e) => e.data), [{ text: 'the flow', request: 'grill' }, { text: 'Is the CLI slow?', request: 'research' }, { text: 'Fix it' }]);
});

test("/research on a card's thread owes its research brief, as /grill owes a grill's", () => {
  const card = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'todo', storedPhase: 'discussing' };
  assert.equal(ui.requestBy('flag', 'research').event, 'research-request');
  assert.deepEqual(tapPlan(card, 'research-request', { key: 'w/A1', text: 'How slow is it?' }), [{ do: 'event' }, { do: 'clearOwnerWait' }, { do: 'plan', kind: 'research', ask: { text: 'How slow is it?' } }]);
  assert.deepEqual(tapPlan(card, 'grill-more', { key: 'w/A1', text: 'How slow is it?' })[2], { do: 'plan', kind: 'grill', ask: { text: 'How slow is it?' } });
});
