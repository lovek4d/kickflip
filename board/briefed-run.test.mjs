// [One line is an agent's whole run, from its brief to its end](../docs/adr/2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md)
// A run's row starts as the orchestrator writes its brief: briefing, briefed, working, then as it ended, one row, from
// stored fields. Its notes link opens the brief until its agent has notes of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';
import { abandonPlanner } from './runs.mjs';
import { readRun } from './run-read.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const at = (minute) => `2026-12-25T09:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

const TOPIC = { key: 'w/A1', since: at(3) };
const HELD = { until: at(50) };
const owed = (kind, more = {}) => ({ kind, at: at(1), tap: true, ...more });
const written = (kind, more = {}) => owed(kind, { brief: { heading: `Brief for ${kind} round 1`, text: 'Cover the footer.', at: at(4), ...more } });
// The task's thread as the page has it.
const threadWith = ({ briefs = undefined,item = {}, agents = {}, lines = [], ...more }) => buildBoard({ now: NOW, owner: {}, events: [], delivered: {}, threads: { 'w/A1': lines }, ...more,
  files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), lane: 'todo', phase: 'discussing', briefs, ...item }] } }] }).threadViews['w/A1'];
// Its run rows, each {cls, words, pulses, notes: its link}.
const rowsOf = (thread) => [...ui.threadMessages(thread).matchAll(/<div class="msg status-line (run-row[^"]*)">(.*?)<\/div>/gs)]
  .map(([, cls, inner]) => ({ cls, words: textOf(inner), pulses: inner.includes('it-pulse'), notes: /href="([^"]*)"/.exec(inner)?.[1] ?? null }));
const rows = (snapshot) => rowsOf(threadWith(snapshot));
const stateOf = (words) => words.replace(/ · notes.*| · \d+:\d\d [ap]m$/, '');

test('an owed brief has no line until the orchestrator is on its task, then reads briefing, pulsing, with no notes link', () => {
  assert.deepEqual(rows({ briefs: [owed('grill')] }), []);
  assert.deepEqual(rows({ briefs: [owed('grill')], topic: { key: 'w/B2', since: at(3) } }), []);
  assert.deepEqual(rows({ briefs: [owed('grill')], topic: TOPIC }), [
    { cls: 'run-row briefing planner', words: `Grill · briefing · ${ui.time(at(3))}`, pulses: true, notes: null }]);
});

test('a written brief reads briefed, still, its notes link on the brief, on its topic or off it', () => {
  for (const topic of [undefined, TOPIC]) {
    assert.deepEqual(rows({ briefs: [written('prototype')], topic }), [
      { cls: 'run-row briefed planner', words: `Claude Sonnet prototype · briefed · notes · ${ui.time(at(4))}`, pulses: false, notes: `notes.html?run=${encodeURIComponent(at(4))}` }]);
  }
});

test('a brief that waits out a pause says when its agent starts, grey; one with no known end, that it starts when the pause ends', () => {
  const [held] = rows({ briefs: [written('grill')], plannersHeld: HELD });
  assert.deepEqual([held.cls, stateOf(held.words), held.pulses], ['run-row briefed held planner', `Claude Sonnet grill · briefed · starts at ${ui.time(at(50))}`, false]);
  assert.equal(stateOf(rows({ briefs: [written('grill')], plannersHeld: { until: null } })[0].words), 'Claude Sonnet grill · briefed · starts when the pause ends');
  assert.equal(stateOf(rows({ briefs: [owed('grill')], topic: TOPIC, plannersHeld: HELD })[0].words), 'Grill · briefing', 'a brief being written waits for nothing');
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test("each kind names the model Hub settings' Agents gives it: on Auto its brief's, none before it is written, else the fixed one; and the owner's skill, which nobody briefs, has no line", () => {
  for (const kind of ['grill', 'prototype', 'reader']) {
    const line = (brief, agentModel) => stateOf(rows({ briefs: [brief], topic: TOPIC, agentModel })[0].words);
    assert.equal(line(owed(kind), 'auto'), `${kind[0].toUpperCase()}${kind.slice(1)} · briefing`);
    assert.equal(line(written(kind), 'auto'), `Claude Sonnet ${kind} · briefed`);
    assert.equal(line(written(kind, { model: 'opus' }), 'auto'), `Claude Opus ${kind} · briefed`);
    assert.equal(line(owed(kind), 'opus'), `Claude Opus ${kind} · briefing`);
    assert.equal(line(written(kind, { model: 'opus' }), 'sonnet'), `Claude Sonnet ${kind} · briefed`);
  }
  assert.deepEqual(rows({ briefs: [{ ...written('reader'), skill: 'tdd' }], topic: TOPIC }), []);
  assert.deepEqual(rows({ briefs: [owed('grill', { stopped: true })], topic: TOPIC }), [], 'one a stop gave back may be answered in the thread instead');
});

test('a record opened and not launched reads briefed; its agent up, the same one row reads working and counts', () => {
  const record = { kind: 'grill', model: 'opus', started: at(5), dispatched: 'hub', brief: written('grill') };
  const opened = rows({ agents: { main: record }, plannersHeld: HELD });
  assert.deepEqual(opened.map((r) => [r.cls, stateOf(r.words)]), [['run-row briefed held planner', `Claude Opus grill · briefed · starts at ${ui.time(at(50))}`]]);
  const up = rows({ agents: { main: { ...record, session: { id: 's1', pid: 1, log: 'x.log', at: at(5) } } }, plannersHeld: HELD });
  assert.deepEqual(up.map((r) => [r.cls, stateOf(r.words), r.pulses]), [['run-row running planner', 'Claude Opus grill · working (25m)', true]]);
});

test('a message between the brief and the start draws above the one row, last in the thread, and nothing reads started', () => {
  const lines = [{ ts: at(6), who: 'claude', text: 'Mid' }];
  const last = (snapshot) => { const html = ui.threadMessages(threadWith({ lines, ...snapshot })); assert.doesNotMatch(textOf(html), /started/); return textOf(html).split('Mid')[1]; };
  assert.match(last({ briefs: [written('grill')] }), /Claude Sonnet grill · briefed/);
  assert.match(last({ agents: { main: { kind: 'grill', model: 'opus', started: at(8), session: { id: 's' } } } }), /Claude Opus grill · working/);
});

test('a Done task has no brief line, whatever its item still holds', () => {
  assert.deepEqual(rows({ briefs: [written('grill')], item: { lane: 'done', phase: 'merged', closed_at: at(9) } }), []);
});

test("while the brief is written the task's status line reads briefing and what, picked up or not, and once it is written neither briefing nor thinking", () => {
  const status = (snapshot) => {
    const it = buildBoard({ now: NOW, owner: {}, events: [], delivered: {}, threads: {}, ...snapshot,
      files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), lane: 'todo', phase: 'discussing', briefs: snapshot.briefs }] } }] }).items[0];
    return textOf(ui.workLines(it));
  };
  for (const topic of [TOPIC, undefined]) {
    assert.match(status({ briefs: [owed('grill')], topic }), /briefing grill…/);
    assert.doesNotMatch(status({ briefs: [owed('grill')], topic }), /thinking/);
  }
  assert.doesNotMatch(status({ briefs: [written('grill')] }), /thinking|working|briefing/);
});

