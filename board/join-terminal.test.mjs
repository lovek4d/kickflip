// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { joinOf } from '../hub/sessions.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-header.js', 'ui-page-header.js', 'ui-sidebar.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const plain = (v) => JSON.parse(JSON.stringify(v));
// The Orchestrator sheet's own parts, above its list and below it, one after the other.
const sheet = (...args) => { const { state, foot } = ui.joinSheet(...args); return state + foot; };

const SESSION = '3f9a1c7e-0b1d-4c55-9e2a-7d1f00aa1234';
const BG = { command: 'claude attach 3f9a1c7e', running: true };
const STOPPED = { ...BG, running: false };

test("a board's join command is claude attach with the session id's first 8 characters, with whether that session runs, and none without a session", () => {
  const runs = new Map([[SESSION, {}]]);
  assert.deepEqual(joinOf({ route: 'ios', owner: { session: SESSION } }, runs), BG);
  assert.deepEqual(joinOf({ route: 'ios', owner: { session: SESSION } }, new Map()), STOPPED);
  assert.deepEqual(joinOf({ route: 'ios', owner: { session: SESSION } }, null), BG, 'ps gave no answer');
  assert.equal(joinOf({ route: 'ios', owner: null }, runs), null);
  assert.equal(joinOf({ route: 'ios', owner: {} }, runs), null);
});

test("the orchestrator's state is the board's own, but while its server doesn't answer the page", () => {
  const states = Object.keys(ui.JOIN_STATES).filter((s) => s !== 'down');
  for (const orchestrator of states) {
    assert.deepEqual(['online', 'reconnecting', 'offline'].map((link) => ui.joinState({ orchestrator, link })), [orchestrator, orchestrator, 'down']);
  }
  assert.equal(ui.joinState({ link: 'online' }), 'deaf', 'before a board has loaded');
});

test('an awake session shows its command with Copy and how to leave it running', () => {
  const bg = sheet(BG, 'awake');
  assert.match(text(bg), /^Running To join, run this in a terminal on the Mac that runs the hub: claude attach 3f9a1c7e Copy/);
  assert.match(text(sheet(BG, 'working')), /^Thinking To join, .* claude attach 3f9a1c7e Copy/);
  assert.match(bg, /<code[^>]*>claude attach 3f9a1c7e<\/code>/);
  assert.match(bg, /data-join-copy/);
  assert.doesNotMatch(bg, /data-join-wake/);
  assert.match(text(bg), /Running/);
  assert.match(text(bg), /← \(agent view\) or Ctrl\+Z \(shell\) leaves it running/);
  assert.doesNotMatch(text(bg), /\/exit/);
});

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test('an asleep session shows its command greyed with no button, since only a wait starts it, and starting shows the standard spinner with no text', () => {
  const asleep = sheet(STOPPED, 'asleep');
  assert.match(asleep, /class="join-cmd asleep"/);
  assert.doesNotMatch(asleep, /<button[^>]*class="join-(wake|copy)"/);
  assert.match(text(asleep), /^Asleep To join.* The command works once it’s running\./);
  const paused = sheet(STOPPED, 'paused', { limitResets: new Date().toISOString() });
  assert.match(paused, /class="join-cmd asleep"/, 'at the usage limit a stopped session has no command to run either');
  assert.doesNotMatch(paused, /data-join-copy/);
  const starting = sheet(BG, 'starting');
  assert.match(starting, /<button[^>]*aria-busy="true"[^>]*disabled[^>]*><\/button>/);
  assert.match(starting, /aria-label="Starting"/);
  assert.doesNotMatch(starting, /data-join-copy/);
});

test('with the server down the sheet keeps the saved command with Copy and has no Wake', () => {
  const down = sheet(BG, 'down');
  assert.match(down, /<code[^>]*>claude attach 3f9a1c7e<\/code>/);
  assert.match(down, /data-join-copy/);
  assert.doesNotMatch(down, /Wake/);
  assert.match(text(down), /Server not answering/);
  assert.match(text(down), /From the saved copy/);
});

test('a board with no session shows no command and no Exit and says when one starts, and one not listening keeps the command with Copy', () => {
  const lines = { asleep: 'Asleep No session is running.', down: 'Server not answering From the saved copy, while the server doesn’t answer. No session is running.',
    waking: 'Waking up A new session is starting.', deaf: 'Not listening It isn’t hearing the board. No session is running, and the hub can’t start one.' };
  for (const [state, line] of Object.entries(lines)) {
    const none = sheet(null, state);
    assert.doesNotMatch(none, /<code|<button/);
    assert.equal(text(none), `${line} The command to join it appears here once it runs.`);
  }
  const deaf = sheet(BG, 'deaf');
  assert.match(deaf, /data-join-copy/);
  assert.match(text(deaf), /Not listening/);
});

// [The orchestrator's waits are in its one sheet](../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)
test('each state says what it does to the tasks listed under it, in its own colour, and nothing where it holds none', () => {
  const says = (state, options) => {
    const line = ui.joinSheet(BG, state, { limitResets: new Date().toISOString(), ...options }).state.match(/<p class="orch-says ?(\w*)">([^]*?)<\/p>/);
    return line && [line[1], text(line[2])];
  };
  const waits = { waits: true };
  assert.deepEqual([says('working', waits), says('awake', waits), says('awake')], [null, null, null]);
  assert.deepEqual(['waking', 'starting'].map((s) => says(s, waits)), Array(2).fill(['', 'It takes these once it’s running.']));
  assert.deepEqual([says('asleep', waits), says('asleep')], [['', 'The hub starts it for these.'], null]);
  assert.deepEqual(says('deaf', waits), ['danger', 'It isn’t hearing the board, so these stay here.']);
  assert.deepEqual(says('loggedout', waits), ['danger', 'Claude is logged out: tap Reauth on the hub page . These wait until you do.']);
  assert.match(ui.joinSheet(BG, 'loggedout').state, /<a href="\/_hub\/">the hub page<\/a>\.<\/p>$/);
  assert.match(says('paused', waits)[1], /^Claude’s usage limit is reached, so it can’t answer until /);
  const busy = { ...waits, busy: true };
  assert.deepEqual(says('working', busy), ['notice', 'This Mac is busy. That doesn’t hold these; new builds and test runs wait until it’s normal.']);
  assert.equal(says('deaf', busy)[0], 'danger', 'a fault is never hidden by a busy host');
});

