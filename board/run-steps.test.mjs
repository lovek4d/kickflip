// [One line runs from an agent's brief to its merge](../docs/adr/2026-12-26-0430-one-line-runs-from-an-agents-brief-to-its-merge.md)
// A run's row goes on through verifying to merged and says its step, what holds it reads paused, and the board's row in
// the sidebar reads working from the same place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';
import { needsAnswer } from './needs.mjs';
import { stageOf } from './run-steps.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-26T02:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

const open = { kind: 'claude', model: 'opus', started: at(4) };
const finished = { ...open, done: at(9), handed_back: at(9) };
const verified = { ...finished, verified: { at: at(10) } };
const line = (minute, phase, text, more = {}) => ({ ts: at(minute), who: 'claude', kind: 'status', phase, text, run: at(4), ...more });
const worked = [line(5, 'building', 'Working: writing the test')];
const land = (state, more = {}) => ({ state, since: at(10), ...more });

const text = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
// The words of the task's one run row with no age, whether it draws under a message newer than its lines, its class, the
// task's live line, and whether the board's row in the sidebar reads working.
/** @param {any} item @param {any} agents @param {any[]} [lines] @param {any} [snapshot] */
function shown(item, agents, lines = worked, snapshot = {}) {
  const card = { id: 'A1', title: 'One', created: at(0), phase: 'ready', lane: 'progress', ...item };
  const later = { ts: at(25), who: 'claude', text: 'Said later' };
  const built = buildBoard({ now: NOW, owner: {}, events: [], threads: { 'w/A1': [...lines, later] }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [card] } }], ...snapshot });
  const it = built.items.find((i) => i.key === 'w/A1');
  const thread = ui.threadMessages(built.threadViews['w/A1']);
  const rows = [...thread.matchAll(/<div class="([^"]*\brun-row\b[^"]*)"[\s\S]*?<span class="run-state">([\s\S]*?)<\/span>(?: ·|<)/g)];
  assert.equal(rows.length, 1, 'one line for the run');
  return { row: text(rows[0][2]).replace(/ \(\w+( \w+)?\)$/, ''), tone: rows[0][1], last: rows[0].index > thread.indexOf('Said later'), whole: text(rows[0].input.slice(rows[0].index)), line: text(/<div class="line3[\s\S]*?<\/div>/.exec(ui.workLines(it))?.[0] ?? ''),
    building: needsAnswer({ items: built.items, boardAsks: [], needs: [], actionNeeded: 0, needsSummary: '' }).building };
}
const row = (...args) => shown(.../** @type {[any, any]} */ (args)).row;

test('a stored phase reads as its stage', () => {
  assert.deepEqual(['reading', 'building', 'testing', 'checking', 'landing'].map((phase) => stageOf({ phase })), ['reading', 'working', 'working', 'working', 'verifying']);
  assert.equal(stageOf({ phase: 'checking', test: 'start' }), 'verifying', "the board's quick check");
  assert.equal(stageOf({}), null);
});

test("a build's row goes on through each step of verifying, the live line and the sidebar with it", () => {
  const steps = [
    ['the quick check', land('checking', { check: { at: at(10) } }), finished, [], 'verifying · quick check'],
    ['its place in line', land('landing', { run: { pid: process.pid } }), verified,
      [{ ts: at(11), who: 'claude', kind: 'hub', line: 'test-waiting', run: at(4), pid: process.pid, waitFor: '2nd in line', text: 'Waiting to test · 2nd in line' }], 'verifying · waiting to test · 2nd in line'],
    ['the full tests with their counts', land('landing', { run: { pid: process.pid } }), verified,
      [line(12, 'landing', 'Verifying: 40 of 90 files, 0 failing', { live: true, test: 'update' })], 'verifying · full tests · 40 of 90 files, 0 failing'],
    ['the merge after its tests', land('landing', { run: { pid: process.pid } }), verified,
      [line(12, 'landing', 'Verifying: 90 passed', { test: 'end', failed: 0 })], 'verifying · merging'],
  ];
  for (const [name, state, main, lines, says] of /** @type {any[]} */ (steps)) {
    const it = shown({ land: state }, { main }, [...worked, ...lines]);
    assert.equal(it.row, says, name);
    assert.equal(it.building, true, `${name}: the sidebar reads working`);
    assert.equal(it.last, true, `${name}: the row draws last`);
    assert.ok(it.line.toLowerCase().startsWith(says), `${name}: the live line reads ${it.line}`);
  }
});

