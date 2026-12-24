// [A wait on a launch a hold keeps is the board's until the hold ends](../docs/adr/2026-12-24-1221-a-wait-on-a-launch-a-hold-keeps-is-the-boards.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardSteps } from './board-steps.mjs';
import { buildBoard, orchestratorWaits, REMIND_AFTER, RESUME_GRACE, waitsStep } from './domain.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

const base = Date.parse('2026-12-21T10:00:00.000Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();
const GRACE = RESUME_GRACE / 60000;
const REMIND = REMIND_AFTER / 60000;

// What holds launches, as snapshot.mjs outsideData's landHeld says it: a bump passes a busy Mac alone.
const HOLDS = {
  'a usage pause': { claude: 'usage paused', bumped: { claude: 'usage paused' } },
  "the hub's pause": { claude: 'hub paused', bumped: { claude: 'hub paused' } },
  'a busy Mac': { claude: 'host busy', bumped: { claude: null } },
};
const FREE = { claude: null, bumped: { claude: null } };

/** @type {any} */
const started = { kind: 'claude', label: 'Builder', started: iso(-90) };
// A handed-back build the orchestrator sent back with builder resume at minute 0.
const resumed = { ...started, done: iso(-30), handed_back: iso(-30), session: { id: 's1', pid: 1, log: 's1.log' }, rerun: { at: iso(0), from: 'orchestrator', text: 'Go on' } };

const builtAt = (min, { landHeld = FREE, main = resumed, item = {}, launch = {}, events = [], alive = {}, prs = {} } = {}) => buildBoard({
  now: base + min * 60000, owner: {}, events, threads: {}, working: {}, prs, landHeld, launch, alive,
  files: [{ slug: 'w', agents: { A1: { main } }, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', ...item }] } }],
});
const waitsAt = (min, more) => orchestratorWaits(builtAt(min, more));
// The waits check at each minute, as server.mjs stepWaits makes it, → [kind, minute] for each wake, and the last check.
const run = (minutes, more) => {
  const woke = [];
  let step = { waits: [] };
  for (const min of minutes) {
    step = waitsStep(step.waits, waitsAt(min, more(min)), at(min));
    woke.push(...[...step.waking, ...step.again].map((w) => [w.kind, min]));
  }
  return { woke, waits: step.waits, resuming: woke.filter(([kind]) => kind === 'resuming') };
};
const owedOf = (waits) => Object.fromEntries(waits.map((w) => [w.kind, w.owed]));
const minutes = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test('a build sent back while a hold keeps its launch wakes nobody until the hold ends, and is owed from then', () => {
  for (const [name, landHeld] of Object.entries(HOLDS)) {
    const lifted = 80;
    const more = (min) => ({ landHeld: min < lifted ? landHeld : FREE });
    const held = run(minutes(0, lifted - 1), more);
    assert.deepEqual(held.woke, [], name);
    assert.deepEqual(held.waits.map((w) => [w.kind, w.owed, w.tone]).sort(), [['checking', null, 'grey'], ['resuming', null, 'grey']], name);
    // Its resuming wait speaks for the build, whose other waits stay the board's while the mark stands.
    const { woke, waits } = run(minutes(0, lifted + GRACE + REMIND), more);
    assert.deepEqual(woke, [['resuming', lifted + GRACE], ['resuming', lifted + GRACE + REMIND]], name);
    assert.deepEqual(owedOf(waits), { resuming: iso(lifted), checking: null }, name);
  }
});

test('a resume the board starts as the hold ends never wakes', () => {
  const { rerun: _, done: __, handed_back: ___, ...running } = resumed;
  const { woke } = run(minutes(0, 90), (min) => (min < 80 ? { landHeld: HOLDS['a usage pause'] } : min < 82 ? {} : { main: { ...running, started: iso(82) }, alive: { 'w/A1': true } }));
  assert.deepEqual(woke, []);
});

test('a hold that comes back starts the time over', () => {
  const { resuming, waits } = run(minutes(0, 40), (min) => ({ landHeld: min < 20 || (min >= 22 && min < 30) ? HOLDS['a usage pause'] : FREE }));
  assert.deepEqual(resuming, [['resuming', 30 + GRACE]]);
  assert.equal(owedOf(waits).resuming, iso(30));
});

test('a resume nothing holds is owed from its mark', () => {
  const { resuming, waits } = run(minutes(0, 10), () => ({}));
  assert.deepEqual(resuming, [['resuming', GRACE]]);
  assert.equal(owedOf(waits).resuming, iso(0));
});

test("a bumped task's resume passes a busy Mac and not a pause", () => {
  const events = [{ id: 'cb', ts: iso(-1), kind: 'card-bump', data: { key: 'w/A1' } }];
  const owed = (landHeld) => owedOf(waitsAt(GRACE, { landHeld, events })).resuming;
  assert.equal(owed(HOLDS['a busy Mac']), iso(0));
  assert.equal(owed(HOLDS['a usage pause']), null);
});

test('a resume the board will never launch is owed whatever holds', () => {
  // On a task that reads In Review, the mark is on no launch the board has due.
  const prs = { 'o/r#1': { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {}, headRefOid: 'a'.repeat(40), headRefName: 'b' } };
  const waits = waitsAt(GRACE, { landHeld: HOLDS['a usage pause'], main: { ...resumed, kind: 'install', label: 'install' }, item: { prs: [{ number: 1 }] }, prs });
  assert.equal(owedOf(waits).resuming, iso(0));
});

// A tracked build whose process went, which the board relaunches once (reviveStep).
const gone = { launch: { tracked: { 'w/A1': { kind: 'claude', pid: 7, relaunched: false, alive: false, limited: false } } }, alive: { 'w/A1': false } };

test("a stopped build's waits are the board's while a hold keeps its relaunch", () => {
  const owed = (more) => Object.fromEntries(waitsAt(60, { main: started, ...more }).map((w) => [w.kind, w.owed !== null]));
  const pause = { landHeld: HOLDS['a usage pause'] };
  assert.deepEqual(owed(gone), { stale: true });
  assert.deepEqual(owed({ ...gone, ...pause }), { stale: false });
  const unblocked = { item: { unblocked_at: iso(50) } };
  assert.deepEqual(owed({ ...gone, ...unblocked }), { unblocked: true });
  assert.deepEqual(owed({ ...gone, ...unblocked, ...pause }), { unblocked: false });
  // A blocker that closed without landing asks whether the task still applies, which no launch answers.
  assert.deepEqual(owed({ ...gone, ...pause, item: { unblocked_at: iso(50), unblock_check: 'T-9' } }), { unblocked: true });
  // One relaunched already, or that the orchestrator stopped, has no launch to come.
  assert.deepEqual(owed({ ...gone, ...pause, launch: { tracked: { 'w/A1': { ...gone.launch.tracked['w/A1'], relaunched: true } } } }), { stale: true });
  assert.deepEqual(owed({ ...gone, ...pause, main: { ...started, stopped: { at: iso(-10), run: 'build' } } }), { stale: true });
});

test("a task with nothing building it is the board's to restart, and the orchestrator's when nothing holds the restart and it isn't made in 10 minutes", () => {
  const built = (min, landHeld) => builtAt(min, { landHeld, main: { ...started, done: iso(-60) }, item: { lane_at: iso(-95) }, launch: { stuckBefore: iso(min - 2) } });
  const woke = (landHeld, gate) => {
    const out = [];
    let step = { waits: [] };
    for (const min of minutes(0, REMIND + 1)) {
      const board = built(min, landHeld);
      step = waitsStep(step.waits, boardSteps(orchestratorWaits(board), board.items, [], gate), at(min));
      out.push(...step.waking.map((w) => [w.kind, min]));
    }
    return out;
  };
  assert.deepEqual(woke(FREE, usageGate({})), [['unowned', REMIND]]);
  assert.deepEqual(woke(HOLDS["the hub's pause"], usageGate(/** @type {any} */ ({ hubPause: '2999-01-01T00:00:00.000Z' }))), []);
});
