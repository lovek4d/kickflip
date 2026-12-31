// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The page's half of the logs a page holds (public/ui-live-logs.js): what it asks of each, and how an answer joins its copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ Buffer });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-patch.js', 'ui-try.js', 'ui-snapshot.js', 'ui-live-logs.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));

/** @returns {any} */
const card = (key, lane = 'progress', more = {}) => ({ key, kind: 'work', lane, title: key, ...more });
const steps = (from, to) => Array.from({ length: to - from }, (_, i) => ({ id: `0:${from + i}:0`, text: `s${from + i}` }));
const run = (more = {}) => ({ notes: null, told: [], logs: 1, live: true, ...more });
const answerOf = (more) => ({ runs: [], builds: [], scripts: [], ...more });
const asked = (board, kept) => plain(ui.logAsks(board, kept)).flat().map(({ row, key, held }) => [row, key, held]);

test('the page asks for a log it lacks, one that still grew at its last read and one that went on since, and for none of a task off the active lanes', () => {
  const kept = ui.keptMaps({ runs: { 'w/A': { r1: run(), old: run({ live: false }), none: run({ logs: 0, live: false }) }, 'w/D': { r1: run() } }, threads: { 'w/A': [{ script: { log: 's.log', state: 'running' } }] } });
  const board = { main: null, items: [card('w/A', 'progress', { try: { script: true, changes: true, state: 'running', since: 'b1' } }), card('w/D', 'done')] };
  assert.deepEqual(asked(board, kept), [['runs', 'w/A', ['w/A', 'r1', null]], ['runs', 'w/A', ['w/A', 'old', null]], ['builds', 'w/A', ['w/A', null, null, true]], ['scripts', 'w/A', ['s.log', null, true]]]);

  const [asks] = ui.logAsks(board, kept);
  const output = { text: 'a\nb', start: 0, line: 2, size: 3 };
  ui.takeLogs(kept, asks, answerOf({ runs: [{ at: '0:9', steps: steps(0, 1), whole: true, logs: 1, live: true }, { at: '0:9', steps: [], whole: true, logs: 1, live: false }], builds: [{ ...output, started: 5 }], scripts: [output] }), { now: 1 });
  assert.deepEqual(asked(board, kept), [['runs', 'w/A', ['w/A', 'r1', '0:9']], ['builds', 'w/A', ['w/A', 2, 5, true]], ['scripts', 'w/A', ['s.log', 2, true]]], 'what still grows, from where the copy ends');

  // Each ended since: read once more, and no more after that.
  kept.runs.set('w/A', { r1: run({ live: false }), old: run({ live: false, logs: 2 }) });
  kept.threads.set('w/A', [{ script: { log: 's.log', state: 'done' } }]);
  board.items[0].try.state = 'failed';
  const [last] = ui.logAsks(board, kept);
  assert.equal(last.length, 4);
  ui.takeLogs(kept, last, answerOf({ runs: [{ at: '0:9', steps: [], logs: 1, live: false }, { at: '1:3', steps: steps(9, 10), logs: 2, live: false }], builds: [{ ...output, started: 5 }], scripts: [output] }), { now: 2 });
  assert.deepEqual(asked(board, kept), []);
});

test('steps join the copy’s, a whole answer replaces them, and the newest 200 stay unless the reader is scrolled up in them', () => {
  const kept = ui.keptMaps({ runs: { 'w/A': { r1: run() } } });
  const board = { main: null, items: [card('w/A')] };
  const takes = (more, how) => { const [asks] = ui.logAsks(board, kept); return plain(ui.takeLogs(kept, asks, answerOf({ runs: [{ logs: 1, live: true, ...more }] }), { now: 1, ...how })); };
  const held = () => { const { steps: s, more, at } = kept.activity.get('w/A').r1; return [s[0].text, s.at(-1).text, s.length, more, at]; };
  assert.deepEqual(takes({ at: '0:150', steps: steps(0, 150), whole: true }), { activity: ['w/A'], outputs: [] });
  takes({ at: '0:190', steps: steps(150, 190), whole: false });
  assert.deepEqual(held(), ['s0', 's189', 190, false, '0:190']);
  assert.deepEqual(takes({ at: '0:190', steps: [], whole: false }).activity, [], 'an answer that brings nothing redraws nothing');
  takes({ at: '0:210', steps: steps(190, 210), whole: false }, { readBack: () => true });
  assert.deepEqual(held(), ['s0', 's209', 210, false, '0:210'], 'scrolled up, all of it stays');
  takes({ at: '0:220', steps: steps(210, 220), whole: false });
  assert.deepEqual(held(), ['s20', 's219', 200, true, '0:220']);
  takes({ at: '0:900', steps: steps(700, 900), whole: true });
  assert.deepEqual(held(), ['s700', 's899', 200, true, '0:900'], 'more came than one answer holds');
  takes({ gone: true, live: false });
  assert.equal(kept.activity.get('w/A').r1.steps.length, 200, 'a log that expired leaves the copy as it was');

  const first = kept.activity.get('w/A').r1;
  assert.equal(ui.stepsAbove(first, 's0', { activity: steps(500, 700), more: true }), null, 'steps before another place are not these');
  assert.equal(ui.stepsAbove(first, first.steps[0].id, { activity: steps(500, 700), more: true }).steps.length, 400);
});

