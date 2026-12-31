// [A task's live lines run red, its own work, its agents, then thinking…](../docs/adr/2026-12-30-2310-a-tasks-live-lines-run-red-work-agents-thinking.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';
import { needsAnswer } from './needs.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-30T09:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const TOPIC = { key: 'w/A1', since: at(20) };
const build = { kind: 'claude', model: 'opus', started: at(4) };
const worked = { ts: at(5), who: 'claude', kind: 'status', phase: 'building', text: 'Working: the header', run: at(4) };
const beside = (kind, started, more = {}) => ({ kind, model: 'opus', started, beside: true, ...more });
const paused = (kind, started, minute, more = {}) => beside(kind, started, { done: at(minute), pause: { cause: 'usage', at: at(minute), paused: at(minute) }, ...more });
const brief = (kind, minute, more = {}) => ({ kind, at: at(minute), tap: true, brief: { heading: `Brief for ${kind}`, text: 'Cover it.', at: at(minute + 1) }, ...more });

// The built task A1, building unless item says otherwise.
/** @param {any} [options] */
function built({ item = {}, agents = { main: build }, lines = [worked], ...more } = {}) {
  const board = buildBoard({ now: NOW, owner: {}, events: [], delivered: {}, threads: { 'w/A1': lines }, ...more,
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), lane: 'progress', phase: 'ready', ...item }] } }] });
  return { board, it: board.items.find((i) => i.key === 'w/A1') };
}
const text = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
// The task's live lines as the card draws them: each one's words, with no age, its class and whether it has a dot.
const linesOf = (it) => [...ui.workLines(it).matchAll(/<div class="line3 sub([^"]*)"[^>]*>([\s\S]*?)<\/div>/g)]
  .map(([, cls, inner]) => ({ words: text(inner).replace(/ \(\d+[mhd]( \d+[mh])?\)$/, ''), cls: cls.trim(), dot: inner.includes('it-pulse') }));
const words = (it) => linesOf(it).map((l) => l.words);
// Task A1 still under discussion, with no build and no status line.
/** @param {any} [options] */
const todo =({ item = {}, ...more } = {}) => built({ agents: {}, lines: [], ...more, item: { lane: 'todo', phase: 'discussing', ...item } });

test("a building task whose message is being answered shows both, its work first and thinking… last, and the sidebar still reads working", () => {
  const { board, it } = built({ topic: TOPIC });
  assert.deepEqual(words(it), ['Working · the header', 'thinking…']);
  assert.equal(needsAnswer({ items: board.items, boardAsks: [], needs: [], actionNeeded: 0, needsSummary: '' }).building, true);
});

test('with nothing else on the task, thinking… is its only line', () => {
  const { it } = todo({ topic: TOPIC });
  assert.deepEqual(words(it), ['thinking…']);
});

test("a refused tap comes above the task's work and thinking…", () => {
  const { it } = built({ topic: TOPIC });
  it.refusals = [{ sendId: 's1', words: 'Not merged: a check failed' }];
  assert.deepEqual(words(it), ['Not merged: a check failed', 'Working · the header', 'thinking…']);
});

test("red lines, the task's own work, the other agents oldest first, the owner step's check and the ETA, then thinking…", () => {
  const { it } = built({ topic: TOPIC, agents: { main: { ...build, eta: at(50) }, 'reader-2': beside('reader', at(12)), 'prototype-1': beside('prototype', at(8)) } });
  it.action = { kind: 'steps', url: 'x', label: 'Do it', check: { words: 'the site answers' } };
  it.refusals = [{ sendId: 's1', words: 'Refused' }];
  const said = words(it);
  assert.deepEqual(said.slice(0, 4), ['Refused', 'Working · the header', 'prototyping…', 'reading…']);
  assert.equal(said[4], 'Checks: the site answers');
  assert.match(said[5], /^ETA/);
  assert.equal(said.at(-1), 'thinking…');
  assert.equal(said.length, 7);
});

test('a check that cannot run and a failed release are red, so they lead', () => {
  const { it } = built({ topic: TOPIC });
  it.action = { kind: 'steps', url: 'x', label: 'Do it', check: { broken: 'no such file' } };
  it.release = { state: 'failed', version: '1.0.0', url: null, failure: null, since: at(9) };
  assert.deepEqual(words(it), ['release v1.0.0 failed', "Check can't run: no such file", 'Working · the header', 'thinking…']);
});

