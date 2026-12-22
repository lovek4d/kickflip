// [The board says whether a run's row is still running](../docs/adr/2026-12-22-0700-the-board-says-whether-a-runs-row-is-still-running.md)
// A run's row in the thread reads running while its builder works or its land is under way, and finished once both are
// over, whatever lines a land wrote after the builder finished.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-16T02:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

// A build that finished at 9, then the lines its land wrote on the same run.
const finished = { kind: 'claude', model: 'opus', started: at(4), done: at(9) };
const line = (minute, phase, text, more = {}) => ({ ts: at(minute), who: 'claude', kind: 'status', phase, text, run: at(4), ...more });
const worked = [line(5, 'building', 'Writing the test'), line(10, 'landing', 'Landing: rebasing onto main and landing')];
const land = (state, more = {}) => ({ state, since: at(10), ...more });

/** @param {object} item @param {any} [agents] @param {any[]} [lines] */
const states = (item, agents = { main: finished }, lines = worked) => {
  const card = { id: 'A1', title: 'One', created: at(0), phase: 'ready', lane: 'progress', ...item };
  const built = buildBoard({ now: NOW, owner: {}, events: [], threads: { 'w/A1': lines }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [card] } }] });
  return Array.from(ui.runsOf(built.threadViews['w/A1']), (r) => r.state);
};

test("a landed task's rows read finished", () => {
  assert.deepEqual(states({ lane: 'done', closed_at: at(20), land: land('landed', { sha: 'abc' }) }), ['finished']);
  assert.deepEqual(states({ lane: 'done', closed_at: at(20) }), ['finished'], 'a task closed with no land kept');
  const said = { ts: at(11), who: 'claude', text: 'Verified.' };
  const resumed = line(12, 'landing', 'Landing: rebasing onto main and landing', { resume: { from: 'landing', notes_from: null } });
  assert.deepEqual(states({ lane: 'done', closed_at: at(20), land: land('landed') }, { main: finished }, [...worked, said, resumed]), ['finished', 'finished'], "a land's own row");
});

test('a failed or stopped land reads finished', () => {
  assert.deepEqual(states({ land: land('failed', { reason: 'tests failed' }) }), ['finished']);
  assert.deepEqual(states({ land: land('failed', { reason: 'its run was stopped' }) }), ['finished']);
  assert.deepEqual(states({ land: land('unpushed', { base: 'main', error: 'refused' }) }), ['finished']);
});

test('a build handed back reads finished', () => {
  assert.deepEqual(states({}, { main: { ...finished, handed_back: at(9) } }), ['finished']);
});

test('a land still running reads running', () => {
  assert.deepEqual(states({ land: land('landing', { run: { pid: 1 } }) }), ['running']);
});

test('a land waiting its turn reads running', () => {
  const waiting = { ts: at(11), who: 'claude', kind: 'hub', line: 'land-waiting', run: at(4), text: 'Waiting for B1 to land', waitFor: 'w/B1' };
  assert.deepEqual(states({ land: land('landing', { run: { pid: 1 } }) }, { main: finished }, [...worked, waiting]), ['running']);
  assert.deepEqual(states({ land: land('verified') }), ['running'], 'verified, waiting for the land pass');
});

test("a build held for the owner's Merge reads finished", () => {
  assert.deepEqual(states({ land: land('verified'), merge_ready: { at: at(9) } }), ['finished']);
});

test('a build sent back after a failed land reads running while it is fixed', () => {
  const sentBack = land('fixing', { from: 'land', reason: 'tests failed' });
  const { done: _, ...open } = finished;
  assert.deepEqual(states({ land: sentBack }, { main: open }), ['running'], 'its builder works');
  assert.deepEqual(states({ land: sentBack }, { main: { ...finished, rerun: { at: at(10), from: 'land' } } }), ['running'], 'the board is about to resume it');
});

test("a lander's own record keeps its build's row running until it ends", () => {
  const lander = { kind: 'claude', model: 'opus', label: 'Lander', started: at(12) };
  assert.deepEqual(states({ land: land('failed') }, { main: finished, lander }, worked), ['running']);
  assert.deepEqual(states({ land: land('failed') }, { main: finished, lander: { ...lander, done: at(15) } }, worked), ['finished']);
});

test("an older build's row reads finished while the newest build's land is under way", () => {
  const old = { ...finished, started: at(1), done: at(2) };
  const first = { ts: at(1), who: 'claude', kind: 'status', phase: 'building', text: 'First go', run: at(1) };
  assert.deepEqual(states({ land: land('landing', { run: { pid: 1 } }) }, { main: finished, 'past-1': old }, [first, ...worked]), ['finished', 'running']);
});