test('an output goes on from its copy’s last line, half written or not, and its newest 64 KiB stays, in whole lines', () => {
  const kept = ui.keptMaps({ threads: { 'w/A': [{ script: { log: 's.log', state: 'running' } }] } });
  const board = { main: null, items: [card('w/A')] };
  // The log as the host has it, answered as shared/run-log.mjs readTail does.
  let log = Buffer.from('');
  const takes = (more, how) => {
    log = Buffer.concat([log, Buffer.from(more)]);
    const [asks] = ui.logAsks(board, kept);
    const start = asks[0].held[1] ?? 0;
    return plain(ui.takeLogs(kept, asks, answerOf({ scripts: [{ text: log.subarray(start).toString(), start, line: log.lastIndexOf(10) + 1, size: log.length }] }), { now: 1, ...how }));
  };
  const held = () => kept.outputs.get('w/A').scripts['s.log'];
  takes('één\nhal');
  assert.deepEqual(takes(''), { activity: [], outputs: [] });
  takes('f\nthree\n');
  assert.equal(held().text, 'één\nhalf\nthree\n');
  const lines = Array.from({ length: 9000 }, (_, i) => `é ${i}\n`).join('');
  takes(lines, { readBack: () => true });
  assert.equal(held().start, 0, 'scrolled up, all of it stays');
  takes('last\n');
  const { text, start } = held();
  assert.ok(Buffer.byteLength(text) <= 64 * 1024 && Buffer.byteLength(text) > 63 * 1024);
  assert.equal(text, log.subarray(start).toString(), 'start is the byte its text begins at');
  assert.equal(log[start - 1], 10, 'a whole line');

  const longer = ui.outputAbove(held(), start, { text: log.subarray(0, start).toString(), start: 0 });
  assert.equal(longer.text, log.toString());
  assert.equal(ui.outputAbove(held(), 3, { text: '', start: 0 }), null);
});

test('a build started again replaces the last one’s output, and one with no output yet has an empty copy', () => {
  const kept = ui.keptMaps();
  const task = card('w/A', 'review', { try: { script: true, changes: true, state: 'running', since: 'b1' } });
  const board = { main: null, items: [task] };
  const takes = (build) => { const [asks] = ui.logAsks(board, kept); ui.takeLogs(kept, asks, answerOf({ builds: [build] }), { now: 1 }); return kept.outputs.get('w/A').build; };
  takes({ text: 'one\n', start: 0, line: 4, size: 4, times: [1], started: 5, last: 6, now: 7 });
  assert.deepEqual(plain(takes({ text: 'two\n', start: 4, line: 8, size: 8, times: [2], started: 5, last: 7, now: 8 })), { text: 'one\ntwo\n', start: 0, line: 8, size: 8, times: [1, 2], started: 5, last: 7, now: 8, live: true, readAt: 1, since: 'b1' });
  task.try = { ...task.try, since: 'b2' };
  assert.deepEqual(plain(ui.logAsks(board, kept))[0][0].held, ['w/A', null, null, true]);
  assert.deepEqual([takes(null).text, kept.outputs.get('w/A').build.since], ['', 'b2']);
});

test('the saved copy holds a task’s logs while it is active, cut to their caps, and never main’s output', () => {
  const kept = ui.keptMaps({ runs: { 'w/A': { r1: run() } } });
  kept.activity.set('w/A', { r1: { at: '0:300', steps: steps(0, 300), more: false, live: true, logs: 1 } });
  kept.outputs.set('w/A', { build: { text: 'x'.repeat(99) + `\n${'y'.repeat(99)}\n`.repeat(700), start: 0 } });
  kept.outputs.set('main', { build: { text: 'main', start: 0 } });
  const saved = (lane) => plain(ui.copyOf({ version: 1, items: [card('w/A', lane)] }, kept, { shape: '1', savedAt: 'now' }));
  const copy = saved('progress');
  assert.deepEqual([copy.activity['w/A'].r1.steps.length, copy.activity['w/A'].r1.more, Object.keys(copy.outputs)], [200, true, ['w/A']]);
  assert.ok(copy.outputs['w/A'].build.text.length <= 64 * 1024);
  const closed = ui.keptMaps(copy);
  ui.dropUnkept(closed, [card('w/A', 'done')]);
  assert.deepEqual([closed.runs.size, closed.activity.size, closed.outputs.size], [0, 0, 0], 'a closed task’s runs leave the device with it');
});