// [One Orchestrator row holds its state, joining it and Restart](../docs/adr/2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md)
test('the sheet says how full the context window is under the state, in its tone, only while a session holds one', () => {
  const justNow = new Date().toISOString();
  const hoursAgo = new Date(Date.now() - 2 * 3600_000).toISOString();
  assert.equal(ui.contextLine({ window: 61.6, tone: null, at: justNow }), '<p class="orch-ctx">Context window 62% used</p>');
  assert.equal(ui.contextLine({ window: 84, tone: 'notice', at: hoursAgo }), '<p class="orch-ctx notice stale">Context window 84% used, read 2 h ago</p>');
  assert.deepEqual([ui.contextLine(null), ui.contextLine(undefined), ui.contextLine({ percent: 3 })], ['', '', '']);
  const shown = (join, state) => sheet(join, state, { context: '<p>CTX</p>' }).includes('CTX');
  assert.deepEqual(['working', 'awake', 'asleep', 'deaf', 'down', 'starting', 'waking'].map((s) => shown(BG, s)), [true, true, true, true, true, false, false]);
  assert.deepEqual(['asleep', 'down'].map((s) => shown(null, s)), [false, false]);
});

// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
test('the sheet ends in a red Exit under its one hint while a session runs, whatever its state, or one that stopped left the board not listening; while it goes it reads Exiting…, disabled, and a failure says why below it', () => {
  const offers = (join, state) => /data-exit/.test(sheet(join, state));
  assert.ok(Object.keys(ui.JOIN_STATES).every((s) => offers(BG, s)));
  assert.deepEqual(['deaf', 'down', 'asleep', 'waking', 'starting', 'loggedout'].map((s) => offers(STOPPED, s)), [true, false, false, false, false, false]);
  assert.deepEqual(['asleep', 'waking', 'down', 'deaf'].map((s) => offers(null, s)), [false, false, false, false]);
  const running = sheet(BG, 'awake');
  assert.match(text(running), /It will restart automatically when needed\. Exit$/);
  assert.equal(running.match(/restart automatically/g).length, 1);
  assert.match(running, /<button type="button" class="filled-danger" data-exit><svg/);
  const exiting = sheet(BG, 'working', { exiting: true });
  assert.match(exiting, /<button type="button" class="filled-danger" data-exit disabled><svg[^]*?<\/svg><span>Exiting…<\/span>/);
  assert.match(text(exiting), /^Thinking To join.* claude attach 3f9a1c7e Copy/, 'the rest stays as it was');
  assert.match(sheet(BG, 'awake', { failed: 'session <1> did not stop' }), /<\/button><p class="orch-failed" role="alert">session &lt;1&gt; did not stop<\/p><\/div>$/);
});

test('while a wait starts it the sheet and the menu row read Waking up with the grey pulsing dot, counted from when the wait began', () => {
  const wakingSince = new Date(Date.now() - 3.3 * 60_000).toISOString();
  const waking = sheet(STOPPED, 'waking', { wakingSince, context: '<p>CTX</p>' });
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
  assert.match(row('working'), /it-blue[\s\S]*Thinking/);
  assert.match(row('awake'), /it-green[\s\S]*Running/);
  assert.match(row('asleep'), /it-grey[\s\S]*Asleep/);
  assert.match(row('starting'), /it-orange[\s\S]*Starting/);
  assert.match(row('down'), /it-red[\s\S]*Not answering/);
  assert.match(row('deaf'), /it-red[\s\S]*Not listening/);
  assert.match(row('loggedout'), /it-red[\s\S]*Logged out/);
  assert.deepEqual(plain(Object.keys(ui.JOIN_STATES).sort()), ['asleep', 'awake', 'deaf', 'down', 'loggedout', 'paused', 'starting', 'waking', 'working']);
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
test("the board menu lists Filters, Orchestrator and Settings in that order, with no Pause, no Restart and no divider, Settings the link the shell opens as Board Settings", () => {
  const menu = ui.boardMenu('awake', { settings: true });
  assert.deepEqual(plain([...menu.matchAll(/<\/svg><span>([^<]+)<\/span>/g)].map((m) => m[1])), ['Filters', 'Orchestrator', 'Settings']);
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
  assert.doesNotMatch(ui.boardMenu('awake', { settings: true }), /aria-disabled/);
});

// [The orchestrator's waits are in its one sheet](../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)
// docs/adr/2026-12-26-0848-the-waits-count-is-plain-text.md
test("the menu's Orchestrator row ends in how many tasks wait on it, plain text, and in its state alone at 0", () => {
  const row = (waiting) => ui.boardMenu('awake', { waiting }).match(/<button [^>]*data-join-open[^]*?<\/button>/)[0];
  assert.match(row(4), /Running<\/span><\/span><span class="menu-count" title="4 waiting">4<\/span><\/button>$/);
  assert.equal(text(row(0)), 'Orchestrator Running');
});
