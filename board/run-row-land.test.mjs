// [The board says whether a run's row is still running](../docs/adr/2026-12-22-0700-the-board-says-whether-a-runs-row-is-still-running.md)
// A run's row in the thread reads running while its builder works, verifying while its land is under way, and merged or
// finished once both are over, whatever lines a land wrote after the builder finished.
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
const viewOf = (item, agents = { main: finished }, lines = worked) => {
  const card = { id: 'A1', title: 'One', created: at(0), phase: 'ready', lane: 'progress', ...item };
  return buildBoard({ now: NOW, owner: {}, events: [], threads: { 'w/A1': lines }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [card] } }] }).threadViews['w/A1'];
};
/** @param {object} item @param {any} [agents] @param {any[]} [lines] */
const states = (item, agents, lines) => Array.from(ui.runsOf(viewOf(item, agents, lines)), (r) => r.state);

test("a landed task's newest row reads merged, and one that merged nothing finished", () => {
  assert.deepEqual(states({ lane: 'done', closed_at: at(20), land: land('landed', { sha: 'abc' }) }), ['merged']);
  assert.deepEqual(states({ lane: 'done', closed_at: at(20) }), ['finished'], 'a task closed with no land kept');
  const said = { ts: at(11), who: 'claude', text: 'Verified.' };
  const resumed = line(12, 'landing', 'Landing: rebasing onto main and landing', { resume: { from: 'landing', notes_from: null } });
  assert.deepEqual(states({ lane: 'done', closed_at: at(20), land: land('landed', { sha: 'abc' }) }, { main: finished }, [...worked, said, resumed]), ['finished', 'merged'], "a land's own row");
  assert.deepEqual(states({ lane: 'done', closed_at: at(20), land: land('landed') }), ['finished'], 'a land with nothing to merge');
});

test('a failed or stopped land reads finished', () => {
  assert.deepEqual(states({ land: land('failed', { reason: 'tests failed' }) }), ['finished']);
  assert.deepEqual(states({ land: land('failed', { reason: 'its run was stopped' }) }), ['finished']);
  assert.deepEqual(states({ land: land('unpushed', { base: 'main', error: 'refused' }) }), ['finished']);
});

test("a build handed back reads verifying, at the orchestrator's check", () => {
  assert.deepEqual(states({}, { main: { ...finished, handed_back: at(9) } }), ['verifying']);
});

test('a land still running reads verifying', () => {
  assert.deepEqual(states({ land: land('landing', { run: { pid: 1 } }) }), ['verifying']);
});

test('a land waiting its turn reads verifying', () => {
  const waiting = { ts: at(11), who: 'claude', kind: 'hub', line: 'land-waiting', run: at(4), text: 'Waiting for B1 to land', waitFor: 'w/B1' };
  assert.deepEqual(states({ land: land('landing', { run: { pid: 1 } }) }, { main: finished }, [...worked, waiting]), ['verifying']);
  assert.deepEqual(states({ land: land('verified') }), ['verifying'], 'verified, waiting for the land pass');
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
  assert.deepEqual(states({ land: land('landing', { run: { pid: 1 } }) }, { main: finished, 'past-1': old }, [first, ...worked]), ['finished', 'verifying']);
});

// [The owner stops any running agent, and it stays stopped](../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)
const buttons = (html) => [...html.matchAll(/<button type="button" class="link-text run-stop" data-agent-stop="([^"]+)" data-what="(\w+)"(?: data-name="([^"]+)")?>stop<\/button>/g)].map(([, id, what, name]) => [id, what, name]);
/** @param {object} item @param {any} [agents] @param {any[]} [lines] */
const drawn = (item, agents, lines) => ui.threadMessages(viewOf(item, agents, lines));

