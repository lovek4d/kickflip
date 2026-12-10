// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md
// Every auto-mode denial, of any tool, shows as a red line: a headless agent's on its own run's
// row, and the orchestrator's on the card its call named, else the card it was working this turn.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readAudit } from '../shared/audit.mjs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { deniedCard, noteDenial, recordDenial, denialHookSettings } from './denials.mjs';
import { buildBoard, threadOf } from './domain.mjs';
import { hubText, deniedWhat } from './hub-lines.mjs';
import { board, at as homeAt, home, site, write, read, lines, wave } from './board-fixture.mjs';

// The board's item files live under HOME, which the denials read in this process.
let savedHome;
beforeEach(() => { savedHome = process.env.HOME; process.env.HOME = home; });
afterEach(() => { process.env.HOME = savedHome; });

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'permission-denied-hook.mjs');
const stored = (key) => { try { return lines(site('orch', 'data', 'threads', `${key.replace('/', '__')}.jsonl`)); } catch { return []; } };
// A card's lines, and apart from them its records of the calls that named it (cards.mjs appendRecord).
const thread = (key) => stored(key).filter((m) => m.kind !== 'audit');
const records = (key) => stored(key).filter((m) => m.kind === 'audit');
const denied = (tool_name, tool_input, reason = 'Undermining Oversight: rewrites a test file') => ({ hook_event_name: 'PermissionDenied', session_id: 's', tool_name, tool_input, reason });
const items = () => write(homeAt('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }, { id: 'A2', title: 'feat: two', lane: 'todo' }] });

test('a denial names its call in short: the Bash command, or the MCP tool as its board command and flags', () => {
  assert.equal(deniedWhat('Bash', { command: 'sd  old new\n  board/a.test.mjs' }), 'sd old new board/a.test.mjs');
  assert.equal(deniedWhat('mcp__kickflip__item_set', { key: 'w/A1', done: true }), 'item set --done');
  assert.equal(deniedWhat('mcp__kickflip__builder_done', { key: 'w/A1', risk: 'low' }), 'builder done --risk "low"');
  assert.equal(deniedWhat('Bash', { command: 'x'.repeat(80) }), `${'x'.repeat(39)}…`);
  assert.equal(deniedWhat('Edit', { file_path: '/repo/board/a.test.mjs', old_string: 'a', new_string: 'b' }), 'Edit a.test.mjs', 'any other tool by its name and target');
  assert.equal(deniedWhat('WebFetch', { url: 'https://example.com/x', prompt: 'read' }), 'WebFetch https://example.com/x');
  assert.equal(deniedWhat('TodoWrite', { todos: [] }), 'TodoWrite');
  assert.equal(hubText('tool-denied', { tool: 'mcp__kickflip__item_set', input: { key: 'w/A1', done: true }, reason: 'Destructive or Unwanted Actions' }), 'Auto mode denied item set --done: Destructive or Unwanted Actions');
});

test("a headless agent's denial is a red status line on its open run, which folds into its row and never stands as its progress", async () => {
  items();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'bench')).code, 0);
  const record = read(homeAt('waves', 'w', 'agents', 'A1@bench.json'));
  await recordDenial(site('orch'), 'w/A1', 'bench', denied('mcp__kickflip__builder_call', { key: 'w/A1', text: 'Found: x' }));
  const line = thread('w/A1').at(-1);
  assert.deepEqual([line.kind, line.run, line.fault, line.text], ['status', record.started, true, 'Auto mode denied builder call --text "Found: x": Undermining Oversight: rewrites a test file']);
  const msgs = threadOf('w/A1', { lines: thread('w/A1'), agents: { bench: record } });
  const shown = msgs.find((m) => m.fault);
  assert.deepEqual([shown.kind, shown.run, shown.tone], ['status', record.started, 'red']);
  assert.deepEqual(records('w/A1').map((m) => [m.call, m.inputs.agent]), [['permission-denied', 'bench']], 'and a record on the card');
  const progress = (threadLines) => buildBoard({ now: Date.now(), owner: {}, events: [], threads: { 'w/A1': threadLines }, working: {}, delivered: {},
    files: [{ slug: 'w', agents: { A1: { main: { ...record, kind: 'claude', model: 'opus' } } }, itemFile: { internal: true, items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] } }] }).items[0].builder.progress;
  const building = { ts: record.started, who: 'claude', kind: 'status', run: record.started, phase: 'building', text: 'Building: tests' };
  assert.equal(progress([building, ...thread('w/A1').filter((m) => m.fault)]), progress([building]));
});

