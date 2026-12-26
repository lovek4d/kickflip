// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// A past reviewer, launched before the reader took its place: its record, request line and ranked findings still draw in
// its task's thread as they did, and its kind counts as a reader's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, threadOf } from './domain.mjs';
import { briefsDue } from './briefs-due.mjs';
import { REVIEWER, plans } from './agent-kinds.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (m) => `2026-11-16T10:${String(m).padStart(2, '0')}:00.000Z`;
const past = { kind: REVIEWER, model: 'opus', started: at(20), target: 'diff' };

test('a past reviewer plans, so it never starts a card, and one still running holds back the next reader', () => {
  assert.equal(plans({ kind: REVIEWER }), true);
  const card = { key: 'w/R1', lane: 'progress', kind: 'work', agents: [{ ...past, done: null }], briefs: [{ kind: 'reader', at: at(1), brief: { heading: 'h', text: 't', at: at(2) } }] };
  assert.deepEqual(briefsDue([card]), []);
  assert.deepEqual(briefsDue([{ ...card, agents: [{ ...past, done: at(25) }] }]), [{ key: 'w/R1', kind: 'reader' }]);
});

test("a past reviewer still running shows as the card's reader and leaves the build's line as it is", () => {
  const built = (agents) => buildBoard({ fromWaves: false, events: [], owner: {}, prs: {}, now: Date.parse(at(30)),
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] } }] }).items[0];
  const it = built({ main: { kind: 'claude', model: 'opus', started: at(4) }, 'reviewer-1': past });
  assert.deepEqual([it.beside, it.builder.planner], [[{ since: at(20), words: 'reading…' }], false]);
});

test("the thread names a past reviewer's run Reviewer with what it reviewed, and passes its findings through", () => {
  const findings = [{ severity: 'high', at: 'board/server.mjs:12', text: 'Two lands interleave.' }];
  const msgs = threadOf('w/A1', { agents: { 'reviewer-1': { ...past, target: 'plan' } }, lines: [{ ts: at(22), who: 'reviewer', kind: REVIEWER, text: '1 finding on the plan', findings }] });
  const started = msgs.find((m) => m.kind === 'agent');
  assert.deepEqual([started.agent, started.reviewer, started.planner], ['Reviewer', 'plan', undefined]);
  const posted = msgs.find((m) => m.kind === REVIEWER);
  assert.deepEqual([posted.who, posted.text, posted.findings], ['reviewer', '1 finding on the plan', findings]);
});

// The page's helpers, in a sandbox as ui.test.mjs loads them.
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

test("a past review's and research's lines keep their mark, which a reader's share", () => {
  for (const words of ['Review requested', 'Review started', 'Research requested', 'Research started']) assert.equal(ui.MARK_ICONS[words], ui.MARK_ICONS['Reader started'], words);
});

test("the thread draws a past reviewer's run as one Reviewer line, and its notes draw its findings as one ranked message, the top three shown", () => {
  const running = ui.threadMessages(threadOf('w/A1', { agents: { 'reviewer-1': past } }));
  assert.match(running, /class="msg status-line [^"]*reviewer/);
  assert.doesNotMatch(running, /planner/);
  assert.match(textOf(running), /Reviewer · working \(10m\)/);
  const findings = ['high', 'high', 'medium', 'low', 'low'].map((severity, i) => ({ severity, at: `board/x.mjs:${i + 1}`, text: `Finding ${i + 1}.` }));
  const msgs = threadOf('w/A1', { agents: { 'reviewer-1': { ...past, done: at(25) } }, lines: [{ ts: at(25), who: 'reviewer', kind: REVIEWER, text: '5 findings on the diff, most severe first', findings }] });
  assert.match(textOf(ui.threadMessages(msgs)), /Reviewer · (finished|waiting)/);
  assert.doesNotMatch(ui.threadMessages(msgs), /class="msg reviewer/, 'the findings draw in the notes, not the thread');
  const notes = ui.runLines(ui.runsOf(msgs)[0].lines, {});
  const message = notes.slice(notes.indexOf('class="msg reviewer'));
  assert.match(message, /<div class="who">Reviewer<\/div>/);
  assert.match(textOf(message), /5 findings on the diff, most severe first high board\/x\.mjs:1 Finding 1\. high board\/x\.mjs:2 Finding 2\. medium board\/x\.mjs:3 Finding 3\. Show all 5/);
  assert.ok(message.indexOf('Finding 4.') > message.indexOf('<details'), 'the rest fold under Show all');
});
