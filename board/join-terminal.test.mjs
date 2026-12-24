// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { joinOf } from '../hub/sessions.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-progress-bar.js', 'ui-header.js', 'ui-page-header.js', 'ui-sidebar.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const plain = (v) => JSON.parse(JSON.stringify(v));

const SESSION = '3f9a1c7e-0b1d-4c55-9e2a-7d1f00aa1234';
const BG = { command: 'claude attach 3f9a1c7e' };

test("a board's join command is claude attach with the session id's first 8 characters, the hub board's too, and none without a session", () => {
  assert.deepEqual(joinOf({ route: 'hub-orchestrator', hub: true, owner: { session: SESSION } }), BG);
  assert.deepEqual(joinOf({ route: 'ios', owner: { session: SESSION } }), BG);
  assert.equal(joinOf({ route: 'ios', owner: null }), null);
  assert.equal(joinOf({ route: 'hub-orchestrator', hub: true, owner: {} }), null);
});

test("the orchestrator's state reads the server's link first, then a wait it wakes for, then its watcher, and Working only while it runs", () => {
  const st = ui.joinState;
  assert.equal(st({ watcher: 'running', working: true }), 'working');
  assert.equal(st({ watcher: 'asleep', working: true }), 'asleep');
  assert.equal(st({ watcher: 'stopped', working: true }), 'deaf');
  assert.equal(st({ watcher: 'asleep', link: 'offline' }), 'down');
  assert.equal(st({ watcher: 'running', link: 'online' }), 'awake');
  assert.equal(st({ watcher: 'running', link: 'reconnecting' }), 'awake');
  assert.equal(st({ watcher: 'asleep', link: 'online' }), 'asleep');
  assert.equal(st({ watcher: 'starting', link: 'online' }), 'starting');
  assert.equal(st({ watcher: 'stopped', link: 'online' }), 'deaf');
  const wakingSince = new Date().toISOString();
  assert.deepEqual(['asleep', 'starting'].map((watcher) => st({ watcher, wakingSince })), ['waking', 'waking']);
  assert.equal(st({ watcher: 'asleep', wakingSince, link: 'offline' }), 'down');
  assert.equal(st({ watcher: 'asleep', wakingSince: null }), 'asleep');
});

test('an awake session shows its command with Copy and how to leave it running', () => {
  const bg = ui.joinSheet(BG, 'awake');
  assert.match(text(bg), /^Running To join, run this in a terminal on the Mac that runs the hub: claude attach 3f9a1c7e Copy/);
  assert.match(text(ui.joinSheet(BG, 'working')), /^Working To join, .* claude attach 3f9a1c7e Copy/);
  assert.match(bg, /<code[^>]*>claude attach 3f9a1c7e<\/code>/);
  assert.match(bg, /data-join-copy/);
  assert.doesNotMatch(bg, /data-join-wake/);
  assert.match(text(bg), /Running/);
  assert.match(text(bg), /← \(agent view\) or Ctrl\+Z \(shell\) leaves it running/);
  assert.doesNotMatch(text(bg), /\/exit/);
});

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test('an asleep session shows its command greyed with no button, since only a wait starts it, and starting shows the standard spinner with no text', () => {
  const asleep = ui.joinSheet(BG, 'asleep');
  assert.match(asleep, /class="join-cmd asleep"/);
  assert.doesNotMatch(asleep, /<button[^>]*class="join-(wake|copy)"/);
  assert.match(text(asleep), /^Asleep To join.* The hub starts it when something waits on it\./);
  const starting = ui.joinSheet(BG, 'starting');
  assert.match(starting, /<button[^>]*aria-busy="true"[^>]*disabled[^>]*><\/button>/);
  assert.match(starting, /aria-label="Starting"/);
  assert.doesNotMatch(starting, /data-join-copy/);
});

test('with the server down the sheet keeps the saved command with Copy and has no Wake', () => {
  const down = ui.joinSheet(BG, 'down');
  assert.match(down, /<code[^>]*>claude attach 3f9a1c7e<\/code>/);
  assert.match(down, /data-join-copy/);
  assert.doesNotMatch(down, /Wake/);
  assert.match(text(down), /Server not answering/);
  assert.match(text(down), /From the saved copy/);
});

test('a board with no session shows no command and no Exit and says when one starts, and one not listening keeps the command with Copy', () => {
  const lines = { asleep: 'Asleep The hub starts it when something waits on it.', down: 'Server not answering The hub starts it when something waits on it.',
    waking: 'Waking up A new session is starting.', deaf: 'Not listening No session is running, and the hub can’t start one.' };
  for (const [state, line] of Object.entries(lines)) {
    const none = ui.joinSheet(null, state);
    assert.doesNotMatch(none, /<code|<button/);
    assert.equal(text(none), `${line} The command to join it appears here once it runs.`);
  }
  const deaf = ui.joinSheet(BG, 'deaf');
  assert.match(deaf, /data-join-copy/);
  assert.match(text(deaf), /Not listening/);
});