test('the page draws a run holding a denial red in the thread, and the denial its fault-marked red line in its notes', () => {
  const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
    vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  }
  const started = '2026-12-07T02:00:00.000Z';
  const agents = { main: { kind: 'claude', model: 'opus', started } };
  const progress = { ts: '2026-12-07T02:01:00.000Z', who: 'claude', kind: 'status', run: started, phase: 'building', text: 'Building: tests' };
  const denial = { ts: '2026-12-07T02:02:00.000Z', who: 'claude', kind: 'status', run: started, fault: true, text: 'Auto mode denied python3 rewrite.py: Undermining Oversight' };
  const msgs = threadOf('w/A1', { agents, lines: [progress, denial] });
  assert.match(context.BoardUI.threadMessages(msgs), /<div class="msg status-line run-row running fault">/);
  const notes = context.BoardUI.runLines(context.BoardUI.runsOf(msgs)[0].lines, {});
  assert.match(notes, /<div class="msg status-line builder-status fault">.*Auto mode denied python3 rewrite\.py: Undermining Oversight/);
  const plain = context.BoardUI.threadMessages(threadOf('w/A1', { agents, lines: [progress] }));
  assert.doesNotMatch(plain, /fault/);
  const moved = { ts: '2026-12-07T02:03:00.000Z', who: 'claude', kind: 'status', run: started, phase: 'building', text: 'Building: retry' };
  const past = context.BoardUI.threadMessages(threadOf('w/A1', { agents, lines: [progress, denial, moved] }));
  assert.match(past, /<div class="msg status-line run-row running">/, 'a run that moved on past its denial is not red');
  assert.doesNotMatch(past, /run-row[^"]*fault/);
});

test('the headless hook takes its site, card and agent from its arguments and its input from stdin, and always exits 0', async () => {
  items();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'bench')).code, 0);
  const hook = (args, input) => spawnSync(process.execPath, [HOOK, ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, HOME: homeAt('..') } });
  const r = hook([site('orch'), 'w/A1', 'bench'], denied('Bash', { command: 'python3 rewrite.py' }));
  assert.deepEqual([r.status, r.stdout], [0, '']);
  assert.equal(thread('w/A1').at(-1).text, 'Auto mode denied python3 rewrite.py: Undermining Oversight: rewrites a test file');
  assert.equal(hook([site('orch'), 'w/Z9', 'bench'], denied('Bash', { command: 'x' })).status, 0, 'a card it cannot write still exits 0');
});

test("launchAgent's settings give a headless agent the PermissionDenied hook for every tool, naming its run", () => {
  const settings = JSON.parse(denialHookSettings("/s/it's", 'w/A1', 'main'));
  const [{ matcher, hooks: [hook] }] = settings.hooks.PermissionDenied;
  assert.equal(matcher, '*');
  assert.match(hook.command, /permission-denied-hook\.mjs" '\/s\/it'\\''s' 'w\/A1' 'main'$/);
  assert.deepEqual(Object.keys(settings), ['hooks']);
});

test("the orchestrator's denial goes on the card its call named, else the card it worked this turn, else nowhere", async () => {
  items();
  const orch = site('orch');
  assert.equal(await deniedCard(orch, denied('mcp__kickflip__item_set', { key: 'w/A2', done: true })), 'w/A2');
  assert.equal(await deniedCard(orch, denied('Bash', { command: 'cat board/agents.mjs && kickflip board --site orch item set w/A2 --done' })), 'w/A2', 'a path is no card');
  assert.equal(await deniedCard(orch, denied('Bash', { command: 'git status' })), null);
  write(site('orch', 'data', 'watcher.json'), { since: '2026-12-07T01:00:00.000Z', woke_at: '2026-12-07T02:00:00.000Z', exited_at: '2026-12-07T02:00:00.000Z' });
  write(site('orch', 'data', 'acted-on.json'), { cards: { 'w/A1': '2026-12-07T02:05:00.000Z', 'w/A2': '2026-12-07T01:30:00.000Z' } });
  assert.equal(await deniedCard(orch, denied('Bash', { command: 'git status' })), 'w/A1', 'the card it acted on this turn');
  write(site('orch', 'data', 'acted-on.json'), { cards: { 'w/A2': '2026-12-07T01:30:00.000Z' } });
  assert.equal(await deniedCard(orch, denied('Bash', { command: 'git status' })), null, 'a card worked before this turn');

  assert.equal(await noteDenial(orch, denied('mcp__kickflip__item_set', { key: 'w/A2', done: true }, 'Destructive or Unwanted Actions')), 'w/A2');
  const line = thread('w/A2').at(-1);
  assert.deepEqual([line.kind, line.line, line.text, line.detail], ['hub', 'tool-denied', 'Auto mode denied item set --done: Destructive or Unwanted Actions', 'mcp__kickflip__item_set {"key":"w/A2","done":true}']);
  assert.equal(threadOf('w/A2', { lines: thread('w/A2') }).at(-1).tone, 'red');
  assert.equal(await noteDenial(orch, denied('mcp__kickflip__item_set', { key: 'w/A2', done: true }, 'Destructive or Unwanted Actions')), 'w/A2');
  assert.equal(await noteDenial(orch, denied('Bash', { command: 'git status' })), null);
  // docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md: a denial on a card is a record on
  // its thread, every one however alike, naming who acted; one on no card goes in the board's audit log.
  assert.deepEqual(records('w/A2').map((m) => [m.call, m.inputs.tool, m.reason, m.actor.role]), [
    ['permission-denied', 'mcp__kickflip__item_set', 'Destructive or Unwanted Actions', 'board'],
    ['permission-denied', 'mcp__kickflip__item_set', 'Destructive or Unwanted Actions', 'board'],
  ], 'every denial on the card is recorded');
  const logged = readAudit(site('orch', 'data', 'audit.jsonl')).filter((e) => e.call === 'permission-denied');
  assert.deepEqual(logged.map((e) => [e.key ?? null, e.inputs.tool, e.reason]), [[null, 'Bash', 'Undermining Oversight: rewrites a test file']], 'a denial on no card is logged board-wide');
});