// A board of one task on disk.
function world({ item = {}, records = {} } = {}) {
  const site = tempDir('briefed-');
  const data = (...p) => path.join(site, 'data', ...p);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  write(path.join(site, 'board.json'), { items: 'data/items.json', slug: 'w' });
  write(data('items.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing', ...item }] });
  for (const [name, record] of Object.entries(records)) write(data('agents', `${name}.json`), record);
  return { site, record: (name) => JSON.parse(fs.readFileSync(data('agents', `${name}.json`), 'utf8')),
    lines: () => fs.readFileSync(data('threads', 'w__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
}

test('an agent that could not start turns its own row red with why, in place of a line of its own, the whole error in its notes', async () => {
  const w = world({ records: { A1: { label: 'Builder', kind: 'grill', model: 'opus', started: at(5), dispatched: 'hub', brief: written('grill') } } });
  await abandonPlanner(w.site, 'w/A1', ['planner-failed', { kind: 'grill', error: 'spawn claude ENOENT\n  at spawn' }]);
  const thread = threadWith({ agents: { main: w.record('A1') }, lines: w.lines() });
  assert.deepEqual(rowsOf(thread).map((r) => [r.cls, stateOf(r.words)]), [['run-row failed fault planner', "Claude Opus grill · couldn't start: spawn claude ENOENT"]]);
  assert.doesNotMatch(textOf(ui.threadMessages(thread)), /Couldn't start the grill/);
  assert.match(textOf(ui.runLines(ui.runsOf(thread)[0].lines, {})), /Couldn't start the grill: spawn claude ENOENT.* at spawn/);
  const died = { ts: at(8), who: 'claude', kind: 'hub', line: 'planner-ended', run: at(5), text: 'Grill ended after 3 m: it crashed' };
  assert.equal(stateOf(rows({ agents: { main: { kind: 'grill', model: 'opus', started: at(5), done: at(8), session: { id: 's' } } }, lines: [died] })[0].words), 'Claude Opus grill · failed', 'one that ran and died reads failed');
});

test("the notes of a run open the brief from the brief's time, before its record opens and after, until its agent is told it", async () => {
  const told = [{ id: 1, from: 'brief', text: 'Cover the footer.', at: at(4), line: 0, read: at(4) }];
  const before = world({ item: { briefs: [owed('prototype'), written('grill')] } });
  assert.deepEqual(await readRun(before.site, 'w/A1', at(4)), { notes: null, told, activity: null, activityGone: false });
  assert.equal(await readRun(before.site, 'w/A1', at(9)), null);
  const opened = world({ records: { A1: { label: 'Builder', kind: 'grill', started: at(5), dispatched: 'hub', brief: written('grill') } } });
  for (const run of [at(4), at(5)]) assert.deepEqual((await readRun(opened.site, 'w/A1', run)).told, told, run);
});

test("a sheet opened on the brief finds the run its agent opened: the run's lines name the brief they came from", () => {
  const thread = threadWith({ agents: { main: { kind: 'grill', model: 'opus', started: at(5), session: { id: 's' }, brief: written('grill') } } });
  const runs = (msgs) => Array.from(ui.runsOf(msgs), (r) => [r.run, r.briefedAt, r.state]);
  assert.deepEqual(runs(thread), [[at(5), at(4), 'running']]);
  assert.deepEqual(runs(threadWith({ briefs: [written('grill')] })), [[at(4), at(4), 'briefed']]);
});

test("the orchestrator's own request reads as a quiet line, and the owner's tap keeps its blue one", () => {
  const line = { ts: at(4), who: 'claude', command: 'prototype', text: 'Prototype requested', actor: { role: 'orchestrator' } };
  const [asked] = threadWith({ lines: [line] });
  assert.deepEqual([asked.tone, asked.mark], ['grey', 'Prototype requested']);
  const [tapped] = threadWith({ events: [{ id: 'e1', ts: at(4), kind: 'prototype-request', data: { key: 'w/A1', text: '' } }] });
  assert.equal(tapped.text, 'Prototype requested');
  assert.match(ui.threadMessages([{ ...tapped, tone: 'blue' }]), /tone-blue/);
});
