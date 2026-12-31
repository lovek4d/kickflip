// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardSteps } from './board-steps.mjs';
import { buildBoard, launchesDue, orchestratorWaits, REMIND_AFTER, waitsStep } from './domain.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

const base = Date.parse('2026-12-21T10:00:00.000Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();
const REMIND = REMIND_AFTER / 60000;

const FREE = usageGate({});
const gate = (more) => usageGate(/** @type {any} */ (more));
const HOLDS = {
  "the hub's pause": gate({ hubPause: '2999-01-01T00:00:00.000Z' }),
  'a busy Mac': gate({ machine: { state: 'busy', since: iso(0) } }),
};

/** @type {any} */
const started = { kind: 'claude', label: 'Builder', started: iso(-90) };
// A handed-back build the orchestrator sent back with builder resume at minute 0.
const resumed = { ...started, done: iso(-30), handed_back: iso(-30), session: { id: 's1', pid: 1, log: 's1.log' }, rerun: { at: iso(0), from: 'orchestrator', text: 'Go on' } };
const { rerun: _, done: __, handed_back: ___, ...running } = resumed;
const failed = (min, main = resumed) => ({ ...main, rerun: { ...main.rerun, failed: { at: iso(min), error: 'spawn claude ENOENT' } } });

const builtAt = (min, { main = resumed, item = {}, launch = {}, alive = {}, prs = {} } = {}) => buildBoard({
  now: base + min * 60000, owner: {}, events: [], threads: {}, working: {}, prs, launch, alive,
  files: [{ slug: 'w', agents: { A1: { main } }, itemFile: { internal: true, repo: 'o/r', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', ...item }] } }],
});
const waitsAt = (min, more) => orchestratorWaits(builtAt(min, more));
// The waits check at each minute, as server.mjs stepWaits makes it, → [kind, minute] for each wake, and the last check.
const run = (minutes, more) => {
  const woke = [];
  let step = { waits: [] };
  for (const min of minutes) {
    const { held = FREE, ...facts } = more(min);
    const board = builtAt(min, facts);
    step = waitsStep(step.waits, boardSteps(orchestratorWaits(board), board.items, launchesDue(board.items, { ...facts.launch, now: base + min * 60000 }), held), at(min));
    woke.push(...[...step.waking, ...step.again].map((w) => [w.kind, min]));
  }
  return { woke, waits: step.waits };
};
const minutes = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const owedOf = (waits) => Object.fromEntries(waits.map((w) => [w.kind, w.owed !== null]));

test('a build sent back and held for an hour wakes nobody, as the hold ends or while the board starts the builds one after another', () => {
  for (const [name, held] of Object.entries(HOLDS)) {
    // The last of several held builds, which the board starts minutes after the hold ended.
    const { woke } = run(minutes(0, 70), (min) => (min < 60 ? { held } : min < 66 ? {} : { main: { ...running, started: iso(66) }, alive: { 'w/A1': true } }));
    assert.deepEqual(woke, [], name);
  }
});

test('three builds sent back and held, then started one after another, wake nobody', () => {
  const startsAt = { A1: 60, A2: 63, A3: 66 };
  const ids = Object.keys(startsAt);
  const woke = [];
  let step = { waits: [] };
  for (const min of minutes(0, 68)) {
    const up = (id) => min >= startsAt[id];
    const board = buildBoard({
      now: base + min * 60000, owner: {}, events: [], threads: {}, working: {}, prs: {}, launch: {}, alive: Object.fromEntries(ids.filter(up).map((id) => [`w/${id}`, true])),
      files: [{ slug: 'w', agents: Object.fromEntries(ids.map((id) => [id, { main: up(id) ? { ...running, started: iso(startsAt[id]) } : resumed }])),
        itemFile: { internal: true, repo: 'o/r', items: ids.map((id) => ({ id, title: `feat: ${id}`, lane: 'progress' })) } }],
    });
    step = waitsStep(step.waits, boardSteps(orchestratorWaits(board), board.items, launchesDue(board.items, { now: base + min * 60000 }), min < 60 ? HOLDS['a busy Mac'] : FREE), at(min));
    woke.push(...[...step.waking, ...step.again].map((w) => [w.key, w.kind, min]));
  }
  assert.deepEqual(woke, []);
});

test('a build sent back whose start fails wakes the orchestrator at once, with the error, and its other waits stay quiet', () => {
  const { woke, waits } = run(minutes(0, 5), (min) => (min < 3 ? {} : { main: failed(3) }));
  assert.deepEqual(woke, [['resuming', 3]]);
  assert.deepEqual(owedOf(waits), { resuming: true, checking: false });
  assert.match(waits.find((w) => w.kind === 'resuming').next, /couldn't start its builder: spawn claude ENOENT\. It tries again/);
});

test('a failed start is reminded of in ten minutes, and its wait ends once a later try starts the build', () => {
  const { woke, waits } = run(minutes(0, 14), (min) => (min < 13 ? { main: failed(0) } : { main: { ...running, started: iso(13) }, alive: { 'w/A1': true } }));
  assert.deepEqual(woke, [['resuming', 0], ['resuming', REMIND]]);
  assert.deepEqual(waits.map((w) => w.kind), []);
});

test("a build sent back that no pass starts, with nothing holding it, is the orchestrator's after 10 minutes", () => {
  const { woke, waits } = run(minutes(0, REMIND + 1), () => ({}));
  assert.deepEqual(woke, [['launch', REMIND]]);
  assert.match(waits.find((w) => w.kind === 'launch').next, /hasn't resumed its builder in 10 minutes.*audit w\/A1/);
  assert.deepEqual(run(minutes(0, 69), (min) => ({ held: min < 60 ? HOLDS['a busy Mac'] : FREE })).woke, [], 'a hold starts the ten minutes over');
});

test('a resume that waits on its last run says which one, and how to end both', () => {
  const main = { ...resumed, rerun: { ...resumed.rerun, waits_on: 31175 } };
  const { woke, waits } = run(minutes(0, REMIND), () => ({ main }));
  assert.deepEqual(woke, [['launch', REMIND]]);
  assert.match(waits.find((w) => w.kind === 'launch').next, /last run \(pid 31175\).*agent stop w\/A1 --agent main ends both/);
  // A failed land's resume, whose wait is the land-fix one.
  const fixing = run(minutes(0, REMIND), () => ({ main, item: { land: { state: 'fixing', since: iso(0), from: 'land', reason: 'a conflict' } } }));
  assert.deepEqual(fixing.woke, [['land-fix', REMIND]]);
  assert.match(fixing.waits.find((w) => w.kind === 'land-fix').next, /pid 31175/);
});

test('a resume marked on a task no launch pass takes it from is owed after 10 minutes, whatever holds', () => {
  const prs = { 'o/r#1': { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {}, headRefOid: 'a'.repeat(40), headRefName: 'b' } };
  const { woke } = run(minutes(0, REMIND), () => ({ held: HOLDS['a busy Mac'], main: { ...resumed, kind: 'install', label: 'install' }, item: { prs: [{ number: 1 }] }, prs }));
  assert.deepEqual(woke, [['launch', REMIND]]);
});

// A tracked build whose process went, which the board relaunches once (dead-run.mjs buildStep).
const tracked = (more = {}) => ({ launch: { tracked: { 'w/A1': { kind: 'claude', pid: 7, relaunched: false, alive: false, limited: false, ...more } } } });
const gone = { ...tracked(), alive: { 'w/A1': false } };

test("a stopped build's waits are the board's while it is due to start again, and a failed start is said once", () => {
  const owed = (more) => owedOf(waitsAt(60, { main: started, ...more }));
  assert.deepEqual(owed(gone), { stale: false });
  assert.deepEqual(owed({ ...gone, item: { unblocked_at: iso(50) } }), { stale: false }, "a block's end adds no wait");
  // A blocker that closed without landing asks whether the task still applies, which no launch answers.
  assert.deepEqual(owed({ ...gone, item: { unblocked_at: iso(50), unblock_check: 'T-9' } }), { unblocked: true });
  // One relaunched already, or that the orchestrator stopped, has no launch to come.
  assert.deepEqual(owed({ ...gone, ...tracked({ relaunched: true }) }), { stale: true });
  assert.deepEqual(owed({ ...gone, main: { ...started, stopped: { at: iso(-10), run: 'build' } } }), { stale: true });
  const [wait, ...rest] = waitsAt(60, { main: started, alive: {}, ...tracked({ pid: null, failed: { at: iso(58), error: 'no claude' } }) }).filter((w) => w.owed !== null);
  assert.deepEqual([wait.kind, wait.since, rest], ['resuming', iso(58), []]);
});

test("a relaunch the board never makes is the orchestrator's after 10 minutes", () => {
  assert.deepEqual(run(minutes(60, 60 + REMIND), () => ({ main: started, ...gone })).woke, [['launch', 60 + REMIND]]);
});

test("a paused build whose resume failed says so, though it still reads paused", () => {
  const pause = { cause: 'usage', words: 'usage limit', at: iso(-20), paused: iso(-19), failed: { at: iso(1), error: 'no claude' } };
  assert.deepEqual(owedOf(waitsAt(2, { main: { ...started, pause } })).resuming, true);
});

test("a task with nothing building it is the board's to restart, and the orchestrator's when nothing holds the restart and it isn't made in 10 minutes", () => {
  const facts = (min) => ({ main: { ...started, done: iso(-60) }, item: { lane_at: iso(-95) }, launch: { stuckBefore: iso(min - 2) } });
  assert.deepEqual(run(minutes(0, REMIND + 1), facts).woke, [['unowned', REMIND]]);
  assert.deepEqual(run(minutes(0, REMIND + 1), (min) => ({ ...facts(min), held: HOLDS["the hub's pause"] })).woke, []);
});
