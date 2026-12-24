// [A running run's row is pinned to the bottom of its thread](../docs/adr/2026-12-23-1735-a-running-runs-row-is-pinned-to-the-bottom-of-its-thread.md)
// While a run runs, its first line's place reads started and its live row draws last; once over, the row draws where it
// ended, and the started line only if something else sits between.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { threadOf } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const at = (minute) => `2026-12-23T02:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
// Each drawn line as "started <words>", "row <words>" (a run's live or finished row) or its message's text, in order.
const drawn = (html) => [...html.matchAll(/<div class="msg status-line (run-[^"]*)">(.*?)<\/div>|<div class="body md">(.*?)<\/div>/gs)].map(([, cls, inner, body]) => {
  if (body !== undefined) return textOf(body);
  const words = textOf(inner).replace(/ · notes.*| · \d+:\d\d [ap]m.*/, '');
  return `${cls.startsWith('run-started') ? 'started' : 'row'} ${words}`;
});
const draw = (opts, view) => drawn(ui.threadMessages(threadOf('w/A1', opts), {}, view));

const build = { kind: 'claude', model: 'opus', started: at(4) };
const status = (minute, text, run = at(4)) => ({ ts: at(minute), who: 'claude', kind: 'status', phase: 'building', text, run });
const said = (minute, text) => ({ ts: at(minute), who: 'claude', text });
const NAME = 'Claude Opus agent';

test('a message sent during a run draws above its live row, which is last', () => {
  const lines = [status(5, 'Reading'), said(6, 'How goes it?')];
  assert.deepEqual(draw({ agents: { main: build }, lines }), [`started ${NAME} · started`, 'How goes it?', `row ${NAME} · running (26m)`]);
  const html = ui.threadMessages(threadOf('w/A1', { agents: { main: build }, lines }));
  const [started] = /<div class="msg status-line run-started[^"]*">.*?<\/div>/.exec(html);
  assert.doesNotMatch(started, /notes|it-pulse|data-since/, 'the started line is quiet: no notes link, pulse or count');
});

test('a run that just started shows both its started line and its live row', () => {
  assert.deepEqual(draw({ agents: { main: build } }), [`started ${NAME} · started`, `row ${NAME} · running (26m)`]);
});

test('a live row draws below a message the orchestrator has not picked up', () => {
  const events = [{ id: 'm1', ts: at(6), kind: 'item-message', data: { key: 'w/A1', text: 'Also this' } }];
  const got = draw({ agents: { main: build }, events });
  assert.equal(got.at(-1), `row ${NAME} · running (26m)`);
});

test('a live row draws whatever the window starts at, uncounted in Show more', () => {
  const lines = [1, 2, 3, 4, 5].map((n) => said(10 + n, `m${n}`));
  const html = ui.threadMessages(threadOf('w/A1', { agents: { main: build }, lines }), {}, { seenAt: null, more: 0, upto: null, from: null });
  assert.match(html, /Show more <span class="n">· 2 previous messages/);
  assert.deepEqual(drawn(html), ['m3', 'm4', 'm5', `row ${NAME} · running (26m)`]);
});

test('two live runs each draw their own row at the bottom in start order', () => {
  const agents = { main: build, 'reader-1': { kind: 'reader', model: 'sonnet', started: at(7), beside: true } };
  assert.deepEqual(draw({ agents, lines: [said(8, 'Hi')] }), [
    `started ${NAME} · started`, 'started Claude Sonnet reader · started', 'Hi', `row ${NAME} · running (26m)`, 'row Claude Sonnet reader · running (23m)']);
});

test('once over, the row stays where it ended, later messages below it', () => {
  const agents = { main: { ...build, done: at(9) } };
  assert.deepEqual(draw({ agents, lines: [said(6, 'Mid'), said(12, 'After')] }), [`started ${NAME} · started`, 'Mid', `row ${NAME} · finished`, 'After']);
});

test('a run with nothing said between draws only its finished row, at its end', () => {
  const agents = { main: { ...build, done: at(9) } };
  assert.deepEqual(draw({ agents, lines: [status(5, 'Reading'), said(2, 'Before'), said(12, 'After')] }), ['Before', `row ${NAME} · finished`, 'After']);
});

test('a run with only its start stored keeps one row there', () => {
  const agents = { main: { ...build, done: at(4) } };
  assert.deepEqual(draw({ agents, lines: [said(12, 'After')] }), [`row ${NAME} · finished`, 'After']);
});

test('a failed run turns red at its end and counts as unread by that time', () => {
  const agents = { 'research-1': { kind: 'research', model: 'opus', started: at(4), done: at(8) } };
  const ended = { ts: at(8), who: 'claude', kind: 'hub', line: 'planner-ended', run: at(4), text: 'Research ended after 4 m: its process crashed' };
  const msgs = threadOf('w/A1', { agents, lines: [said(6, 'Mid'), ended] });
  assert.deepEqual(drawn(ui.threadMessages(msgs)), ['started Claude Opus research · started', 'Mid', 'row Claude Opus research · failed']);
  assert.match(ui.threadMessages(msgs, {}, { seenAt: at(7), more: 0, upto: null, from: null }), new RegExp(`<div data-unread="${at(8)}"><div class="msg status-line run-row failed`));
});

test('a resumed section reads resumed and why on its started line, with its own live row', () => {
  const rerun = { ts: at(12), who: 'claude', kind: 'hub', line: 'builder-rerun', run: at(4), resume: { from: 'land', notes_from: 4 }, text: 'Resumed: Its land failed' };
  const lines = [status(5, 'Reading'), said(10, 'Hm'), rerun, said(14, 'And?')];
  assert.deepEqual(draw({ agents: { main: build }, lines }), [
    `row ${NAME} · finished`, 'Hm', `started ${NAME} · resumed · land failed`, 'And?', `row ${NAME} · resumed · land failed · running (18m)`]);
});

test('a live row takes no part in the window edge or in unread marks', () => {
  const agents = { main: build };
  const denial = { ts: at(20), who: 'claude', kind: 'status', fault: true, text: 'Auto mode denied action', run: at(4) };
  const lines = [...[1, 2, 3, 4].map((n) => said(10 + n, `m${n}`)), denial];
  const msgs = threadOf('w/A1', { agents, lines });
  assert.equal(ui.threadFrom(msgs, { seenAt: null, more: 0, upto: null, from: null }), at(12));
  assert.deepEqual(Array.from(ui.unreadStamps(msgs, at(13))), [at(14)]);
});

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
test('at 390px the started line and the live row wrap without scrolling sideways', { skip: !chromeInstalled }, async () => {
  const rerun = { ts: at(12), who: 'claude', kind: 'hub', line: 'builder-rerun', run: at(4), resume: { from: 'retest', why: 'base-moved', base: 'main', landed: ['w/A2222222222', 'w/A3333333333'] }, text: 'x' };
  const lines = [status(5, 'Reading'), said(10, 'Hm'), rerun, said(14, 'And?')];
  const html = ui.threadMessages(threadOf('w/A1', { agents: { main: build }, lines }));
  const file = path.join(tempDir('pinned-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"></head><body><div class="msgs">${html}</div>
<script>{ const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify({ scroll: document.documentElement.scrollWidth }); document.body.append(probe); }</script></body></html>`);
  const got = await chrome.probe(`file://${file}`, 390);
  assert.ok(got.scroll <= 390, `scrollWidth ${got.scroll}px`);
});