test("a finished build at the orchestrator's check is verifying", () => {
  const it = shown({}, { main: { ...finished, calls: [{ at: at(8), text: 'Kept it' }] } });
  assert.deepEqual([it.row, it.building], ["verifying · the orchestrator's check", true]);
  assert.match(it.line, /^Verifying · the orchestrator's check/);
});

test('a verifying run keeps the name it worked under, and a merged one reads its role, model and level', () => {
  const main = { ...verified, effort: 'high' };
  assert.match(shown({ land: land('checking', { check: { at: at(10) } }) }, { main }).whole, /^Claude Opus agent · verifying · quick check/);
  assert.match(shown({ lane: 'done', closed_at: at(20), land: land('landed', { since: at(20), sha: 'abc' }) }, { main }).whole, /^Builder · merged · Opus high/);
});

test('a merged build reads merged, and one that ended with nothing merged reads finished', () => {
  const merged = shown({ lane: 'done', closed_at: at(20), land: land('landed', { since: at(20), sha: 'abc' }) }, { main: verified });
  assert.deepEqual([merged.row, merged.last, merged.building], ['merged', false, false]);
  assert.match(merged.tone, /\bmerged\b/, 'in purple');
  assert.equal(row({ lane: 'done', closed_at: at(20) }, { main: finished }), 'finished');
});

test('a failed verify is working again once its builder resumes', () => {
  const failed = [...worked, line(12, 'landing', 'Verifying: 89 passed, 1 failed', { test: 'end', failed: 1 })];
  const it = shown({ land: land('fixing', { from: 'land', reason: 'tests failed' }) }, { main: open }, [...failed, line(14, 'building', 'Working: fixing the test')]);
  assert.deepEqual([it.row, it.building], ['working', true]);
  assert.match(it.line, /^Working · fixing the test/);
});

test('a failed merge whose builder a usage pause holds reads paused, with what holds it', () => {
  const rerun = { ...verified, rerun: { at: at(12), from: 'land' } };
  const fixing = { land: land('fixing', { from: 'land', reason: 'tests failed' }) };
  const held = shown(fixing, { main: rerun }, worked, { landHeld: { claude: 'usage limit' } });
  assert.deepEqual([held.row, held.building], ['paused · usage limit', false]);
  assert.match(held.line, /^Builder paused: usage limit/);
  assert.equal(shown(fixing, { main: rerun }).building, true, 'with nothing holding it, the board resumes it');
});

test('a paused build reads paused with its cause and is not working in the sidebar, and its tests go on through a usage pause', () => {
  const paused = shown({}, { main: { ...open, pause: { cause: 'usage', words: 'usage limit', at: at(6), paused: at(7) } } });
  assert.deepEqual([paused.row, paused.last, paused.building], ['paused · usage limit', true, false]);
  const testing = shown({ land: land('landing', { run: { pid: process.pid } }) }, { main: verified }, worked, { landHeld: { claude: 'usage limit' } });
  assert.deepEqual([testing.row, testing.building], ['verifying · full tests', true]);
});

test('a stopped run reads stopped, paused before it or not, and is not working in the sidebar', () => {
  const stopped = { run: 'build', at: at(8), by: 'owner' };
  const pause = { cause: 'usage', words: 'usage limit', at: at(6), paused: at(7) };
  for (const main of [{ ...open, stopped }, { ...open, pause, stopped }, { ...open, kind: 'reader', beside: true, done: at(8), pause, stopped: { ...stopped, run: 'reader' } }]) {
    const it = shown({}, { main });
    assert.deepEqual([it.row, it.building], ['stopped', false]);
  }
});

test('an agent only briefed is not working in the sidebar', () => {
  const planner = { kind: 'grill', started: at(4), unlaunched: true };
  const answer = (agent) => needsAnswer({ items: [{ lane: 'todo', agents: [agent] }], boardAsks: [], needs: [], actionNeeded: 0, needsSummary: '' }).building;
  assert.deepEqual([answer(planner), answer({ ...planner, unlaunched: false })], [false, true]);
});
