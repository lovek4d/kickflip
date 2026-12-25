// [One status says how the orchestrator is, in the sidebar too](../docs/adr/2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, withHub } from './domain.mjs';
import { needsAnswer } from './needs.mjs';
import { holdNeeds, readNeeds, sidebarSites } from '../hub/home.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-header.js', 'ui-page-header.js', 'ui-sidebar.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const NOW = Date.parse('2026-10-23T12:00:00Z');
const ago = (minutes) => NOW - minutes * 60_000;
const at = (minutes) => new Date(ago(minutes)).toISOString();
const COMMAND = 'claude attach 3f9a1c7e';
const message = { id: 'm1', ts: at(5), kind: 'item-message', data: { key: 'w/T-1', text: 'Red?' }, reply: null };
const waits = { events: [message] };
const thinks = { events: [message], delivered: { events: { m1: at(4) } }, topic: { key: 'w/T-1', since: at(4) } };
const builds = { files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'One' }] }, agents: { 'T-1': { main: { label: 'Opus builder', started: at(5) } } } }] };
const board = (more = {}) => buildBoard({ now: NOW, fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'One' }] } }], events: [], ...more });
const shown = (more, hub) => withHub(board(more), { now: NOW, ...hub });
const row = (needs, state = 'up') => sidebarSites([{ route: 'shop', title: 'Shop', state }], new Map([['shop', needs]]), new Set(['shop']))[0].sub;

const idle = { listen: 'listening', busy: false };
// [what it is, the board, the hub's side, whether its session runs, the state, its word in the menu and the panel, the row's word]
/** @type {[string, any, any, boolean, string, string, string][]} */
const CASES = [
  ['idle 59 minutes', {}, { ...idle, lastTurn: ago(59) }, true, 'awake', 'Running', 'idle'],
  ['idle 61 minutes', {}, { ...idle, lastTurn: ago(61) }, true, 'asleep', 'Asleep', 'asleep'],
  ['idle with no transcript to read', {}, { ...idle, lastTurn: null }, true, 'awake', 'Running', 'idle'],
  ['on one step for 61 minutes', {}, { ...idle, busy: true, lastTurn: ago(61) }, true, 'awake', 'Running', 'idle'],
  ['idle 61 minutes, its board building', builds, { ...idle, lastTurn: ago(61) }, true, 'asleep', 'Asleep', 'working'],
  ['idle 61 minutes, with a wait to take up', waits, { ...idle, lastTurn: ago(61) }, true, 'awake', 'Running', 'waiting'],
  ['on a task', thinks, { listen: 'listening', busy: true, lastTurn: ago(0) }, true, 'working', 'Working', 'thinking'],
  ['its session stopped', {}, { listen: 'asleep', busy: false, lastTurn: ago(5) }, false, 'asleep', 'Asleep', 'asleep'],
  ['its session stopped, its board building', builds, { listen: 'asleep', busy: false }, false, 'asleep', 'Asleep', 'working'],
  ['a wait starts it', waits, { listen: 'asleep', busy: false }, false, 'waking', 'Waking up', 'waking up'],
  ['a wait it can’t start for', waits, { listen: 'asleep', busy: false, held: true }, false, 'asleep', 'Asleep', 'asleep'],
  ['booting', {}, { listen: 'starting', busy: false }, true, 'starting', 'Starting', 'idle'],
  ['not listening', {}, { listen: 'deaf', busy: false, lastTurn: ago(61) }, true, 'deaf', 'Not listening', 'idle'],
];

test('the menu, the panel and the sidebar read one state, whatever the orchestrator is doing', () => {
  for (const [what, more, hub, runs, state, word, said] of CASES) {
    const b = shown(more, hub);
    assert.equal(b.orchestrator, state, what);
    const join = { command: COMMAND, running: runs };
    const now = ui.joinState({ orchestrator: b.orchestrator });
    const menu = /<button [^>]*data-join-open[^]*?<\/button>/.exec(ui.boardMenu(now, { wakingSince: b.wakingSince }))[0];
    const panel = /<p class="join-state">[^]*?<\/p>/.exec(ui.joinSheet(join, now, { wakingSince: b.wakingSince }))[0];
    assert.ok(text(menu).startsWith(`Orchestrator ${word}`), `${what}: the menu says ${text(menu)}`);
    assert.ok(text(panel).startsWith(word), `${what}: the panel says ${text(panel)}`);
    assert.equal(row(readNeeds(needsAnswer(b))).status.word, said, `${what}: the sidebar`);
  }
});

test('the row says asleep as a plain grey dot with no duration, and keeps saying it, stale, once its board stops answering', () => {
  const needs = readNeeds(needsAnswer(shown({}, { ...idle, lastTurn: ago(61) })));
  assert.deepEqual(row(needs).status, { shape: 'dot', colour: 'grey', word: 'asleep' });
  const missed = holdNeeds(holdNeeds({ good: needs, misses: 0 }, null, true), null, true);
  const kept = row(missed.needs, 'down');
  assert.deepEqual([kept.status.word, kept.stale], ['asleep', true]);
});

test('Exit and the command are offered while a session runs, asleep or not', () => {
  const panel = (runs) => ui.joinSheet({ command: COMMAND, running: runs }, 'asleep');
  assert.match(panel(true), /data-exit/);
  assert.match(panel(true), /data-join-copy/);
  assert.doesNotMatch(panel(false), /data-exit|data-join-copy/);
});