// [One Orchestrator row holds its state, joining it and Restart](../docs/adr/2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md)
test('the panel says how full the context window is under the state, in its tone, only while a session holds one', () => {
  const justNow = new Date().toISOString();
  const hoursAgo = new Date(Date.now() - 2 * 3600_000).toISOString();
  assert.equal(ui.contextLine({ window: 61.6, tone: null, at: justNow }), '<p class="orch-ctx">Context window 62% used</p>');
  assert.equal(ui.contextLine({ window: 84, tone: 'notice', at: hoursAgo }), '<p class="orch-ctx notice stale">Context window 84% used, read 2 h ago</p>');
  assert.deepEqual([ui.contextLine(null), ui.contextLine(undefined), ui.contextLine({ percent: 3 })], ['', '', '']);
  const shown = (join, state) => ui.joinSheet(join, state, { context: '<p>CTX</p>' }).includes('CTX');
  assert.deepEqual(['working', 'awake', 'asleep', 'deaf', 'down', 'starting', 'waking'].map((s) => shown(BG, s)), [true, true, true, true, true, false, false]);
  assert.deepEqual(['asleep', 'down'].map((s) => shown(null, s)), [false, false]);
});

// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
test('the panel ends in a red Exit under its one hint while there is a session to stop, not asleep, waking or starting; while it goes it reads Exiting…, disabled, and a failure says why below it', () => {
  const offers = (join, state) => /data-exit/.test(ui.joinSheet(join, state));
  assert.deepEqual(['working', 'awake', 'deaf', 'down', 'asleep', 'waking', 'starting'].map((s) => offers(BG, s)), [true, true, true, true, false, false, false]);
  assert.deepEqual(['asleep', 'waking', 'down', 'deaf'].map((s) => offers(null, s)), [false, false, false, false]);
  const panel = ui.joinSheet(BG, 'awake');
  assert.match(text(panel), /It will restart automatically when needed\. Exit$/);
  assert.equal(panel.match(/restart automatically/g).length, 1);
  assert.match(panel, /<button type="button" class="filled-danger" data-exit><svg/);
  const exiting = ui.joinSheet(BG, 'working', { exiting: true });
  assert.match(exiting, /<button type="button" class="filled-danger" data-exit disabled><svg[^]*?<\/svg><span>Exiting…<\/span>/);
  assert.match(text(exiting), /^Working To join.* claude attach 3f9a1c7e Copy/, 'the rest stays as it was');
  assert.match(ui.joinSheet(BG, 'awake', { failed: 'session <1> did not stop' }), /<\/button><p class="orch-failed" role="alert">session &lt;1&gt; did not stop<\/p><\/div>$/);
});

test('while a wait starts it the panel and the menu row read Waking up with the grey pulsing dot, counted from when the wait began', () => {
  const wakingSince = new Date(Date.now() - 3.3 * 60_000).toISOString();
  const waking = ui.joinSheet(BG, 'waking', { wakingSince, context: '<p>CTX</p>' });
  const mark = /<span class="gray-pulse" data-since="[^"]+" data-word="Waking up">[^]*?it-pulse[^]*?Waking up \(3m\)<\/span>/;
  assert.match(waking, mark);
  assert.match(ui.boardMenu('waking', { wakingSince }), mark);
  assert.match(waking, /class="join-cmd asleep"/);
  assert.doesNotMatch(waking, /<button|CTX/);
  assert.match(text(waking), /The command works once it’s running\./);
});

test("the board menu's Orchestrator row carries its state as a coloured dot and word", () => {
  const row = (state) => ui.boardMenu(state);
  assert.match(row('awake'), /role="menuitem"[^>]*data-join-open aria-haspopup="dialog"/);
  assert.match(row('working'), /it-orange[\s\S]*Working/);
  assert.match(row('awake'), /it-green[\s\S]*Running/);
  assert.match(row('asleep'), /it-grey[\s\S]*Asleep/);
  assert.match(row('starting'), /it-orange[\s\S]*Starting/);
  assert.match(row('down'), /it-red[\s\S]*Not answering/);
  assert.match(row('deaf'), /it-red[\s\S]*Not listening/);
  assert.deepEqual(plain(Object.keys(ui.JOIN_STATES).sort()), ['asleep', 'awake', 'deaf', 'down', 'starting', 'waking', 'working']);
});

test("a header with a title menu draws the title as the menu's button, its text still the title", () => {
  const h = ui.header({ title: 'Hub <Orchestrator>', titleMenu: '<div id="boardMenu" role="menu" hidden></div>' });
  assert.match(h, /<h1><button type="button" class="title-menu" id="boardMenuOpen" aria-haspopup="menu" aria-expanded="false" aria-controls="boardMenu">Hub &lt;Orchestrator&gt;<\/button><\/h1>/);
  assert.match(h, /<div id="boardMenu" role="menu" hidden><\/div>/);
  assert.match(ui.header({ title: 'Plain' }), /<h1>Plain<\/h1>/);
});

