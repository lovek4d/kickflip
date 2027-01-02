// [One status says how the orchestrator is, in the sidebar too](../docs/adr/2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard, withHub } from './domain.mjs';
import { needsAnswer } from './needs.mjs';
import { shownWaits } from './wait-order.mjs';
import { holdNeeds, readNeeds, sidebarSites } from '../hub/home.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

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
  ['on a task', thinks, { listen: 'listening', busy: true, lastTurn: ago(0) }, true, 'working', 'Thinking', 'thinking'],
  ['its session stopped', {}, { listen: 'asleep', busy: false, lastTurn: ago(5) }, false, 'asleep', 'Asleep', 'asleep'],
  ['its session stopped, its board building', builds, { listen: 'asleep', busy: false }, false, 'asleep', 'Asleep', 'working'],
  ['a wait starts it', waits, { listen: 'asleep', busy: false }, false, 'waking', 'Waking up', 'waking up'],
  ['logged out with a wait', waits, { listen: 'asleep', busy: false, held: true }, false, 'loggedout', 'Logged out', 'logged out'],
  ['logged out on a task', thinks, { listen: 'listening', busy: true, held: true }, true, 'loggedout', 'Logged out', 'logged out'],
  ['logged out and not listening', {}, { listen: 'deaf', busy: false, held: true }, true, 'loggedout', 'Logged out', 'logged out'],
  ['booting', {}, { listen: 'starting', busy: false }, true, 'starting', 'Starting', 'idle'],
  ['not listening', {}, { listen: 'deaf', busy: false, lastTurn: ago(61) }, true, 'deaf', 'Not listening', 'not listening'],
];

test('the menu, the panel and the sidebar read one state, whatever the orchestrator is doing', () => {
  for (const [what, more, hub, runs, state, word, said] of CASES) {
    const b = shown(more, hub);
    assert.equal(b.orchestrator, state, what);
    const join = { command: COMMAND, running: runs };
    const now = ui.joinState({ orchestrator: b.orchestrator });
    const menu = /<button [^>]*data-join-open[^]*?<\/button>/.exec(ui.boardMenu(now, { wakingSince: b.wakingSince }))[0];
    const panel = /<p class="join-state">[^]*?<\/p>/.exec(ui.joinSheet(join, now, { wakingSince: b.wakingSince }).state)[0];
    assert.ok(text(menu).startsWith(`Orchestrator ${word}`), `${what}: the menu says ${text(menu)}`);
    assert.ok(text(panel).startsWith(word), `${what}: the panel says ${text(panel)}`);
    assert.equal(row(readNeeds(needsAnswer(b))).status.word, said, `${what}: the sidebar`);
  }
});

// [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
const RESETS = new Date(NOW + 4 * 3600_000).toISOString();
const claudeAt = (used) => usageGate(/** @type {any} */ ({ claude: { five_hour: { used_percentage: used, resets_at: RESETS, state: 'live' } }, now: NOW }));
// What the header's tooltip, the menu, the panel and the sidebar's row say of a board under gate.
function places(more, hub, gate) {
  const b = shown(more, { ...hub, limitResets: gate.limit_resets_at });
  const now = ui.joinState({ orchestrator: b.orchestrator });
  const { wakingSince, limitResets } = b;
  const site = { route: 'shop', title: 'Shop', board: true, icon: '', sub: row(readNeeds(needsAnswer(b))) };
  return {
    state: b.orchestrator,
    header: /title="([^"]*)Updated/.exec(ui.statusLine(new Date(NOW).toISOString(), { orchestrator: b.orchestrator, limitResets }))[1],
    menu: text(/<button [^>]*data-join-open[^]*?<\/button>/.exec(ui.boardMenu(now, { wakingSince }))[0]),
    panel: text(ui.joinSheet({ command: COMMAND, running: true }, now, { wakingSince, limitResets }).state),
    row: /<span class="sb-status">.*?<\/a>/.exec(ui.sidebar({ sites: [site], pause: gate }, { here: 'shop' }).split('aria-label="Boards"')[1])[0],
  };
}

test('past the pause line, and past 100% on extra usage, every place reads as with no pause', () => {
  const extra = usageGate(/** @type {any} */ ({ claude: { five_hour: { used_percentage: 100, resets_at: RESETS, state: 'live', extra_usage: { on: true, at: ago(1) } } }, now: NOW }));
  for (const [what, more, hub] of CASES) for (const gate of [claudeAt(92), extra]) assert.deepEqual(places(more, hub, gate), places(more, hub, claudeAt(20)), what);
});

