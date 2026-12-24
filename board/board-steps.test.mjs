// [A step the board doesn't take in 15 minutes is the orchestrator's](../docs/adr/2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardSteps } from './board-steps.mjs';
import { buildBoard, launchesDue, orchestratorWaits, waitsStep } from './domain.mjs';
import { needsOrchestrator } from './wait-step.mjs';
import { usageGate } from '../shared/usage-gate.mjs';
import { clock } from '../hub/schedule.mjs';

const base = Date.parse('2026-12-23T10:00:00.000Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();
const open = usageGate({});
const paused = usageGate(/** @type {any} */ ({ boardPause: '2999-01-01T00:00:00.000Z' }));

// hub/T-1649's case: a reopened task's verified build, its builder's record closed, with no landers.json entry.
const built = ({ land = { state: 'verified', since: iso(-60) }, item = {}, landHeld = {}, landers = {}, landSkips = {}, owner = {}, min = 0 } = {}) => buildBoard({
  now: base + min * 60000, owner, events: [], threads: {}, working: {}, prs: {}, landHeld, landers, landSkips,
  files: [{ slug: 'w', agents: { A1: { main: { kind: 'claude', label: 'Builder', started: iso(-90), done: iso(-60), verified: { at: iso(-60) } } } },
    itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', land, ...item }] } }],
});

// One server check of the stored list, as server.mjs stepWaits makes it.
const check = (stored, min, more = {}, gate = open, due = null) => {
  const board = built({ ...more, min });
  const waits = boardSteps(orchestratorWaits(board), board.items, due ?? launchesDue(board.items, { now: base + min * 60000 }), gate);
  return waitsStep(stored, waits, at(min));
};
// The checks at each minute, → the minutes a wait woke at and the last check.
/** @param {number[]} minutes @param {(min: number) => any} [more] @param {(min: number) => any} [gate] @param {any} [due] */
const run =(minutes, more = () => ({}), gate = () => open, due = null) => {
  const woke = [];
  let stored = [];
  let step;
  for (const min of minutes) {
    step = check(stored, min, more(min), gate(min), due);
    stored = step.waits;
    woke.push(...step.waking.map((w) => [w.kind, min]), ...step.again.map((w) => ['again', min]));
  }
  return { woke, step };
};

test('a verified build nothing holds and nothing takes wakes once at 15 minutes', () => {
  const { woke, step } = run([0, 1, 14, 15, 16]);
  assert.deepEqual(woke, [['checking', 15]]);
  const [wait] = step.waits;
  assert.equal(wait.owed, iso(15));
  assert.ok(needsOrchestrator(wait));
  assert.match(wait.next, /land run w\/A1/);
  assert.match(wait.next, /file the cause/);
});

test('the build stays the board\'s under 15 minutes', () => {
  const { step } = run([0, 14]);
  assert.equal(step.waits[0].owed, null);
});

test('a build held for a known reason never wakes', () => {
  const held = {
    'a running lander': { landers: { 'w/A1': { verified: iso(-60), alive: true, pid: 1 } } },
    'a block': { item: { blocked_until: 'the release ships' } },
    'a land already running': { landSkips: { 'w/A1': { step: 'running' } } },
    'GitHub\'s limit': { land: { state: 'verified', since: iso(-60), limited: iso(600) } },
    'a running land': { land: { state: 'landing', since: iso(-60), run: { pid: 1 } } },
  };
  for (const [name, more] of Object.entries(held)) {
    const { woke, step } = run([0, 15, 30, 60], () => more);
    assert.deepEqual(woke.filter(([kind]) => kind === 'checking'), [], name);
    for (const w of step.waits.filter((x) => x.kind === 'checking')) assert.equal(w.owed, null, name);
  }
});

test('a land held for GitHub\'s limit says when it resets by the board\'s day, not the clock\'s', () => {
  const land = { state: 'verified', since: iso(-60), limited: iso(600) };
  const [card] = built({ land }).items;
  assert.equal(card.landLine.words, `Landing held: GitHub rate limited, resets at ${clock(at(600), at(0))}`);
});

test('a check the board has running never wakes', () => {
  const land = { state: 'checking', since: iso(-60), check: { at: iso(-60) } };
  const { woke } = run([0, 15, 60], () => ({ land, landers: { 'w/A1': { verified: iso(-60), alive: true, pid: 1 } } }));
  assert.deepEqual(woke, []);
});

test('the 15 minutes start when a hold ends', () => {
  const landers = { 'w/A1': { verified: iso(-60), alive: true, pid: 1 } };
  const { woke } = run([0, 20, 60, 61, 75, 76], (min) => (min < 61 ? { landers } : {}));
  assert.deepEqual(woke, [['checking', 76]]);
});

test('a land taken in time never wakes', () => {
  const landers = { 'w/A1': { verified: iso(-60), alive: true, pid: 1 } };
  const { woke } = run([0, 1, 30, 60], (min) => (min ? { landers } : {}));
  assert.deepEqual(woke, []);
});

test('a pickup from before the wait was owed does not keep it from waking', () => {
  const waits = [{ key: 'w/A1', ref: 'A1', title: 'One', kind: 'checking', since: iso(-60), owed: null, picked: iso(-50), next: 'held', free: 'take it' }];
  const first = waitsStep([], waits, at(0));
  const step = waitsStep(first.waits, waits, at(15));
  assert.deepEqual(step.waking.map((w) => w.kind), ['checking']);
  assert.equal(step.waits[0].picked, null);
  assert.equal(step.waits[0].next, 'take it');
});

const launch = (run_, more = {}) => ({ run: run_, key: 'w/A1', kind: 'claude', bumped: false, planner: false, from: iso(-5), ...more });
const card = (more = {}) => ({ key: 'w/A1', ref: 'A1', title: 'One', lane: 'todo', created: iso(-90), agents: [], ...more });
// The checks of a card with a launch due and no other wait, → the minutes it woke at and the last check.
const launches = (due, { gate = open, items = [card()], minutes = [0, 14, 15, 16], waits = [] } = {}) => {
  const woke = [];
  let step = { waits: [] };
  for (const min of minutes) {
    step = waitsStep(step.waits, boardSteps(waits, items, [due], gate), at(min));
    woke.push(...step.waking.map((w) => [w.kind, min]));
  }
  return { woke, step };
};

test('a launch the board has due and doesn\'t make wakes once at 15 minutes', () => {
  for (const run_ of ['planner', 'brief', 'unlaunched', 'rebase', 'fix', 'resume', 'helper', 'relaunch']) {
    const { woke, step } = launches(launch(run_, { planner: ['planner', 'brief'].includes(run_) }));
    assert.deepEqual(woke, [['launch', 15]], run_);
    assert.match(step.waits[0].next, /audit w\/A1/, run_);
    assert.equal(step.waits[0].since, iso(-5), run_);
  }
});

test('a launch a hold keeps never wakes, and one the hold lets through does', () => {
  const busy = usageGate(/** @type {any} */ ({ machine: { state: 'busy', since: iso(0) } }));
  assert.deepEqual(launches(launch('brief', { planner: true }), { gate: paused }).woke, []);
  assert.deepEqual(launches(launch('helper'), { gate: busy }).woke, []);
  assert.deepEqual(launches(launch('brief', { planner: true }), { gate: busy }).woke, [['launch', 15]]);
});

test('a pull, a restart, a rerun, and a launch on a stalled or Done card are not this wait\'s', () => {
  for (const run_ of ['pull', 'restart', 'rerun']) assert.deepEqual(launches(launch(run_)).step.waits, [], run_);
  for (const more of [{ stalled: 'why' }, { lane: 'done' }]) assert.deepEqual(launches(launch('brief'), { items: [card(more)] }).step.waits, []);
});

test('a resume marked for a land fix is the board\'s until it lasts, and its builder resume takes it by hand', () => {
  const wait = { key: 'w/A1', ref: 'A1', title: 'One', kind: 'land-fix', since: iso(-60), owed: null, picked: null, next: 'x' };
  const items = [{ key: 'w/A1', ref: 'A1', title: 'One', lane: 'progress', land: { state: 'fixing' }, agents: [{ name: 'main', rerun: { at: iso(0) } }] }];
  const [free] = boardSteps([wait], items, [], open);
  assert.match(free.free, /builder resume w\/A1/);
  for (const held of [{ blocked: true }, { busyHold: {} }]) assert.equal(boardSteps([wait], [{ ...items[0], ...held }], [], open)[0].free, undefined);
  assert.equal(boardSteps([wait], items, [], paused)[0].free, undefined);
});