// docs/adr/2026-11-17-1800-the-board-menu-holds-settings-repo-review-and-pause.md
// docs/adr/2026-12-23-0143-a-review-is-a-skill-you-run-in-a-task.md
// docs/adr/2026-12-24-0307-only-the-hub-pauses-by-hand.md
test("the board menu lists Filters, Waits, Orchestrator and Settings in that order, with no Pause, no Restart and no divider, Settings the link the shell opens as Board Settings", () => {
  const menu = ui.boardMenu('awake', { settings: true });
  assert.deepEqual(plain([...menu.matchAll(/<\/svg><span>([^<]+)<\/span>/g)].map((m) => m[1])), ['Filters', 'Waits', 'Orchestrator', 'Settings']);
  assert.match(menu, /<a role="menuitem" class="board-menu-item" href="settings\.html" id="settingsLink" aria-haspopup="dialog">/);
  assert.doesNotMatch(menu, /<hr|separator/);
  assert.equal(menu.match(/›/g).length, 1, 'only the Filters row, which opens a second level, has a chevron');
});

// docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
test("the menu's Filters row reads what the board shows on its right, orange while the filter narrows it, and opens the second level", () => {
  const row = (show) => ui.boardMenu('awake', { show }).match(/<button [^>]*data-show-open[^]*?<\/button>/)[0];
  assert.match(row({ words: 'All', on: false }), /^<button role="menuitem" class="board-menu-item" type="button" data-show-open aria-haspopup="menu"><svg[^]*?<\/svg><span>Filters<\/span><span class="show-val"><span>All<\/span><span class="show-chev" aria-hidden="true">›<\/span><\/span><\/button>$/);
  assert.match(row({ words: 'Action needed, Open questions', on: true }), /<span class="show-val on"><span>Action needed, Open questions<\/span>/);
  assert.match(row({ words: 'A <b>', on: true }), /<span>A &lt;b&gt;<\/span>/);
  assert.match(ui.boardMenu('awake'), /show-val"><span>All</, 'All by default');
});

test("the Filters row's second level is a back row, then one choice per row with its count in its box's tone, the shown one ticked", () => {
  const choices = [{ id: 'all', name: 'All', count: 18, tone: '', on: false }, { id: 'action', name: 'Action needed', count: 3, tone: 'notice', on: false },
    { id: 'questions', name: 'Open questions', count: 5, tone: 'info', on: false }, { id: 'ready', name: 'Ready', count: 6, tone: 'success', on: true }];
  const level = ui.boardShowMenu(choices);
  assert.match(level, /^<button type="button" role="menuitem" class="board-menu-item show-back" data-show-back aria-label="Back to the board menu"><span class="show-chev big" aria-hidden="true">‹<\/span><span>Filters<\/span><\/button><div class="show-hr" role="separator"><\/div>/);
  assert.deepEqual(plain([...level.matchAll(/data-show-pick="(\w+)"[^>]*aria-checked="(\w+)"[^]*?<span>([^<]+)<\/span><span class="show-n( \w+)?">(\d+)</g)].map((m) => m.slice(1).join('|'))),
    ['all|false|All||18', 'action|false|Action needed| notice|3', 'questions|false|Open questions| info|5', 'ready|true|Ready| success|6']);
  assert.match(level, /<button type="button" role="menuitemradio" class="board-menu-item show-opt" data-show-pick="ready" aria-checked="true"><span class="show-radio"><\/span>/);
});

test("the menu's Settings is greyed until the header's controls are on", () => {
  assert.match(ui.boardMenu('awake', { settings: false }), /id="settingsLink"[^>]*aria-disabled="true" tabindex="-1"/);
  assert.doesNotMatch(ui.boardMenu('awake', { settings: true, waits: { count: 1, tone: 'grey' } }), /aria-disabled/);
});

// docs/adr/2026-12-02-0616-active-waits-is-the-board-menus-first-row.md
test("the menu's Waits row carries the count in the strongest tone on its right, and at 0 reads a plain grey 0 and takes no tap", () => {
  const menu = ui.boardMenu('awake', { waits: { count: 4, tone: 'orange' } });
  assert.match(menu, /<button role="menuitem" class="board-menu-item" type="button" data-waits aria-haspopup="dialog"><svg[^]*?<\/svg><span>Waits<\/span><span class="menu-count tone-orange">4<\/span><\/button>/);
  assert.match(ui.boardMenu('awake', { waits: { count: 1, tone: 'red' } }), /menu-count tone-red">1</);
  assert.match(ui.boardMenu('awake'), /<button [^>]*data-waits aria-haspopup="dialog" aria-disabled="true" disabled>[^]*?<span class="menu-count">0<\/span>/);
});
