// [A builder's line starts at its briefing](../docs/adr/2026-12-26-0930-a-builders-line-starts-at-its-briefing.md)
// Todo's stage words, and a builder's one line in the thread from its briefing until it works, from stored fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { BUILD_REFUSED, buildBoard, withHub } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

const at = (minute) => `2026-12-26T09:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse(at(30));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

const TOPIC = { key: 'w/A1', since: at(5) };
const STAGED = { phase: 'staging', staged_at: at(2) };
const READY = { phase: 'ready', ready_at: at(8) };
const BUILD = { kind: 'claude', model: 'opus', effort: 'high', label: 'Builder', started: at(10), session: { id: 's', pid: 1, log: 'x.log', at: at(10) } };
const readied = (id, minute, more = {}) => ({ id, title: `feat: ${id}`, created: at(0), lane: 'todo', phase: 'ready', ready_at: at(minute), ...more });
const built = (/** @type {Record<string, any>} */ { item = {}, others = [], agents = {}, ...more } = {}) => buildBoard({ now: NOW, owner: {}, events: [], delivered: {}, threads: {}, ...more,
  files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', created: at(0), lane: 'todo', ...item }, ...others] } }] });
const rowsOf = (board, key = 'w/A1') => [...ui.threadMessages(board.threadViews[key], ui.linkContext(board.items, key)).matchAll(/<div class="msg status-line (run-row[^"]*)">(.*?)<\/div>/gs)]
  .map(([, cls, inner]) => ({ cls, words: textOf(inner).replace(/ · \d+:\d\d [ap]m$/i, ''), pulses: inner.includes('it-pulse'), notes: /href="(notes[^"]*)"/.exec(inner)?.[1] ?? null }));
const rows = (snapshot) => rowsOf(built(snapshot));
// The task's stage as its card draws it, and how many dots pulse on the whole card.
function face(board) {
  const it = board.items.find((i) => i.key === 'w/A1');
  const html = ui.workLines(it, {});
  const [, tone, inner] = /<span class="card-phase ph-(\w+)">(.*?)<\/span>(?=<span class="sep">|<\/div>)/s.exec(html) ?? [];
  return { stage: textOf(inner ?? ''), tone, dots: html.split('it-pulse').length - 1, text: textOf(html), lane: it.lane };
}
const stageOf = (snapshot) => { const { stage, tone } = face(built(snapshot)); return [stage, tone]; };

test('each stored phase of Todo reads as its stage', () => {
  const stages = { backlog: 'backlog', discussing: 'discussing', grilling: 'discussing', prototyping: 'discussing', reading: 'discussing' };
  for (const [phase, stage] of Object.entries(stages)) assert.deepEqual(stageOf({ item: { phase } }), [stage, 'quiet'], phase);
  assert.deepEqual(stageOf({ item: STAGED }), ['staged', 'notice']);
  assert.deepEqual(stageOf({ item: READY }), ['ready', 'success']);
});

test("one Start, step by step: staged with no line, briefing, briefed with its place, then working In Progress, one line throughout", () => {
  const others = [readied('B1', 6), readied('B2', 7)];
  const staged = built({ item: STAGED, others });
  assert.deepEqual([face(staged).stage, rowsOf(staged)], ['staged', []]);

  const briefing = built({ item: STAGED, others, topic: TOPIC });
  assert.deepEqual([face(briefing).stage, face(briefing).tone, face(briefing).dots], ['briefing', 'notice', 1], 'one pulsing dot, and no thinking… beside it');
  assert.doesNotMatch(face(briefing).text, /thinking|waiting for orchestrator/);
  assert.deepEqual(rowsOf(briefing), [{ cls: 'run-row briefing', words: 'Builder · briefing', pulses: true, notes: null }]);

  const ready = built({ item: { ...READY, plan: 'a1-notes.md' }, others });
  assert.equal(face(ready).stage, 'ready 3/3');
  assert.deepEqual(rowsOf(ready), [{ cls: 'run-row briefed', words: 'Builder · briefed · 3rd in line · notes', pulses: false, notes: 'notes.html?item=w%2FA1' }]);

  const working = built({ item: { lane: 'progress', phase: 'reading' }, others, agents: { main: BUILD } });
  assert.equal(face(working).lane, 'progress');
  assert.deepEqual(rowsOf(working).map((r) => [r.cls, r.words, r.pulses]), [['run-row running', 'Builder · working (20m) · Opus high · notes · stop', true]]);
});

test('a task put back from briefing, or taken out of ready, has no builder line', () => {
  assert.deepEqual(rows({ item: STAGED }), [], 'left before it was readied');
  for (const topic of [undefined, TOPIC]) assert.deepEqual(rows({ item: { phase: 'discussing' }, topic }), []);
  assert.deepEqual(rows({ item: { lane: 'done', phase: 'closed', closed_at: at(9) }, topic: TOPIC }), []);
});

test('a briefing dates from when the orchestrator took the staged task up, and a briefed line from when it was readied', () => {
  const ts = (snapshot) => built(snapshot).threadViews['w/A1'].at(-1).ts;
  assert.equal(ts({ item: STAGED, topic: TOPIC }), at(5));
  assert.equal(ts({ item: { ...STAGED, staged_at: at(6) }, topic: TOPIC }), at(6), 'staged while it was on the task');
  assert.equal(ts({ item: READY }), at(8));
});

test('a briefed line says what keeps its builder from starting', () => {
  const words = (snapshot) => rows(snapshot)[0].words;
  const dep = { deps: ['w/B1'] };
  assert.equal(words({ item: READY }), 'Builder · briefed · 1st in line');
  assert.equal(words({ item: { ...READY, ...dep }, others: [{ id: 'B1', title: 'feat: B1', created: at(0), lane: 'todo', phase: 'discussing' }] }), 'Builder · briefed · blocked by B1');
  assert.equal(words({ item: { ...READY, blocked_until: 'the release is out' } }), 'Builder · briefed · blocked until the release is out');
  assert.equal(words({ item: { ...READY, stalled: { reason: 'Which one?', at: at(9) } } }), 'Builder · briefed · waiting for you');
  assert.equal(words({ item: READY, threads: { 'w/A1': [{ ts: at(9), who: 'claude', kind: 'hub', line: BUILD_REFUSED, text: "Couldn't start: no worktree" }] } }), 'Builder · briefed · waiting for orchestrator');
  assert.equal(words({ item: READY, hostHold: { cause: 'load', since: at(9), kinds: ['claude'] } }), "Builder · briefed · starts when this Mac isn't busy");
});

test("a pause reads when the builder starts, in grey, and a block before it", () => {
  const [held] = rows({ item: READY, plannersHeld: { until: at(50) } });
  assert.deepEqual([held.cls, held.words, held.pulses], ['run-row briefed held', `Builder · briefed · starts at ${ui.time(at(50))}`, false]);
  assert.equal(rows({ item: READY, plannersHeld: { until: null } })[0].words, 'Builder · briefed · starts when the pause ends');
  assert.equal(rows({ item: STAGED, topic: TOPIC, plannersHeld: { until: null } })[0].cls, 'run-row briefing', 'a briefing waits out no pause');
  const [blocked] = rows({ item: { ...READY, blocked_until: 'the release is out' }, plannersHeld: { until: at(50) } });
  assert.deepEqual([blocked.cls, blocked.words], ['run-row briefed', 'Builder · briefed · blocked until the release is out']);
});

test('a staged task that owes a grill its brief reads briefing grill… alone', () => {
  const board = built({ item: { ...STAGED, briefs: [{ kind: 'grill', at: at(3) }] }, topic: TOPIC });
  assert.deepEqual([face(board).stage, face(board).dots], ['staged', 1]);
  assert.match(face(board).text, /briefing grill…/);
  assert.deepEqual(rowsOf(board).map((r) => r.words), ['Grill · briefing']);
});

test('an orchestrator that is asleep or idle briefs nobody', () => {
  const board = built({ item: STAGED, topic: TOPIC });
  for (const hub of [{ listen: 'asleep' }, { listen: 'listening', busy: false }]) {
    const quiet = withHub(board, hub);
    assert.deepEqual([face(quiet).stage, rowsOf(quiet)], ['staged', []], JSON.stringify(hub));
  }
  assert.equal(face(withHub(board, { listen: 'listening', busy: true })).stage, 'briefing');
});

test("an earlier build's line stays as it ended above the new one's", () => {
  const board = built({ item: READY, agents: { main: { ...BUILD, started: at(3), done: at(4), stopped: true } } });
  assert.deepEqual(rowsOf(board).map((r) => r.words.split(' · ').slice(0, 2).join(' · ')).at(-1), 'Builder · briefed');
});