test('at the usage limit it reads Paused in grey, with the reset time everywhere but the menu and the sidebar, and the reset brings it back', () => {
  const clock = ui.usageClock(RESETS);
  for (const [what, more, hub] of CASES.filter(([, , h]) => h.listen !== 'deaf' && !h.held)) {
    const at = places(more, hub, claudeAt(100));
    assert.equal(at.state, 'paused', what);
    assert.equal(at.header, `Paused: Claude’s usage limit is reached, resets ${clock}. `, what);
    assert.equal(at.menu, 'Orchestrator Paused', what);
    assert.ok(at.panel.startsWith(`Paused · resets ${clock} Claude’s usage limit is reached, so it can’t answer until ${clock}. `), `${what}: ${at.panel}`);
    if (more !== builds) assert.match(at.row, /it-grey.*>paused</, what);
  }
  assert.equal(ui.JOIN_STATES.paused.colour, 'grey');
  assert.equal(places(waits, idle, claudeAt(0)).state, 'awake');
});

test('at the limit nothing reads thinking or waking up, and a fault that isn’t the limit’s stays red', () => {
  const b = shown(thinks, { listen: 'listening', busy: true, limitResets: RESETS });
  assert.deepEqual([b.items.some((it) => it.working), b.wakingSince, b.waitingSince], [false, null, null]);
  const fault = places(waits, { listen: 'deaf', busy: false }, claudeAt(100));
  assert.deepEqual([fault.state, fault.menu], ['deaf', 'Orchestrator Not listening']);
  assert.match(fault.row, /it-red.*not listening/);
  const out = places(thinks, { listen: 'listening', busy: true, held: true }, claudeAt(100));
  assert.deepEqual([out.state, out.header], ['loggedout', 'Claude is logged out: tap Reauth on the hub page. ']);
  assert.match(out.row, /it-red.*logged out/);
});

// [A hub with no Claude login yet says so and holds its work](../docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md)
test('with no Claude login yet a board reads logged out, and its header and sheet say to sign in', () => {
  const b = shown(waits, { listen: 'starting', busy: false, held: true, neverSignedIn: true });
  const { orchestrator, neverSignedIn } = b;
  assert.equal(orchestrator, 'loggedout');
  assert.match(ui.statusLine(new Date(NOW).toISOString(), { orchestrator, neverSignedIn }), /title="Claude isn’t signed in yet: tap Sign in on the hub page\. /);
  assert.match(text(ui.joinSheet({ command: COMMAND, running: true }, ui.joinState({ orchestrator }), { neverSignedIn }).state), /Claude isn’t signed in yet: tap Sign in on/);
});

test('a build that has paused leaves the row to the orchestrator, and one still running reads working', () => {
  const build = (pause) => ({ files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'One' }] }, agents: { 'T-1': { main: { label: 'Opus builder', started: at(5), pause } } } }] });
  const word = (pause) => row(readNeeds(needsAnswer(shown(build(pause), { ...idle, limitResets: RESETS })))).status.word;
  const asked = { cause: 'usage', words: 'usage limit', at: at(3) };
  assert.deepEqual([word(asked), word({ ...asked, paused: at(2) })], ['working', 'paused']);
});

test('at the limit a wait’s age colours nothing', () => {
  const stored = { waits: [{ key: 'w/T-1', kind: 'reply', tone: 'red' }] };
  assert.deepEqual(['awake', 'paused'].map((orchestrator) => shownWaits(stored, { orchestrator })[0].tone), ['red', 'grey']);
});

test('the row says asleep as a plain grey dot with no duration, and keeps saying it, stale, once its board stops answering', () => {
  const needs = readNeeds(needsAnswer(shown({}, { ...idle, lastTurn: ago(61) })));
  assert.deepEqual(row(needs).status, { shape: 'dot', colour: 'grey', word: 'asleep' });
  const missed = holdNeeds(holdNeeds({ good: needs, misses: 0 }, null, true), null, true);
  const kept = row(missed.needs);
  assert.deepEqual([kept.status.word, kept.stale], ['asleep', true]);
});

test('Exit and the command are offered while a session runs, asleep or not', () => {
  const panel = (runs) => ui.joinSheet({ command: COMMAND, running: runs }, 'asleep').foot;
  assert.match(panel(true), /data-exit/);
  assert.match(panel(true), /data-join-copy/);
  assert.doesNotMatch(panel(false), /data-exit|data-join-copy/);
});
