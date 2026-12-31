import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { forceRuns, gateFor, usageGate, readUsageGate, limitStop, setPauseAt, setKeepGoing, setHubPause, heldUsageEvent, builderPick, heldFor, holdOn, holdsWork, launchHeldWords, onlyBusyHolds, tasksInProgressCap, pauseReasonFor, pauseReason, pausedLine, pausedWords } from './usage-gate.mjs';
import { readClaudeModel, setClaudeModel, readOrchestratorModel, setOrchestratorModel } from './hub-settings.mjs';
import { tempDir } from './temp-dir.mjs';
import { FOREVER } from '../hub/duration.mjs';
import { toneOf } from '../hub/usage.mjs';

const now = Date.parse('2026-11-01T21:00:00Z');
const until = new Date(now + 3600_000).toISOString();
const week = new Date(now + 86400_000).toISOString();
const win = (used_percentage, resets_at = until, state = 'live') => ({ used_percentage, resets_at, state });
const reading = (five = 90, seven = 40) => ({ five_hour: win(five), seven_day: win(seven, week) });
const gate = (extra = {}) => usageGate({ now, claude: reading(), ...extra });

function fixture(t) {
  const home = tempDir('usage-gate-');
  const dir = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
  const settings = () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  return { home, dir, write, settings };
}

// [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
test('the limit is a live window at 100%, until the last such window resets, whatever the line or Pause hub say', () => {
  const limit = (claude, extra = {}) => gate({ claude, ...extra }).limit_resets_at;
  assert.deepEqual([limit(reading(99, 99)), limit(reading(100, 40)), limit(reading(40, 100)), limit(reading(100, 100))], [null, until, week, week]);
  for (const extra of [{ pauseAt: 100 }, { hubPause: FOREVER }]) assert.equal(limit(reading(100, 40), extra), until);
  assert.equal(limit(reading(100, 40), { now: Date.parse(until) }), null, 'the reset ends it');
  assert.equal(limit({ five_hour: win(100, until, 'stale') }), null);
  assert.equal(limit(null), null);
});

// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
test('nothing holds a task on Force run but its own agent\'s usage at 100%, and every other task is held as before', () => {
  const machine = { state: 'busy', reason: 'load high' };
  const calm = { claude: reading(20, 20) };
  const all = (g, forced) => ['claude', 'codex'].map((kind) => [holdOn(gateFor(g, forced), kind, true), holdOn(gateFor(g, forced), kind)]);
  const [free, paused] = [[null, null], ['paused', 'paused']];
  for (const [what, g, past, held] of /** @type {[string, any, any[], any[]][]} */ ([
    ['Pause hub', gate({ ...calm, hubPause: FOREVER }), ['pause', 'pause'], [paused, paused]],
    ['a busy Mac', gate({ ...calm, machine }), ['busy', 'busy'], [['busy', null], ['busy', null]]],
    ['the usage pause', gate(), ['usage', null], [paused, free]],
    ["Codex's own", gate({ ...calm, codex: reading(95) }), [null, 'usage'], [free, paused]],
    ['all three', gate({ hubPause: FOREVER, machine }), ['pause', 'pause'], [['busy', 'paused'], ['busy', 'paused']]],
    ['none', gate(calm), [null, null], [free, free]],
  ])) {
    assert.deepEqual(all(g, true), [free, free], `${what}: forced`);
    assert.deepEqual(all(g, false), held, `${what}: any other`);
    assert.deepEqual(['claude', 'codex'].map((kind) => forceRuns(g, kind)), past.map((p) => ({ past: p, until: null })), what);
  }
  const limit = gate({ claude: reading(40, 100), hubPause: FOREVER, machine });
  assert.deepEqual(all(limit, true), [paused, free], "Claude's limit holds only Claude");
  assert.deepEqual([forceRuns(limit, 'claude').until, forceRuns(limit, 'codex').until], [week, null]);
  assert.equal(launchHeldWords(gateFor(limit, true), 'claude', true), 'usage limit', 'not the pause it runs past');
  assert.match(pauseReasonFor(gateFor(limit, true), 'claude'), /100%/);
  assert.equal(gateFor(gate({ pauseAt: 100, claude: reading(100) }), true).state, 'paused', 'at the limit with the pause line Off');
  assert.equal(gateFor(gate({ claude: reading(100), keepGoing: { window: 'five_hour', until } }), true).state, 'normal', 'past the limit on extra usage');
  assert.deepEqual(all(gate({ ...calm, codex: reading(100) }), true), [free, paused], "Codex's limit holds only Codex");
});