test("each kind of agent the board launched has the owner's stop on its row while it runs, and none after", () => {
  const session = { session: { id: 's', pid: 5, at: at(5) } };
  const run = { kind: 'claude', model: 'opus', label: 'Builder', dispatched: 'hub', started: at(4), ...session };
  const brief = { kind: 'reader', at: at(3), brief: { at: at(3) } };
  /** @type {[string, any, [string, string | undefined]][]} */
  const kinds = [
    ['main', run, ['build', undefined]],
    ['main', { ...run, session: undefined }, ['start', undefined]],
    ['main', { ...run, label: 'Rebase' }, ['run', undefined]],
    ['lander', { ...run, label: 'Lander' }, ['land', undefined]],
    ['grill-1', { ...run, kind: 'grill' }, ['planner', 'grill']],
    ['prototype-1', { ...run, kind: 'prototype' }, ['planner', 'prototype']],
    ['reader-1', { ...run, kind: 'reader', beside: true, brief }, ['planner', 'reader']],
    ['reader-2', { ...run, kind: 'reader', beside: true, brief: { ...brief, skill: 'teach' } }, ['skill', '/teach']],
    ['tests', { ...run, kind: 'helper', label: 'tests', dispatched: undefined }, ['helper', 'helper tests']],
  ];
  for (const [agent, record, [what, name]] of kinds) {
    assert.deepEqual(buttons(drawn({}, { [agent]: record }, [])), [[at(4), what, name]], `${agent} ${what}`);
    assert.deepEqual(buttons(drawn({}, { [agent]: { ...record, done: at(9) } }, [])), [], `${agent} ended`);
    assert.deepEqual(buttons(drawn({}, { [agent]: { ...record, dispatched: undefined, session: undefined } }, [])), [], `${agent} of a session's own`);
  }
});

test("a land's row names its build's record, and a lander's the lander's own", () => {
  assert.deepEqual(buttons(drawn({ land: land('landing', { run: { pid: 1 } }) })), [[at(4), 'land', undefined]]);
  const lander = { kind: 'claude', model: 'opus', label: 'Lander', started: at(12), session: { id: 's', pid: 5, at: at(12) } };
  assert.deepEqual(buttons(drawn({ land: land('fixing', { from: 'land', reason: 'x' }) }, { main: finished, lander })), [[at(12), 'land', undefined]]);
});

test("a build being verified keeps the stop: its quick check, its wait to test and its full tests, whatever step its row says", () => {
  const verifying = [land('checking', { check: { at: at(9) } }), land('verified'), land('landing', { run: { pid: 1 } })];
  for (const stored of verifying) {
    assert.deepEqual(buttons(drawn({ land: stored })), [[at(4), 'land', undefined]], stored.state);
    const lines = viewOf({ land: stored }).map((m) => (m.run ? { ...m, step: { state: 'verifying', words: 'verifying', since: at(10) } } : m));
    assert.deepEqual(buttons(ui.threadMessages(lines)), [[at(4), 'land', undefined]], `${stored.state}, its row reading its step`);
  }
});

test('a stopped build reads stopped with no stop, though its record is open, and runs again once resumed', () => {
  const { done: _, ...open } = { ...finished, session: { id: 's', pid: 5, at: at(5) } };
  const stopped = { ...open, stopped: { run: 'build', at: at(11), by: 'owner' } };
  assert.deepEqual([states({}, { main: stopped }), buttons(drawn({}, { main: stopped }))], [['stopped'], []]);
  assert.deepEqual([states({}, { main: open }), buttons(drawn({}, { main: open })).length], [['running'], 1]);
});

test('the stop asks first, saying what is lost', () => {
  assert.equal(ui.stopAsk('build'), 'Stop this build? Its work so far stays, and the task waits in In Progress.');
  assert.equal(ui.stopAsk('land'), 'Stop this merge? It ends, and a push already sent stays.');
  assert.equal(ui.stopAsk('planner', 'grill'), 'Stop this grill? It ends where it is, and posts nothing more.');
  assert.match(ui.stopAsk('helper', 'helper tests'), /^Stop helper tests\?/);
});
