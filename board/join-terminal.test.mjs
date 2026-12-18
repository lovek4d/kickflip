// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { joinOf } from '../hub/sessions.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-header.js', 'ui-page-header.js']) {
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

test("the join's state reads the server's link first, then the session's watcher", () => {
  const st = (join, o) => ui.joinState(join, o);
  assert.equal(st(null, { watcher: 'running', link: 'online' }), 'none');
  assert.equal(st(null, { watcher: 'running', link: 'offline' }), 'none');
  assert.equal(st(BG, { watcher: 'asleep', link: 'offline' }), 'down');
  assert.equal(st(BG, { watcher: 'running', link: 'online' }), 'awake');
  assert.equal(st(BG, { watcher: 'running', link: 'reconnecting' }), 'awake');
  assert.equal(st(BG, { watcher: 'asleep', link: 'online' }), 'asleep');
  assert.equal(st(BG, { watcher: 'starting', link: 'online' }), 'starting');
  assert.equal(st(null, { watcher: 'starting', link: 'online' }), 'none');
  assert.equal(st(BG, { watcher: 'stopped', link: 'online' }), 'deaf');
});

test('an awake session shows its command with Copy and how to leave it running', () => {
  const bg = ui.joinSheet(BG, 'awake');
  assert.match(bg, /<code[^>]*>claude attach 3f9a1c7e<\/code>/);
  assert.match(bg, /data-join-copy/);
  assert.doesNotMatch(bg, /data-join-wake/);
  assert.match(text(bg), /Running/);
  assert.match(text(bg), /← \(agent view\) or Ctrl\+Z \(shell\) leaves it running/);
  assert.match(text(bg), /\/exit ends the session; the hub starts one when something next waits on it\./);
});

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test('an asleep session shows its command greyed with no button, since only a wait starts it, and starting shows the standard spinner with no text', () => {
  const asleep = ui.joinSheet(BG, 'asleep');
  assert.match(asleep, /class="join-cmd asleep"/);
  assert.doesNotMatch(asleep, /<button[^>]*class="join-(wake|copy)"/);
  assert.match(text(asleep), /Asleep: the hub starts it when something waits on it\./);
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

test('a board with no session yet shows no command, and one not listening keeps the command with Copy', () => {
  const none = ui.joinSheet(null, 'none');
  assert.doesNotMatch(none, /<code/);
  assert.doesNotMatch(none, /data-join-copy|data-join-wake/);
  assert.match(text(none), /No session yet/);
  const deaf = ui.joinSheet(BG, 'deaf');
  assert.match(deaf, /data-join-copy/);
  assert.match(text(deaf), /Not listening/);
});

test("the board menu's Join in terminal row carries the session's state as a coloured dot and word", () => {
  const row = (state) => ui.boardMenu(state);
  assert.match(row('awake'), /role="menuitem"[^>]*data-join-open/);
  assert.match(row('awake'), /it-green[\s\S]*Running/);
  assert.match(row('asleep'), /it-grey[\s\S]*Asleep/);
  assert.match(row('starting'), /it-orange[\s\S]*Starting/);
  assert.match(row('down'), /it-red[\s\S]*Not answering/);
  assert.match(row('deaf'), /it-red[\s\S]*Not listening/);
  assert.match(row('none'), /it-grey[\s\S]*No session yet/);
  assert.deepEqual(plain(Object.keys(ui.JOIN_STATES).sort()), ['asleep', 'awake', 'deaf', 'down', 'none', 'starting']);
});

test("a header with a title menu draws the title as the menu's button, its text still the title", () => {
  const h = ui.header({ title: 'Hub <Orchestrator>', titleMenu: '<div id="boardMenu" role="menu" hidden></div>' });
  assert.match(h, /<h1><button type="button" class="title-menu" id="boardMenuOpen" aria-haspopup="menu" aria-expanded="false" aria-controls="boardMenu">Hub &lt;Orchestrator&gt;<\/button><\/h1>/);
  assert.match(h, /<div id="boardMenu" role="menu" hidden><\/div>/);
  assert.match(ui.header({ title: 'Plain' }), /<h1>Plain<\/h1>/);
});

// docs/adr/2026-11-17-1800-the-board-menu-holds-settings-repo-review-and-pause.md
test("the board menu lists Active waits, Show, Join in terminal, Repo review, Pause and Settings in that order, with no divider, Settings the link the shell opens as Board Settings", () => {
  const menu = ui.boardMenu('awake', { settings: true, arch: { running: false, at: '2026-11-12T10:00:00.000Z' }, pause: { paused: false }, restart: { busy: false } });
  assert.deepEqual(plain([...menu.matchAll(/<\/svg><span>([^<]+)<\/span>/g)].map((m) => m[1])), ['Active waits', 'Show', 'Join in terminal', 'Repo review', 'Pause', 'Restart', 'Settings']);
  assert.match(menu, /data-restart-board[^>]*>/);
  assert.match(menu, /<a role="menuitem" class="board-menu-item" href="settings\.html" id="settingsLink" aria-haspopup="dialog">/);
  assert.match(menu, /data-arch-sheet[\s\S]*it-grey[\s\S]*Last review Nov 12/);
  assert.match(menu, /data-pause-open[\s\S]*it-green[\s\S]*Running/);
  assert.doesNotMatch(menu, /<hr|separator/);
  assert.equal(menu.match(/›/g).length, 1, 'only the Show row, which opens a second level, has a chevron');
});

// docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
test("the menu's Show row reads what the board shows on its right, orange while the filter narrows it, and opens the second level", () => {
  const row = (show) => ui.boardMenu('awake', { show }).match(/<button [^>]*data-show-open[^]*?<\/button>/)[0];
  assert.match(row({ words: 'All', on: false }), /^<button role="menuitem" class="board-menu-item" type="button" data-show-open aria-haspopup="menu"><svg[^]*?<\/svg><span>Show<\/span><span class="show-val"><span>All<\/span><span class="show-chev" aria-hidden="true">›<\/span><\/span><\/button>$/);
  assert.match(row({ words: 'Action needed, Open questions', on: true }), /<span class="show-val on"><span>Action needed, Open questions<\/span>/);
  assert.match(row({ words: 'A <b>', on: true }), /<span>A &lt;b&gt;<\/span>/);
  assert.match(ui.boardMenu('awake'), /show-val"><span>All</, 'All by default');
});

test("the Show row's second level is a back row, then one choice per row with its count in its box's tone, the shown one ticked", () => {
  const choices = [{ id: 'all', name: 'All', count: 18, tone: '', on: false }, { id: 'action', name: 'Action needed', count: 3, tone: 'notice', on: false },
    { id: 'questions', name: 'Open questions', count: 5, tone: 'info', on: false }, { id: 'ready', name: 'Ready', count: 6, tone: 'success', on: true }];
  const level = ui.boardShowMenu(choices);
  assert.match(level, /^<button type="button" role="menuitem" class="board-menu-item show-back" data-show-back aria-label="Back to the board menu"><span class="show-chev big" aria-hidden="true">‹<\/span><span>Show<\/span><\/button><div class="show-hr" role="separator"><\/div>/);
  assert.deepEqual(plain([...level.matchAll(/data-show-pick="(\w+)"[^>]*aria-checked="(\w+)"[^]*?<span>([^<]+)<\/span><span class="show-n( \w+)?">(\d+)</g)].map((m) => m.slice(1).join('|'))),
    ['all|false|All||18', 'action|false|Action needed| notice|3', 'questions|false|Open questions| info|5', 'ready|true|Ready| success|6']);
  assert.match(level, /<button type="button" role="menuitemradio" class="board-menu-item show-opt" data-show-pick="ready" aria-checked="true"><span class="show-radio"><\/span>/);
});

test("the menu's Settings is greyed until the header's controls are on, Repo review is absent without a repo and reads Running in orange while a review runs", () => {
  assert.match(ui.boardMenu('awake', { settings: false }), /id="settingsLink"[^>]*aria-disabled="true" tabindex="-1"/);
  assert.doesNotMatch(ui.boardMenu('awake', { settings: true, waits: { count: 1, tone: 'grey' } }), /aria-disabled|Repo review/);
  assert.match(ui.boardMenu('awake', { arch: { running: true, at: '2026-11-12T10:00:00.000Z' } }), /Repo review[\s\S]*it-orange[\s\S]*Running/);
  assert.match(ui.boardMenu('awake', { arch: { running: false } }), /No review yet/);
});

test("the menu's Restart row is absent for a board the hub doesn't run, and reads Restarting… disabled while its request is out", () => {
  assert.doesNotMatch(ui.boardMenu('awake', { pause: { paused: false } }), /Restart/);
  const busy = ui.boardMenu('awake', { restart: { busy: true } });
  assert.match(busy, /<button role="menuitem" class="board-menu-item" type="button" data-restart-board aria-disabled="true" disabled><svg[^]*?<\/svg><span>Restarting…<\/span>/);
});

test("the menu's pause row becomes Resume in grey while the owner's Pause board holds, and shows another pause without a way to end it", () => {
  const mine = ui.boardMenu('awake', { pause: { paused: true, mine: true, words: 'until 6 pm' } });
  assert.match(mine, /data-pause-resume[\s\S]*Resume[\s\S]*it-grey[\s\S]*Paused until 6 pm/);
  assert.doesNotMatch(mine, /data-pause-open/);
  const hub = ui.boardMenu('awake', { pause: { paused: true, mine: false, words: 'until you resume' } });
  assert.match(hub, /aria-disabled="true" disabled[\s\S]*it-grey[\s\S]*Paused until you resume/);
  assert.doesNotMatch(hub, /data-pause-resume|data-pause-open/);
});

// docs/adr/2026-12-02-0616-active-waits-is-the-board-menus-first-row.md
test("the menu's Active waits row carries the count in the strongest tone on its right, and at 0 reads a plain grey 0 and takes no tap", () => {
  const menu = ui.boardMenu('awake', { waits: { count: 4, tone: 'orange' } });
  assert.match(menu, /^<button role="menuitem" class="board-menu-item" type="button" data-waits aria-haspopup="dialog"><svg[^]*?<\/svg><span>Active waits<\/span><span class="menu-count tone-orange">4<\/span><\/button>/);
  assert.match(ui.boardMenu('awake', { waits: { count: 1, tone: 'red' } }), /menu-count tone-red">1</);
  assert.match(ui.boardMenu('awake'), /^<button [^>]*data-waits aria-haspopup="dialog" aria-disabled="true" disabled>[^]*?<span class="menu-count">0<\/span>/);
});
