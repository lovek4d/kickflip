// [A wait on a launch a hold keeps is the board's until the hold ends](../docs/adr/2026-12-24-1221-a-wait-on-a-launch-a-hold-keeps-is-the-boards.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits, RESUME_GRACE, REWAKE_AFTER, waitsStep } from './domain.mjs';

const base = Date.parse('2026-12-21T10:00:00.000Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();
const GRACE = RESUME_GRACE / 60000;
const REMIND = REWAKE_AFTER / 60000;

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

const waitsAt = (min, { landHeld = FREE, main = resumed, item = {}, launch = {}, events = [], alive = {}, prs = {} } = {}) => orchestratorWaits(buildBoard({
  now: base + min * 60000, owner: {}, events, threads: {}, working: {}, prs, landHeld, launch, alive,
  files: [{ slug: 'w', agents: { A1: { main } }, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', ...item }] } }],
}));
// The waits check at each minute, as server.mjs stepWaits makes it, → [kind, minute] for each wake, and the last check.
const run = (minutes, more) => {
  const woke = [];
  let step = { waits: [], againAt: null };
  for (const min of minutes) {
    step = waitsStep(step.waits, waitsAt(min, more(min)), at(min), step.againAt);
    woke.push(...[...step.waking, ...step.again].map((w) => [w.kind, min]));
  }
  return { woke, waits: step.waits, resuming: woke.filter(([kind]) => kind === 'resuming') };
};
const minutes = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test('a build sent back while a hold keeps its launch wakes nobody until the hold ends, and is owed from then', () => {
  for (const [name, landHeld] of Object.entries(HOLDS)) {
    const lifted = 80;
    const more = (min) => ({ landHeld: min < lifted ? landHeld : FREE });
    const held = run(minutes(0, lifted - 1), more);
    assert.deepEqual(held.woke, [], name);
    assert.deepEqual(held.waits.map((w) => [w.kind, w.owed, w.tone]).sort(), [['checking', null, 'grey'], ['resuming', null, 'grey']], name);
    const { woke, waits, resuming } = run(minutes(0, lifted + GRACE + REMIND), more);
    assert.equal(woke[0][1], lifted + GRACE, name);
    assert.deepEqual(resuming, [['resuming', lifted + GRACE], ['resuming', lifted + GRACE + REMIND]], name);
    for (const w of waits) assert.equal(w.owed, iso(lifted), `${name}: ${w.kind}`);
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
  for (const w of waits) assert.equal(w.owed, iso(30), w.kind);
});

const owedOf = (waits) => Object.fromEntries(waits.map((w) => [w.kind, w.owed]));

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

test("a task with nothing building it is the board's while a hold keeps its restart", () => {
  const unowned = (landHeld) => waitsAt(60, { landHeld, main: { ...started, done: iso(-60) }, item: { lane_at: iso(-95) }, launch: { stuckBefore: iso(58) } })
    .filter((w) => w.kind === 'unowned').map((w) => w.owed !== null);
  assert.deepEqual(unowned(FREE), [true]);
  assert.deepEqual(unowned(HOLDS['a usage pause']), [false]);
});