test("a window Claude goes on past on extra usage is no limit, by the last run's word in it, else by Keep going for it", () => {
  const limit = (five, seven, extra = {}) => gate({ claude: { five_hour: five, seven_day: seven }, ...extra }).limit_resets_at;
  const said = (w, on) => ({ ...w, extra_usage: { on, at: until } });
  const [five, seven, calm] = [win(100), win(100, week), win(40, week)];
  const keepGoing = { window: 'five_hour', until };
  assert.deepEqual([limit(said(five, true), calm), limit(said(five, false), calm)], [null, until]);
  assert.deepEqual([limit(said(five, true), seven), limit(five, said(seven, true))], [week, until], 'each window by itself');
  assert.equal(limit(five, calm, { keepGoing }), null, 'no run said, so Keep going does');
  assert.equal(limit(said(five, false), calm, { keepGoing }), until, 'a run refused extra usage, whatever Keep going says');
  assert.equal(limit(five, calm, { keepGoing: { ...keepGoing, near: true } }), until, 'one near the line lifts only the halved cap');
  assert.equal(limit(five, seven, { keepGoing }), week, 'it covers its own window only');
});

test('the line defaults to 90, includes equality,checks the five-hour window first and Off never pauses either tool', () => {
  assert.deepEqual(gate(), { pause_at: 90, state: 'paused', manual: null, window: 'five_hour', used: 90, resets_at: until, limit_window: null, limit_resets_at: null, near: null, codex: { past: false, window: null, used: null, resets_at: null }, machine: { state: 'normal', reason: null }, paused: true, banner: { kind: 'paused', until, text: 'Work paused: Claude’s 5‑hour usage is at 90%. Resumes at {until}.' } });
  assert.equal(gate({ claude: reading(89, 89) }).state, 'normal');
  assert.equal(gate({ claude: reading(99, 99) }).window, 'five_hour');
  assert.equal(gate({ claude: reading(40, 95) }).window, 'seven_day');
  assert.equal(gate({ pauseAt: 50, claude: reading(50) }).state, 'paused');
  assert.equal(gate({ pauseAt: 1, claude: reading(1, 0) }).state, 'paused');
  assert.equal(gate({ pauseAt: 1, claude: reading(0, 0) }).state, 'normal');
  for (const pauseAt of [1, 49, 93, 100]) assert.equal(gate({ pauseAt }).pause_at, pauseAt);
  for (const pauseAt of [undefined, null, '95', 0, 101, 92.5]) assert.equal(gate({ pauseAt }).pause_at, 90);
  // A line that is no round number: it pauses there, and the near band starts twice its buffer under 100.
  assert.equal(gate({ pauseAt: 97, claude: reading(96, 20) }).state, 'normal');
  assert.equal(gate({ pauseAt: 97, claude: reading(97, 20) }).state, 'paused');
  assert.equal(gate({ pauseAt: 97, claude: reading(94, 20) }).near.from, 94);
  const off = gate({ pauseAt: 100, claude: reading(100, 100), codex: reading(100, 100) });
  assert.equal(off.state, 'normal');
  assert.equal(off.codex.past, false);
});

test('only live windows count and a passing reset ends the pause, independently for each window', () => {
  for (const state of ['stale', 'reset']) assert.equal(gate({ claude: { five_hour: win(99, until, state) } }).state, 'normal');
  assert.equal(gate({ claude: null }).state, 'normal');
  assert.equal(gate({ now: Date.parse(until) }).state, 'normal');
  assert.equal(gate({ now: Date.parse(until), claude: reading(95, 95) }).window, 'seven_day');
});

test('Keep going covers exactly the paused Claude window until its reset and never changes Codex', () => {
  const keepGoing = { window: 'five_hour', until };
  assert.equal(gate({ keepGoing }).state, 'going');
  assert.equal(gate({ keepGoing, claude: { five_hour: win(95, new Date(Date.parse(until) + 30_000).toISOString()), seven_day: win(20, week) } }).state, 'going');
  assert.equal(gate({ keepGoing, now: Date.parse(until) }).state, 'normal');
  assert.equal(gate({ keepGoing, claude: reading(40, 95) }).state, 'paused');
  assert.equal(gate({ keepGoing: { ...keepGoing, until: week } }).state, 'paused');
  assert.equal(gate({ keepGoing: { ...keepGoing, until: 'bad' } }).state, 'paused');
  const codex = gate({ claude: reading(20), codex: reading(20, 92), keepGoing });
  assert.equal(codex.state, 'normal');
  assert.deepEqual(codex.codex, { past: true, window: 'seven_day', used: 92, resets_at: week });
  assert.equal(gate({ codex: { five_hour: win(99, until, 'stale') } }).codex.past, false);
});

// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
test('each kind of agent is held by its own usage: Claude by the pause, Codex past its line, and a planner kind as Claude', () => {
  const claudePaused = gate();
  const codexPast = gate({ claude: reading(20), codex: reading(20, 92) });
  assert.deepEqual(['claude', 'codex', 'grill'].map((k) => heldFor(claudePaused, k)), [true, false, true]);
  assert.deepEqual(['claude', 'codex', 'prototype'].map((k) => heldFor(codexPast, k)), [false, true, false]);
  assert.equal(heldFor(gate({ keepGoing: { window: 'five_hour', until } }), 'claude'), false, 'Keep going lets Claude go');
  assert.match(pauseReasonFor(claudePaused, 'claude'), /^Work is paused: Claude's 5-hour usage is at 90%/);
  assert.equal(pauseReasonFor(codexPast, 'codex'), `Codex is paused: its weekly usage is at 92%, past the 90% line. Resumes at ${week}.`);
});

// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md
test('within twice the buffer of the line the gate is near, and near the line the cap is half of it rounded up', () => {
  assert.equal(gate({ claude: reading(79, 20) }).near, null);
  assert.deepEqual(gate({ claude: reading(80, 20) }).near, { window: 'five_hour', used: 80, resets_at: until, from: 80, going: false });
  assert.equal(gate({ claude: reading(40, 85) }).near.window, 'seven_day');
  assert.equal(gate({ pauseAt: 80, claude: reading(60, 20) }).near.from, 60);
  assert.equal(gate({ pauseAt: 100, claude: reading(99, 99) }).near, null, 'Off has no band');
  assert.equal(gate().near, null, 'past the line it is paused, not near');
  assert.equal(gate({ claude: { five_hour: win(85, until, 'stale') } }).near, null);
  const near = gate({ claude: reading(85, 20) });
  assert.deepEqual([1, 4, 5, 6, 10].map((cap) => tasksInProgressCap(near, cap)), [1, 2, 3, 3, 5]);
  assert.deepEqual([1, 5].map((cap) => tasksInProgressCap(gate({ claude: reading(70, 20) }), cap)), [1, 5], 'under the band the cap is whole');
  assert.equal(tasksInProgressCap(gate(), 5), 5, 'past the line the pause holds, not the cap');
  assert.equal(near.state, 'normal');
  assert.deepEqual(['claude', 'grill', 'codex'].map((k) => heldFor(near, k)), [false, false, false], 'near the line nothing is held, only the cap');
  assert.equal(heldFor(gate(), 'claude'), true);
});

// [Every number on the hub page can be typed, and the pause line goes down to 1](../docs/adr/2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md)
test('the near band starts twice the buffer under 100 and no sooner than halfway to the line', () => {
  for (const [line, from] of [[1, 1], [40, 20], [49, 25], [60, 30], [66, 33], [67, 34], [68, 36], [90, 80]]) {
    assert.equal(gate({ pauseAt: line, claude: reading(from - 1, 0) }).near, null, `under ${from}% of a ${line}% line`);
    // At 1% the band starts at the line itself, so it pauses there.
    if (from < line) assert.equal(gate({ pauseAt: line, claude: reading(from, 0) }).near.from, from, `a ${line}% line`);
  }
});

test("Keep going near the line restores the full cap until the window's reset, and never lifts the pause at the line", () => {
  const keepGoing = { window: 'five_hour', until, near: true };
  const going = gate({ claude: reading(85, 20), keepGoing });
  assert.deepEqual([going.near.going, tasksInProgressCap(going, 5)], [true, 5]);
  assert.equal(tasksInProgressCap(gate({ claude: reading(40, 85), keepGoing }), 5), 3, 'it covers only its own window');
  assert.equal(gate({ keepGoing }).state, 'paused');
  assert.equal(tasksInProgressCap(gate({ claude: reading(85, 20), keepGoing: { window: 'five_hour', until } }), 5), 3, "the line's Keep going isn't the band's");
});

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
test('Pause hub pauses all new work until its end, over the usage pause and Keep going', () => {
  const later = new Date(now + 7200_000).toISOString();
  const calm = { claude: reading(20, 20) };
  assert.deepEqual(gate({ ...calm, hubPause: later }), { pause_at: 90, state: 'paused', manual: 'hub', window: null, used: null, resets_at: later, limit_window: null, limit_resets_at: null, near: null, codex: { past: false, window: null, used: null, resets_at: null }, machine: { state: 'normal', reason: null }, paused: true, banner: { kind: 'manual', until: later, text: 'Work paused: you paused the hub. Resumes at {until}.' } });
  assert.equal(gate({ hubPause: later }).manual, 'hub', 'over the usage pause');
  assert.equal(gate({ hubPause: later, keepGoing: { window: 'five_hour', until } }).state, 'paused', 'Keep going lifts only the usage pause');
  for (const ended of [new Date(now).toISOString(), 'bad', null]) assert.equal(gate({ ...calm, hubPause: ended }).state, 'normal');
  const ended = gate({ claude: reading(20, 95), hubPause: later, now: Date.parse(later) });
  assert.deepEqual([ended.manual, ended.state], [null, 'paused'], 'an ended Pause hub leaves the usage pause');
  const hub = gate({ ...calm, hubPause: later });
  assert.deepEqual(['claude', 'codex', 'grill'].map((k) => heldFor(hub, k)), [true, true, true], 'it holds Codex too');
  const words = `Work is paused: the owner paused the hub until ${later}. Pause hub in Hub settings resumes it.`;
  assert.deepEqual([pauseReason(hub), pauseReasonFor(hub, 'codex')], [words, words]);
  assert.deepEqual([launchHeldWords(hub, 'claude'), pausedWords(hub)], ['hub paused', 'hub paused']);
  assert.equal(pausedLine(hub), `usage paused ${later} manual hub`);
  assert.equal(pausedLine(gate()), `usage paused ${until} five_hour 90%`);
});

// docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md
// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
test('a busy host holds a builder agent of every kind, lets every other agent through, and words it after a pause', (t) => {
  const busy = { state: 'busy', reason: 'memory pressure critical' };
  const calm = { claude: reading(20, 20) };
  const held = gate({ ...calm, machine: busy });
  assert.deepEqual([held.state, held.machine], ['normal', busy], 'the usage pause stays its own state');
  assert.deepEqual(gate(calm).machine, { state: 'normal', reason: null });
  assert.deepEqual(['claude', 'codex'].map((k) => heldFor(held, k, true)), [true, true]);
  assert.deepEqual(['claude', 'codex', 'grill'].map((k) => heldFor(held, k)), [false, false, false], 'only a launch that says it builds is held');
  assert.equal(heldFor(gate({ machine: busy }), 'claude'), true, 'a usage pause holds every agent');
  assert.equal(heldFor(gate({ ...calm, machine: busy, hubPause: FOREVER }), 'claude'), true, 'so does Pause hub');
  assert.deepEqual([holdsWork(held), holdsWork(gate(calm)), holdsWork(gate())], [true, false, true]);
  assert.equal(heldFor(gate({ machine: busy, keepGoing: { window: 'five_hour', until } }), 'claude', true), true, 'Keep going lifts only the usage pause');
  // docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md: busy is above paused, as on the logo.
  assert.deepEqual([holdOn(held, 'claude', true), holdOn(gate({ machine: busy }), 'claude', true), holdOn(gate({ machine: busy }), 'claude'), holdOn(gate(), 'claude', true), holdOn(gate(calm), 'claude', true)], ['busy', 'busy', 'paused', 'paused', null]);
  assert.deepEqual([launchHeldWords(held, 'claude'), launchHeldWords(gate({ machine: busy }), 'claude'), launchHeldWords(held, 'claude', true), launchHeldWords(gate({ machine: busy, hubPause: FOREVER }), 'claude', true)], [null, 'usage limit', 'host busy', 'hub paused']);
  assert.deepEqual([onlyBusyHolds(held, 'claude'), onlyBusyHolds(gate({ machine: busy }), 'claude'), onlyBusyHolds(gate(calm), 'claude')], [true, false, false]);
  const words = 'Work is paused: the host is busy (memory pressure critical). It starts again when the host eases.';
  assert.equal(pauseReason(held), words);
  assert.equal(pauseReasonFor(held, 'claude'), words);
  assert.equal(pauseReasonFor(held, 'codex'), words);
  assert.match(pauseReason(gate({ machine: busy })), /^Work is paused: Claude's 5-hour usage/, 'a pause is worded first');
  assert.match(pauseReasonFor(gate({ claude: reading(20), codex: reading(20, 92), machine: busy }), 'codex'), /^Codex is paused/);
  const f = fixture(t);
  assert.deepEqual(readUsageGate({ home: f.home, now }).machine, { state: 'normal', reason: null });
  f.write('machine-state.json', { state: 'busy', cause: 'load high',reason: 'load high', since: new Date(now).toISOString(), at: new Date(now).toISOString() });
  assert.deepEqual(readUsageGate({ home: f.home, now }).machine, { state: 'busy', cause: 'load high',reason: 'load high', since: new Date(now).toISOString() });
});

test('a Forever Pause hub lasts until it is lifted and says so', () => {
  const forever = gate({ claude: reading(20, 20), hubPause: 'forever', now: now + 365 * 86_400_000 });
  assert.deepEqual([forever.state, forever.manual, forever.resets_at], ['paused', 'hub', 'forever']);
  assert.equal(pauseReason(forever), 'Work is paused: the owner paused the hub until the owner resumes it. Pause hub in Hub settings resumes it.');
  assert.equal(pausedLine(forever), 'usage paused forever manual hub');
});

test('the file reader reads Pause hub from settings, and its writer keeps the other settings', async (t) => {
  const f = fixture(t);
  f.write('settings.json', { rules: ['kept'] });
  assert.equal(await setHubPause('3h', { home: f.home, now: new Date(now) }), new Date(now + 3 * 3600_000).toISOString());
  assert.deepEqual(f.settings(), { rules: ['kept'], paused_until: new Date(now + 3 * 3600_000).toISOString() });
  assert.equal(readUsageGate({ home: f.home, now }).manual, 'hub');
  assert.equal(await setHubPause('forever', { home: f.home, now: new Date(now) }), 'forever');
  assert.deepEqual(f.settings(), { rules: ['kept'], paused_until: 'forever' });
  assert.equal(readUsageGate({ home: f.home, now }).resets_at, 'forever');
  for (const choice of ['0h', '31d', 'soon']) await assert.rejects(() => setHubPause(choice, { home: f.home, now: new Date(now) }), { status: 400 });
  assert.equal(await setHubPause('off', { home: f.home, now: new Date(now) }), null);
  assert.deepEqual(f.settings(), { rules: ['kept'] });
  assert.equal(readUsageGate({ home: f.home, now }).state, 'normal');
});

test('the file reader follows setting changes and resets while writes preserve other settings', async (t) => {
  const f = fixture(t);
  assert.equal(readUsageGate({ home: f.home, now }).state, 'normal');
  f.write('usage.json', { claude: { at: new Date(now).toISOString(), ...reading(92) } });
  f.write('settings.json', { rules: ['kept'], notifications: { on: false } });
  assert.equal(readUsageGate({ home: f.home, now }).state, 'paused');
  await setKeepGoing('on', { home: f.home, now });
  assert.deepEqual(f.settings().keepGoing, { window: 'five_hour', until });
  assert.equal(readUsageGate({ home: f.home, now }).state, 'going');
  await setKeepGoing('off', { home: f.home });
  assert.equal(f.settings().keepGoing, undefined);
  assert.equal(readUsageGate({ home: f.home, now }).state, 'paused');
  await setPauseAt('95', { home: f.home });
  assert.equal(readUsageGate({ home: f.home, now }).state, 'normal');
  await setKeepGoing('on', { home: f.home, now });
  assert.deepEqual(f.settings().keepGoing, { window: 'five_hour', until, near: true }, 'near the line, Keep going lifts the halved cap');
  assert.equal(readUsageGate({ home: f.home, now }).near.going, true);
  await setKeepGoing('off', { home: f.home });
  await setPauseAt('100', { home: f.home });
  await assert.rejects(() => setKeepGoing('on', { home: f.home, now }), { status: 409 });
  await setPauseAt('95', { home: f.home });
  await assert.rejects(() => setKeepGoing('wrong', { home: f.home, now }), { status: 400 });
  for (const value of [undefined, '', null, '90.0', ' 90', '093', '01', 92.5, 0, -1, 101]) await assert.rejects(() => setPauseAt(value, { home: f.home }), { status: 400, message: 'pause-at takes a whole number from 1 to 100' });
  assert.deepEqual(f.settings(), { rules: ['kept'], notifications: { on: false }, pauseAt: 95 });
  for (const value of ['1', 49, '50', 93, '100']) {
    await setPauseAt(value, { home: f.home });
    assert.equal(f.settings().pauseAt, Number(value));
  }
  await setPauseAt(90, { home: f.home });
  assert.equal(readUsageGate({ home: f.home, now: Date.parse(until) }).state, 'normal');
});

test('CLI reads without a hub and changes the line and Keep going directly', (t) => {
  const f = fixture(t);
  const bin = path.join(f.home, 'bin');
  fs.mkdirSync(bin);
  const run = (...args) => spawnSync(process.execPath, [new URL('../bin/kickflip.mjs', import.meta.url).pathname, 'usage-gate', ...args], { env: { ...process.env, HOME: f.home, PATH: bin, KICKFLIP_HUB_PORT: '1' }, encoding: 'utf8' });
  const read = (...args) => { const r = run(...args); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  assert.equal(read().pause_at, 90);
  for (const value of ['{', 'null', '[]', '"bad"']) { fs.writeFileSync(path.join(f.dir, 'settings.json'), value); assert.equal(read().pause_at, 90); }
  assert.deepEqual(read().codex, { past: false, window: null, used: null, resets_at: null });
  assert.equal(read('pause-at', '85').pause_at, 85);
  assert.equal(read('pause-at', '86').pause_at, 86);
  assert.equal(run('pause-at', '86.5').status, 2);
  assert.equal(read('pause-at', '1').pause_at, 1);
  assert.equal(run('pause-at', '0').status, 2);
  read('pause-at', '86');
  assert.equal(run('keep-going').status, 1);
  const reset = new Date(Date.now() + 3600_000).toISOString();
  f.write('usage.json', { claude: { at: new Date().toISOString(), five_hour: win(88, reset) } });
  assert.equal(read().state, 'paused');
  assert.equal(read('keep-going').state, 'going');
  assert.equal(read('stop').state, 'paused');
  assert.equal(read('pause-at', '100').state, 'normal');
});

test('only the hub work kinds are held', () => {
  for (const kind of ['card-unblocked', 'overnight-triage', 'owner-check-broken', 'release-failed', 'suite-passed']) assert.equal(heldUsageEvent(JSON.stringify({ kind })), true);
  for (const kind of ['ask', 'item-message', 'owner-answer', 'ping', 'usage-resumed', 'rules', 'unknown']) assert.equal(heldUsageEvent(JSON.stringify({ kind })), false);
  assert.equal(heldUsageEvent('broken'), false);
});

test('the reader exposes Codex past the line only while effective share is on', async (t) => {
  const f = fixture(t);
  const bin = path.join(f.home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.mkdirSync(path.join(f.home, '.codex'));
  fs.writeFileSync(path.join(f.home, '.codex', 'auth.json'), '{}');
  const logs = path.join(f.home, '.codex', 'sessions', '2026', '11', '01');
  fs.mkdirSync(logs, { recursive: true });
  const log = path.join(logs, 'rollout-a.jsonl');
  fs.writeFileSync(log, JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 91, resets_at: Date.parse(until) / 1000 } } } }) + '\n');
  fs.utimesSync(log, new Date(now), new Date(now));
  const oldPath = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => { process.env.PATH = oldPath; });
  const read = () => readUsageGate({ home: f.home, now });
  const pick = () => { const { inputs, ...picked } = builderPick({ home: f.home, now }); return picked; };
  assert.deepEqual(read().codex, { past: true, window: 'five_hour', used: 91, resets_at: until });
  assert.deepEqual(pick(), { kind: 'claude', model: 'opus', reason: `Codex is at 91%, past the 90% line until ${until}. Claude model is Auto and the task isn't small.` });
  f.write('settings.json', { codexShare: 'off' });
  assert.equal(read().codex.past, false);
  assert.deepEqual(pick(), { kind: 'claude', model: 'opus', reason: "Codex share is off. Claude model is Auto and the task isn't small." });
  f.write('settings.json', { pauseAt: 95, codexShare: 'on' });
  assert.equal(read().codex.past, false);
  assert.deepEqual(pick(), { kind: 'codex', reason: 'Codex share is on and Codex is under the 95% line.' });
  await setPauseAt(90, { home: f.home });
  assert.equal(read().codex.past, true);
  fs.rmSync(path.join(f.home, '.codex', 'auth.json'));
  assert.equal(read().codex.past, false);
  assert.deepEqual(pick(), { kind: 'claude', model: 'opus', reason: "Codex isn't logged in on the host. Claude model is Auto and the task isn't small." });
});

// docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md
test("the hub's Claude model decides a Claude build's model: Auto gives a small card Sonnet and a card's own model wins, Opus and Sonnet force it, and Codex builds take none", (t) => {
  const f = fixture(t);
  const oldPath = process.env.PATH;
  process.env.PATH = path.join(f.home, 'bin');
  t.after(() => { process.env.PATH = oldPath; });
  const pick = (card, settings) => {
    if (settings) f.write('settings.json', settings);
    const { model, reason } = builderPick({ home: f.home, now, card });
    return [model, reason.replace("Codex isn't installed on the host. ", '')];
  };
  assert.deepEqual(pick({}), ['opus', "Claude model is Auto and the task isn't small."]);
  assert.deepEqual(pick({ size: 'large' }), ['opus', "Claude model is Auto and the task isn't small."]);
  assert.deepEqual(pick({ size: 'small' }), ['sonnet', 'Claude model is Auto and the task is small.']);
  assert.deepEqual(pick({ size: 'small', model: 'opus' }), ['opus', 'Claude model is Auto and the task asks for Claude Opus.']);
  assert.deepEqual(pick({ model: 'sonnet' }), ['sonnet', 'Claude model is Auto and the task asks for Claude Sonnet.']);
  for (const card of [{}, { size: 'small' }, { model: 'sonnet' }]) assert.deepEqual(pick(card, { claudeModel: 'opus' }), ['opus', 'Claude model is Opus.']);
  for (const card of [{}, { size: 'large' }, { model: 'opus' }]) assert.deepEqual(pick(card, { claudeModel: 'sonnet' }), ['sonnet', 'Claude model is Sonnet.']);
  assert.deepEqual(pick({ size: 'small' }, { claudeModel: 'bad' }), ['sonnet', 'Claude model is Auto and the task is small.']);

  fs.mkdirSync(path.join(f.home, 'bin'));
  fs.writeFileSync(path.join(f.home, 'bin', 'codex'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.mkdirSync(path.join(f.home, '.codex'));
  fs.writeFileSync(path.join(f.home, '.codex', 'auth.json'), '{}');
  f.write('settings.json', { claudeModel: 'sonnet' });
  const { inputs, ...picked } = builderPick({ home: f.home, now, card: { size: 'small' } });
  assert.deepEqual(picked, { kind: 'codex', reason: 'Codex share is on and Codex is under the 90% line.' });
});

// docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md
test('a pick names the inputs it read, as far as it read them', (t) => {
  const f = fixture(t);
  const oldPath = process.env.PATH;
  process.env.PATH = path.join(f.home, 'bin');
  t.after(() => { process.env.PATH = oldPath; });
  f.write('settings.json', { claudeModel: 'auto' });
  assert.deepEqual(builderPick({ home: f.home, now, card: { size: 'small' } }).inputs, { codex: 'not installed', claudeModel: 'auto', size: 'small', cardModel: null });
  fs.mkdirSync(path.join(f.home, 'bin'));
  fs.writeFileSync(path.join(f.home, 'bin', 'codex'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  fs.mkdirSync(path.join(f.home, '.codex'));
  fs.writeFileSync(path.join(f.home, '.codex', 'auth.json'), '{}');
  f.write('settings.json', { codexShare: 'off', claudeModel: 'sonnet' });
  assert.deepEqual(builderPick({ home: f.home, now, card: { model: 'opus' } }).inputs, { codex: 'usable', claudeModel: 'sonnet', size: null, cardModel: 'opus', codexShare: 'off' });
  f.write('settings.json', { claudeModel: 'auto' });
  assert.deepEqual(builderPick({ home: f.home, now }).inputs, {
    codex: 'usable', claudeModel: 'auto', size: null, cardModel: null, codexShare: 'on', pauseAt: 90, codexUsage: { past: false, window: null, used: null, resets_at: null },
  });
});

test('setClaudeModel saves opus, auto or sonnet beside the other hub settings and refuses anything else', async (t) => {
  const f = fixture(t);
  f.write('settings.json', { codexShare: 'off' });
  assert.equal(readClaudeModel(f.home), 'auto');
  for (const value of ['opus', 'sonnet', 'auto']) {
    assert.equal(await setClaudeModel(value, f.home), value);
    assert.deepEqual(f.settings(), { codexShare: 'off', claudeModel: value });
    assert.equal(readClaudeModel(f.home), value);
  }
  for (const value of [undefined, '', 'Opus', 'haiku', 'toString']) {
    await assert.rejects(() => setClaudeModel(value, f.home), { message: 'claude-model takes opus, auto or sonnet', status: 400 });
  }
  assert.deepEqual(f.settings(), { codexShare: 'off', claudeModel: 'auto' });
});

test('setOrchestratorModel saves opus or sonnet beside the other hub settings, reads opus by default, and refuses anything else', async (t) => {
  const f = fixture(t);
  f.write('settings.json', { claudeModel: 'auto' });
  assert.equal(readOrchestratorModel(f.home), 'opus');
  for (const value of ['sonnet', 'opus']) {
    assert.equal(await setOrchestratorModel(value, f.home), value);
    assert.deepEqual(f.settings(), { claudeModel: 'auto', orchestratorModel: value });
    assert.equal(readOrchestratorModel(f.home), value);
  }
  for (const value of [undefined, '', 'auto', 'Sonnet', 'haiku']) {
    await assert.rejects(() => setOrchestratorModel(value, f.home), { message: 'orchestrator-model takes opus or sonnet', status: 400 });
  }
});

// [A usage bar turns orange by twice the buffer left or 10% left, and red at the buffer](../docs/adr/2026-12-30-2213-a-usage-bar-turns-orange-by-twice-the-buffer-or-10-percent-left.md)
test('with no buffer a bar at 95% is orange, while no banner shows and tasks in progress keep the full cap', () => {
  const calm = gate({ claude: reading(95, 95), pauseAt: 100 });
  assert.equal(toneOf('live', 95, 100), 'high');
  assert.deepEqual([calm.state, calm.near, calm.banner, tasksInProgressCap(calm, 5)], ['normal', null, null, 5]);
});

test('the gate words its banner: paused, going, near, near with Keep going, manual, and none when calm', () => {
  const keep = { window: 'five_hour', until };
  const b = (extra) => gate(extra).banner;
  assert.deepEqual([95, 84, 50].map((n) => gate({ claude: reading(n) }).paused), [true, false, false]);
  assert.equal(gate({ claude: reading(95), keepGoing: keep }).paused, false, 'Keep going lifts the pause');
  assert.equal(gate({ hubPause: 'forever' }).paused, true);
  assert.equal(b({ claude: reading(50) }), null);
  assert.deepEqual(b({ claude: reading(95) }), { kind: 'paused', until, text: 'Work paused: Claude’s 5‑hour usage is at 95%. Resumes at {until}.' });
  assert.deepEqual(b({ claude: reading(10, 95) }), { kind: 'paused', until: week, text: 'Work paused: Claude’s weekly usage is at 95%. Resumes {until}.' });
  assert.deepEqual(b({ claude: reading(95), keepGoing: keep }), { kind: 'going', until, text: 'Past the buffer: spending usage until {until}' });
  assert.deepEqual(b({ claude: reading(84) }), { kind: 'near', until, text: 'Approaching usage limit, reducing parallel tasks in progress' });
  assert.deepEqual(b({ claude: reading(84), keepGoing: { ...keep, near: true } }), { kind: 'near-going', until, text: 'Approaching usage limit: tasks in progress back to the full cap until {until}' });
  assert.deepEqual(b({ hubPause: 'forever' }), { kind: 'manual', until: 'forever', text: 'Work paused: you paused the hub until you resume.' });
});

// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
test('only the busy host holds a build when no pause on its kind would hold it too', () => {
  const machine = { state: 'busy', reason: 'load high' };
  const read = (more) => ['claude', 'codex'].map((kind) => onlyBusyHolds(gate({ claude: reading(20), codex: reading(20), machine, ...more }), kind));
  assert.deepEqual(read({}), [true, true]);
  assert.deepEqual(read({ hubPause: 'forever' }), [false, false]);
  assert.deepEqual(read({ claude: reading(95) }), [false, true], 'a usage pause on Claude holds its builds past the busy host too');
  assert.deepEqual(read({ machine: undefined }), [false, false]);
});

test('limitStop is a run log’s limit stop, unless Keep going covers the window it stopped on', (t) => {
  const { home, write } = fixture(t);
  const log = path.join(home, 'run.log');
  fs.writeFileSync(log, JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Date.parse(until) / 1000 } }) + '\n');
  assert.equal(limitStop(log, { home, now }), until);
  write('settings.json', { keepGoing: { window: 'five_hour', until: new Date(Date.parse(until) + 30_000).toISOString() } });
  assert.equal(limitStop(log, { home, now }), null, 'Keep going on for that window: no pause');
  write('settings.json', { keepGoing: { window: 'five_hour', until: week } });
  assert.equal(limitStop(log, { home, now }), until, 'Keep going for a later window leaves this one');
  write('settings.json', { keepGoing: { window: 'five_hour', until, near: true } });
  assert.equal(limitStop(log, { home, now }), until, 'Keep going near the line lifts only the halved cap');
  assert.equal(limitStop(null, { home, now }), null);
});
