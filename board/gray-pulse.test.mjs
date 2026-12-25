// docs/adr/2026-12-24-0800-sending-and-waiting-take-the-waking-up-dot.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-questions.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const sent = '2026-12-08T10:06:00Z';
const DOT = '<span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"></span></span>';
// The words the drawn HTML puts the pulsing grey dot before, without any duration.
const dotted = (html) => [...html.matchAll(/<span class="[^"]*\bgray-pulse"[^>]*><span class="it it-current"><span class="it-i it-pulse" aria-hidden="true"><\/span><\/span>([^<(]*)/g)].map((m) => m[1].trim());
const mine = (extra) => ({ ts: sent, who: 'love', via: 'site', kind: 'item-message', text: 'Fix it', eventId: 'e1', reply: null, state: 'waiting', ...extra });
const queued = (extra) => ({ ts: sent, who: 'love', kind: 'item-message', text: 'Fix it', files: [], sendId: 's1', state: 'sending', ...extra });
const tap = (extra) => ({ ts: sent, who: 'love', kind: 'command', request: true, mark: 'Prototype requested', text: 'Prototype requested', sendId: 's1', state: 'sending', ...extra });
const thread = (line) => ui.threadMessages([line]);
const strip = (entry) => ui.newStrip([entry]);
const ask = (state) => ui.newEntries({ items: [{ kind: 'work', id: 'T-3', key: 'w/T-3', ref: 'T-3', isNew: true, created: sent, ask: { eventId: 'a1', askedAt: sent, text: 'Fix it', files: [], state } }], merges: [] }, {});
const unsent = (state) => ({ id: 's1', sent, text: 'Fix it', files: [], unsent: { sendId: 's1', state } });
const question = { id: 'q1', question: 'Why?', state: 'open', options: [{ id: 'A', label: 'Keep' }], answers: [] };
const answering = (extra) => ui.questionCard(question, { sending: { sendId: 's1', ts: sent, answer: { choice: 'A' }, ...extra } });

test('one helper draws the dot, grey and pulsing, before the words', () => {
  assert.equal(ui.grayPulse('sending…'), `<span class="gray-pulse">${DOT}sending…</span>`);
  assert.ok(ui.wakingUp(sent).startsWith(`<span class="gray-pulse" data-since="${sent}" data-word="waking up">${DOT}`));
});

test('the dot and its words are the muted grey, which light and dark each define', () => {
  const css = fs.readFileSync(new URL('./public/threads.css', import.meta.url), 'utf8');
  assert.match(css, /^\.gray-pulse, \.gray-pulse \.it-pulse \{ color: var\(--muted\); \}$/m);
  const colors = fs.readFileSync(new URL('../shared/colors.css', import.meta.url), 'utf8');
  assert.equal(colors.match(/--muted: #/g).length, 2);
});

test('what the owner sent shows the dot for sending… and waiting… everywhere it says them', () => {
  for (const [name, html, word] of [
    ['a message sending', thread(queued()), 'sending…'],
    ['a message waiting', thread(mine()), 'waiting…'],
    ['a tap sending', thread(tap()), 'sending…'],
    ['a tap waiting', thread(tap({ state: 'waiting', eventId: 'e2' })), 'waiting…'],
    ['submitted answers waiting', thread(mine({ via: 'questions', kind: 'owner-answer', status: 'answers submitted' })), 'waiting…'],
    ['a New entry sending', strip(unsent('sending')), 'sending…'],
    ['a New entry waiting', strip(ask('waiting')[0]), 'waiting…'],
    ['the questions sheet', answering(), 'sending…'],
    ['a recommended reply sending', thread({ ts: sent, who: 'claude', text: 'Yes.', recommend: { id: 'r1', source: 'github', state: 'sending' } }), 'sending…'],
  ]) assert.deepEqual(dotted(html), [word], name);
});

test("every waiting… has the dot, whoever's line it is", () => {
  for (const [name, html] of [
    ['Marked as staged', thread({ ts: sent, who: 'claude', kind: 'hub', text: 'Marked as staged', mark: 'code', state: 'waiting' })],
    ["the board's own line", thread({ ts: sent, who: 'board', kind: 'hub', text: 'Lander failed', mark: 'Fault', tone: 'red', state: 'waiting' })],
    ["a builder's calls", thread({ ts: sent, who: 'claude', kind: 'calls', calls: [{ text: 'a call' }], text: 'calls', verified: null, state: 'waiting' })],
    ["a teammate's Slack reply", thread(mine({ via: 'slack', by: 'Pete' }))],
    ["an outside session's message", thread(mine({ who: 'external', by: 'External session', via: 'ask', kind: 'ask' }))],
    ["another board's question", strip(ui.newEntries({ items: [], merges: [], boardAsks: [{ id: 'q1', sent, text: 'Why?', from: { words: '/other', link: '/other/' }, state: 'waiting' }] }, {})[0])],
  ]) assert.deepEqual(dotted(html), ['waiting…'], name);
});

test('a sending tap shows that dot alone, with no spinner', () => {
  assert.doesNotMatch(thread(tap()), /it-spinner/);
});

test('not sent and waiting for the host have no dot', () => {
  for (const [name, html] of [
    ['a message not sent', thread(queued({ state: 'failed' }))],
    ['a message held', thread(queued({ state: 'held' }))],
    ['a tap not sent', thread(tap({ state: 'failed' }))],
    ['a tap held', thread(tap({ state: 'held' }))],
    ['a New entry not sent', strip(unsent('failed'))],
    ['a New entry held', strip(unsent('held'))],
    ['answers not sent', answering({ failed: true })],
    ['answers held', answering({ held: true })],
  ]) assert.doesNotMatch(html, /gray-pulse/, name);
});
