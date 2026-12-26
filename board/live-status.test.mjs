import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { footerOf } from './domain.mjs';
import { WAIT_KINDS } from './wait-kinds.mjs';

// docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md
const HELPER = 'ui-progress-bar.js';
const publicFile = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');

const NOW = new Date(2026, 11, 17, 12).getTime();
const SINCE = new Date(NOW - 5 * 60_000).toISOString();
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-sheet.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', HELPER, 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-header.js', 'ui-threads.js', 'ui-questions.js', 'ui-markdown.js', 'ui-page-header.js', 'ui-snapshot.js', 'ui-sidebar.js', 'ui-waits.js', 'ui-hub.js']) vm.runInContext(publicFile(file), context);
const ui = context.BoardUI;
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('one file formats a live duration and marks what counts: no page file or hub file ends a status line itself', () => {
  const pages = fs.readdirSync(new URL('./public/', import.meta.url)).filter((f) => f.endsWith('.js') && f !== HELPER).map((f) => [f, publicFile(f)]);
  const hubDir = new URL('../hub/', import.meta.url);
  const hub = fs.readdirSync(hubDir).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map((f) => [f, fs.readFileSync(new URL(f, hubDir), 'utf8')]);
  // Its formatter, the attributes recount reads, and a bracketed duration built in place, as `(${minutes}m)`.
  const own = /\bliveFor\(|data-since=|\(\$\{[^}]+\}\s?(?:s|m|h|d|min)\b/;
  const found = [...pages, ...hub].flatMap(([file, source]) => source.split('\n').flatMap((line, i) => (own.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  assert.deepEqual(found, [], `a live status line ends through ${HELPER} counted or withCount`);
});

const card = { key: 'w/A1', id: 'A1', slug: 'w', title: 'One', lane: 'progress', prs: [], blockedBy: [], waits: [], laneSince: SINCE };
const cardLine = (facts) => {
  const it = { ...card, ...facts };
  return /<div class="line3[^]*?<\/div>/.exec(ui.workLines({ footer: footerOf(it), ...it }))[0];
};
const builder = { kind: 'claude', words: 'Working · the header', at: SINCE, phase: 'working' };
const wait = { kind: 'reply', since: SINCE };
const threadLine = (line) => ui.threadMessages([{ ts: SINCE, who: 'love', text: 'Hello', files: [], ...line }]);
const siteRow = (status) => /<span class="sb-status">[^]*?<\/a>/.exec(ui.sidebar({ sites: [{ route: 'a', title: 'A', board: true, icon: '', sub: { status, stale: false, chips: null } }] }, { now: NOW }))[0];

// Each kind of live line with the words it ends on, whatever is drawn after it.
/** @type {Record<string, [() => string, string]>} */
const LINES = {
  'a builder': [() => cardLine({ builder }), 'Working · the header'],
  "a build at the orchestrator's check": [() => cardLine({ waits: [wait], waitsOn: 'checking', verifying: { words: 'Verifying · its check', since: SINCE } }), 'Verifying · its check'],
  'a planner': [() => cardLine({ lane: 'todo', builder: { ...builder, planner: true, words: 'Reading the code' } }), 'Reading the code'],
  'a brief being written': [() => cardLine({ lane: 'todo', planning: { words: 'briefing grill…', since: SINCE, briefing: true } }), 'briefing grill…'],
  'a lander': [() => cardLine({ landLine: { tone: 'live', words: 'Verifying · full tests', since: SINCE } }), 'Verifying · full tests'],
  'a held land': [() => cardLine({ landLine: { tone: 'quiet', words: 'Landing held: host busy', since: SINCE } }), 'Landing held: host busy'],
  'a failed land': [() => cardLine({ landLine: { tone: 'danger', words: 'Lander failed', since: SINCE } }), 'Lander failed'],
  'a busy host hold': [() => cardLine({ busyHold: { words: 'Held: host busy', since: SINCE } }), 'Held: host busy'],
  'the orchestrator thinking': [() => cardLine({ waits: [wait], working: true, workingSince: SINCE }), 'thinking…'],
  'the orchestrator at work after its line': [() => cardLine({ working: true, workingSince: SINCE, keptAt: SINCE }), 'thinking…'],
  "the orchestrator's line it goes on from": [() => threadLine({ who: 'claude', keptAt: SINCE }), 'thinking…'],
  'a wait on the orchestrator': [() => cardLine({ waits: [wait] }), 'waiting for orchestrator'],
  'a refused build': [() => cardLine({ refusal: 'Could not start', refusedAt: SINCE }), 'Could not start'],
  'an agent beside the work': [() => cardLine({ lane: 'review', beside: [{ words: 'reading…', since: SINCE }] }), 'reading…'],
  'a skill beside the work': [() => cardLine({ lane: 'review', beside: [{ words: 'running /tdd…', since: SINCE }] }), 'running /tdd…'],
  'a release': [() => cardLine({ lane: 'review', release: { state: 'publishing', version: '1.0.0', url: null, failure: null, since: SINCE } }), 'publishing v1.0.0'],
  'a message waiting': [() => threadLine({ kind: 'item-message', eventId: 'e1', reply: null, state: 'waiting' }), 'waiting…'],
  'a message the orchestrator wakes for': [() => threadLine({ kind: 'item-message', eventId: 'e1', reply: null, state: 'starting' }), 'waking up'],
  'a card the orchestrator wakes for': [() => cardLine({ waits: [wait], waking: true }), 'waking up'],
  "a board's row waking up": [() => siteRow({ shape: 'pulse', colour: 'grey', word: 'waking up', since: SINCE }), 'waking up'],
  "a board's row waiting": [() => siteRow({ shape: 'pulse', colour: 'grey', word: 'waiting', since: SINCE }), 'waiting'],
  'a message being read':[() => threadLine({ kind: 'item-message', eventId: 'e1', reply: null, state: 'working', since: SINCE }), 'thinking…'],
  'a script running': [() => threadLine({ who: 'claude', script: { id: 's1', body: 'ls', sha: 'a', host: 'mac', user: 'love', state: 'running', since: SINCE, log: 's1.log' } }), 'Running on mac…'],
  'a wait in the waits sheet': [() => ui.waitsList([{ ...wait, step: WAIT_KINDS.reply.step, key: 'w/A1', ref: 'A1', title: 'One', tone: 'orange' }], [card], { now: NOW }), WAIT_KINDS.reply.step],
  "a board's row working": [() => siteRow({ shape: 'pulse', colour: 'orange', word: 'working', since: SINCE }), 'working'],
  "a board's row thinking": [() => siteRow({ shape: 'pulse', colour: 'blue', word: 'thinking', since: SINCE }), 'thinking'],
  "a page's row down": [() => siteRow({ shape: 'dot', colour: 'red', word: 'down', since: SINCE }), 'down'],
  'a busy host': [() => context.HubUI.machineRow({ state: 'busy', reason: 'load 40', since: SINCE }), 'load 40'],
};
for (const [name, [draw, words]] of Object.entries(LINES)) {
  test(`${name} ends with how long it has run`, () => {
    const html = draw();
    const line = text(html).replace(/&#39;/g, "'");
    assert.ok(line.includes(`${words} (5m)`), line);
    assert.ok(html.includes(`data-since="${SINCE}" data-word="`), 'and counts on in place');
  });
}