test('a paused reader and a brief held by a pause each show in grey, with no dot', () => {
  const { it } = built({ item: { briefs: [brief('prototype', 10)] }, agents: { main: build, 'reader-1': paused('reader', at(6), 8) }, plannersHeld: { until: null } });
  const grey = linesOf(it).slice(1);
  assert.deepEqual(grey.map((l) => l.words), ['reader paused: usage limit', 'prototype starts when the pause ends']);
  for (const line of grey) assert.deepEqual([line.cls, line.dot], ['agent waiting-gray', false], line.words);
});

test('a pause with a known end says when a briefed agent starts, a task on Force run reads its own, and the owner’s skill is named by its /name', () => {
  const held = { until: at(50) };
  assert.deepEqual(words(built({ item: { briefs: [brief('grill', 10)] }, plannersHeld: held }).it).slice(1), [`grill starts at ${ui.time(at(50))}`]);
  assert.deepEqual(words(built({ item: { briefs: [brief('reader', 10, { skill: 'tdd' })] }, plannersHeld: held }).it).slice(1), [`/tdd starts at ${ui.time(at(50))}`]);
  const forced = built({ item: { briefs: [brief('grill', 10)], force_run: at(2) }, plannersHeld: held, forced: { plannersHeld: null } }).it;
  assert.ok(forced.forcedAt, 'the task is on Force run');
  assert.ok(words(forced).includes('grill waiting to start'));
});

test('a briefed agent behind another of its kind waits to start, and one blocked reads why', () => {
  const agents = { main: build, 'reader-1': beside('reader', at(6)), 'prototype-1': paused('prototype', at(7), 9, { pause: { cause: 'held', at: at(9), paused: at(9) } }) };
  assert.deepEqual(words(built({ item: { briefs: [brief('reader', 10)] }, agents }).it).slice(1), ['reading…', 'prototype paused: blocked', 'reader waiting to start']);
});

test("the task's own paused planner has a grey line, ahead of the agents beside it", () => {
  const { it } = todo({ agents: { main: paused('grill', at(6), 9, { beside: undefined }), 'reader-1': beside('reader', at(25)) } });
  assert.deepEqual(words(it), ['grill paused: usage limit', 'reading…']);
});

test("the task's own planner whose launch a pause holds reads when it starts, not grilling…", () => {
  const agents = { main: { kind: 'grill', model: 'opus', started: at(5), dispatched: 'hub', brief: brief('grill', 3) } };
  const { it } = todo({ agents, plannersHeld: { until: null } });
  assert.deepEqual(linesOf(it).map((l) => [l.words, l.cls]), [['grill starts when the pause ends', 'agent waiting-gray']]);
});

test('a wait on the orchestrator stays the task’s own line, above its agents, until thinking… takes its place at the end', () => {
  const waiting = { kind: 'reply', since: at(9) };
  const { it } = built({ agents: { main: { ...build, done: at(9) }, 'reader-1': beside('reader', at(12)) }, lines: [] });
  Object.assign(it, { builder: null, verifying: null, landLine: null, waits: [waiting], working: false });
  assert.deepEqual(words(it), ['waiting for orchestrator', 'reading…']);
  Object.assign(it, { working: true, workingSince: at(20) });
  assert.deepEqual(words(it), ['reading…', 'thinking…']);
});

test("while the task's own brief is being written its line reads briefing, with no thinking… under it", () => {
  const { it } = todo({ topic: TOPIC, item: { briefs: [{ kind: 'grill', at: at(1), tap: true }] } });
  assert.deepEqual(words(it), ['briefing grill…']);
});

test('a Done task has no waiting or paused line', () => {
  const { it } = built({ item: { lane: 'done', phase: 'merged', closed_at: at(20), briefs: [brief('grill', 10)] }, agents: { 'reader-1': paused('reader', at(6), 8) }, lines: [] });
  assert.doesNotMatch(words(it).join(' '), /paused|starts|waiting to start/);
});
