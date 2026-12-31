// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md):
// the mark on a card, what it does to the board's launches, lands and lines, and who sets it. The gate a forced card
// reads is usage-gate.test.mjs's, each kind of launch launch-attempt.test.mjs's, and the server's pull headless.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, board, lines, onHome, read, site, write } from './board-fixture.mjs';
import { boardHold } from './board-hold.mjs';
import { boardSteps } from './board-steps.mjs';
import { recordOwnerTap } from './cards.mjs';
import { buildBoard, launchesDue, pauseWork, pullOf } from './domain.mjs';
import { forceStands } from './forced.mjs';
import { isForced, rankOn } from './owner-marks.mjs';
import { RANK, laneOrder } from './page-enums.mjs';
import { ownerKind } from './sign-in-paths.mjs';
import { HOST_BUSY, untilHostEases } from './test-runs.mjs';
import { forceRuns, gateFor, holdOn, launchHeldWords, usageGate } from '../shared/usage-gate.mjs';

const NOW = Date.parse('2026-12-29T15:00:00.000Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const RESETS = ago(-60);
const FORCED = { force_run: ago(5) };
const START = { go_ahead: { by: 'tap', at: ago(80) } };
const ready = (id, more = {}) => ({ id, title: `feat: ${id}`, phase: 'ready', created: ago(90), ready_at: ago(60), ...START, ...more });
const building = (id, more = {}) => ({ id, title: `feat: ${id}`, lane: 'progress', created: ago(90), ...START, ...more });
const run = (more = {}) => ({ main: { kind: 'claude', label: 'Builder', started: ago(30), session: { id: 's1', pid: 1, log: 's1.log' }, ...more } });

const gate = (more = {}) => usageGate(/** @type {any} */ ({ now: NOW, ...more }));
const claude = (used) => ({ claude: { five_hour: { used_percentage: used, resets_at: RESETS, state: 'live' } } });
const BUSY = gate({ machine: { state: 'busy', since: ago(5) } });
const PAUSED = gate({ hubPause: 'forever' });
const USED = gate(claude(95));
const LIMIT = gate({ ...claude(100), hubPause: 'forever' });
const holdsOf = (g) => ({
  landHeld: { claude: launchHeldWords(g, 'claude', true) }, plannersHeld: holdOn(g, 'claude') ? { until: null } : null,
  launchHolds: { claude: { build: holdOn(g, 'claude', true), other: holdOn(g, 'claude') } },
});
const outside = (g) => ({ ...holdsOf(g), forced: { ...holdsOf(gateFor(g, true)), runs: { claude: forceRuns(g, 'claude') } } });
const pausing = (g) => ({ claude: holdOn(g, 'claude') === 'paused' });
const launch = (g) => ({ pausing: pausing(g), pausingForced: pausing(gateFor(g, true)) });
/** @param {any} g @param {any[]} items @param {Record<string, any>} [more] */
const built = (g, items, { agents = {}, ...more } = {}) => buildBoard(/** @type {any} */ ({ now: NOW, fromWaves: false, events: [], threads: {}, ...outside(g), launch: launch(g),
  files: [{ slug: 'w', agents, itemFile: { internal: true, items } }], ...more }));
const lineOf = (g, item, more) => built(g, [item], more).items[0].forceLine;

test('Force run stands from its tap until it is off or its task is done, and a reopened task has none', () => {
  const on = { lane: 'progress', force_run: ago(5) };
  assert.equal(forceStands(on), ago(5));
  assert.equal(forceStands({ lane: 'progress' }), null);
  assert.equal(forceStands({ ...on, lane: 'done' }), null);
  assert.equal(forceStands({ ...on, closed_at: ago(3) }), null, 'reopened');
  assert.equal(forceStands({ ...on, closed_at: ago(8) }), ago(5), 'put on again since');
});

test('a forced task takes no slot and is pulled with none free, ahead of a bumped one, and no other task loses its place', () => {
  const items = [building('B1'), ready('R1'), ready('R2'), ready('R3', FORCED)];
  const bump = [{ id: 'b', ts: ago(1), kind: 'card-bump', data: { key: 'w/R2' } }];
  const pull = (cap, list = items) => pullOf(built(gate(), list, { agents: { B1: run() }, events: bump }).items, { cap });
  assert.deepEqual([pull(1).queue, pull(1).pulls], [['w/R3', 'w/R2', 'w/R1'], ['w/R3']]);
  assert.deepEqual(pull(2).pulls, ['w/R3', 'w/R2'], 'the free slot is still the next one\'s');
  assert.equal(pull(1, [building('B1', FORCED), ready('R1')]).free, 1, 'nor does its build take one');
  assert.deepEqual(pullOf(built(gate(), items).items, { cap: 1, hold: ['w/R3'] }).pulls, [], 'an unanswered triage still holds it');
});

test("a pause asks every running build to stop but a forced one's, which stops only at Claude's limit, and a stopped one resumes past the pause and the cap", () => {
  const held = (g) => (kind, forced) => holdOn(gateFor(g, forced), kind) === 'paused';
  const asked = (g) => pauseWork(built(g, [building('B1'), building('B2', FORCED)], { agents: { B1: run(), B2: run() } }).items, { now: NOW, usageHeld: held(g) }).ask;
  for (const g of [PAUSED, USED]) assert.deepEqual(asked(g), ['w/B1']);
  assert.deepEqual(asked(LIMIT), ['w/B2', 'w/B1']);
  assert.deepEqual(asked(BUSY), []);
  const stopped = { B1: run({ pause: { cause: 'usage', words: 'hub paused', at: ago(9), paused: ago(8) } }), B2: run({ pause: { cause: 'blocked', words: 'blocked', at: ago(9), paused: ago(8) } }) };
  const resumes = (g, more) => launchesDue(built(g, [building('B1', more), building('B2', more)], { agents: stopped }).items, { ...launch(g), cap: 0, now: NOW }).filter((d) => d.run === 'resume').map((d) => [d.key, d.forced]);
  assert.deepEqual(resumes(PAUSED, {}), []);
  assert.deepEqual(resumes(PAUSED, FORCED), [['w/B1', true], ['w/B2', true]]);
  assert.deepEqual(resumes(LIMIT, FORCED), []);
});

test("a forced task's verified build lands past every hold but the limit", () => {
  const agents = { V1: run({ done: ago(3), handed_back: ago(3), verified: { at: ago(2) } }) };
  const verified = (more) => building('V1', { land: { state: 'verified', since: ago(2) }, ...more });
  const step = (g, more) => built(g, [verified(more)], { agents }).items[0].land.hold?.step;
  const free = step(gate(), {});
  for (const g of [BUSY, PAUSED, USED]) assert.equal(step(g, FORCED), free);
  assert.equal(step(LIMIT, FORCED), step(LIMIT, {}));
});

test('its line says what it runs past in orange, and what it still waits for', () => {
  /** @type {(g: any, item?: any, more?: any) => any} */
  const words = (g, item = building('B1', FORCED), more = { agents: { B1: run() } }) => { const line = lineOf(g, item, more); return line && [line.state, line.words]; };
  assert.deepEqual(words(PAUSED), ['runs', 'Running past your pause']);
  assert.deepEqual(words(BUSY), ['runs', 'Running past the busy Mac']);
  assert.deepEqual(words(USED), ['runs', 'Running past the usage pause']);
  assert.equal(words(gate()), null, 'nothing is held');
  assert.equal(words(PAUSED, building('B1')), undefined, 'not on Force run');
  assert.equal(words(PAUSED, { id: 'D1', title: 'An idea', created: ago(9), ...FORCED }, {}), null, 'nothing to run');
  assert.deepEqual(lineOf(LIMIT, building('B1', FORCED), { agents: { B1: run() } }), { state: 'limit', words: 'Force run waits', agent: 'Claude', until: RESETS });
  for (const g of [PAUSED, BUSY, USED]) assert.equal(words(g, ready('R1', FORCED), {}), null, 'a ready one runs past nothing until it starts');
  assert.equal(words(LIMIT, ready('R1', FORCED), {})[0], 'limit');
  const [, blocked] = words(PAUSED, ready('R1', { ...FORCED, blocked_until: 'the release is out' }), {});
  assert.match(blocked, /^Force run waits: blocked until the release is out$/);
  assert.equal(built(PAUSED, [ready('R1', { ...FORCED, deps: ['R2'] }), ready('R2')]).items.find((i) => i.id === 'R1').forceLine.words, 'Force run waits: blocked by R2');
  const planner = { agents: { G1: { main: { kind: 'grill', label: 'Grill planner', started: ago(3) } } } };
  assert.equal(words(BUSY, { id: 'G1', title: 'Grill me', phase: 'discussing', created: ago(9), ...FORCED }, planner), null, 'a busy Mac holds no planner');
});

test("a forced task reads no busy line, and a hold it runs past doesn't grey the board", () => {
  const more = { launch: { ...launch(BUSY) }, hostHold: { cause: 'load', since: ago(5), kinds: ['claude'] } };
  const busy = (item) => built(BUSY, [item], more).items[0].busyHold;
  assert.ok(busy(ready('R1')));
  assert.equal(busy(ready('R1', FORCED)), undefined);
  const heldBy = (g, item) => { const b = built(g, [item]); return boardHold(b.items, /** @type {any} */ ({ ...outside(g), launch: launch(g) }), launchesDue(b.items, { ...launch(g), now: NOW })); };
  assert.deepEqual([heldBy(BUSY, ready('R1')), heldBy(BUSY, ready('R1', FORCED))], ['busy', null]);
  assert.deepEqual([heldBy(PAUSED, ready('R1')), heldBy(PAUSED, ready('R1', FORCED)), heldBy(LIMIT, ready('R1', FORCED))], ['paused', null, 'paused']);
});

test("a forced launch the board doesn't make waits on the orchestrator under a pause, and another's doesn't", () => {
  const steps = (more) => {
    const { items } = built(PAUSED, [building('B1', more)], { agents: { B1: run({ pause: { cause: 'usage', words: 'hub paused', at: ago(9), paused: ago(8) } }) } });
    return boardSteps([], items, [{ run: 'resume', key: 'w/B1', kind: 'claude', builds: true, from: ago(8) }], PAUSED).length;
  };
  assert.deepEqual([steps({}), steps(FORCED)], [0, 1]);
});

const KEY = 'audit/F1';
const audit = () => site('audit');
const item = () => read(site('audit', 'data', 'items.json')).items.find((it) => it.id === 'F1');
const card = (extra = {}) => {
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), items: [...read(file).items, { id: 'F1', title: 'feat: F1', lane: 'progress', ...extra }] });
};
const said = () => lines(site('audit', 'data', 'threads', 'audit__F1.jsonl')).filter((m) => ['forced', 'unforced'].includes(m.command)).map((m) => [m.who, m.text, m.sendId]);
const events = () => { const file = site('audit', 'data', 'events.jsonl'); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''; };

test("the owner's tap turns it on and off with their line in the thread, puts the task's heavy work first, and wakes no session", async () => {
  card();
  const before = events();
  const tap = (on) => recordOwnerTap(audit(), 'card-force', { key: KEY, on, sendId: `s-${on}` });
  assert.deepEqual([await isForced(audit(), KEY), await rankOn(audit(), KEY)], [false, 0]);
  assert.ok(await tap(true));
  assert.equal(await tap(true), null, 'on already');
  assert.deepEqual([await isForced(audit(), KEY), await rankOn(audit(), KEY)], [true, RANK.forced]);
  assert.ok(await tap(false));
  assert.equal(await tap(false), null);
  assert.equal(item().force_run, undefined);
  assert.deepEqual(said(), [['love', 'Force run on', 's-true'], ['love', 'Force run off', 's-false']]);
  assert.equal(events(), before);
  assert.equal(ownerKind('card-force', {}), true, 'only a signed-in device sends it');
});

// [Force run is a group of its own, one step above a bump](../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
test("Force run moves the task's waiting land at once, on and off, a bump of a forced task leaves it forced, and the queue names each", async (t) => {
  onHome(t);
  card();
  const queue = at('kickflip', 'land.queue');
  const ticket = `${queue}/${'1'.padStart(15, '0')}-000000-${process.pid}`;
  write(ticket, { card: 'F1', site: audit(), key: KEY, first: false });
  t.after(() => fs.rmSync(queue, { recursive: true, force: true }));
  const queued = async () => [read(ticket).first, (await board('land', 'queue')).out.trim()];
  const tap = (on) => recordOwnerTap(audit(), 'card-force', { key: KEY, on });
  await tap(true);
  const [rank, forced] = await queued();
  assert.equal(rank, RANK.forced);
  assert.match(forced, /^1\. .*F1 \(Force run\)$/);
  // The orchestrator sees the owner's tap first (refuse-unseen.mjs).
  await board('item', 'thread', KEY, '--site', 'audit');
  await board('item', 'bump', KEY, '--site', 'audit');
  assert.deepEqual(await queued(), [RANK.forced, forced]);
  await tap(false);
  assert.deepEqual(await queued(), [RANK.bumped, forced.replace('Force run', 'bumped')]);
});

test('a lane lists its forced tasks, then its bumped ones, then the rest, each in its own order', () => {
  const it = (key, order, more = {}) => ({ key, lane: 'todo', sortAt: ago(90 - order), order, ...more });
  const items = [it('plain', 0), it('bumped', 1, { bumpedAt: ago(9) }), it('forced', 2, { forcedAt: ago(1) }), it('both', 3, { forcedAt: ago(8), bumpedAt: ago(9) }), it('review', 4, { lane: 'review' })];
  assert.deepEqual(items.sort(laneOrder).map((i) => i.key), ['review', 'forced', 'both', 'bumped', 'plain']);
});

test('a Done task takes no Force run', async () => {
  card({ lane: 'done', closed_at: ago(3) });
  assert.equal(await recordOwnerTap(audit(), 'card-force', { key: KEY, on: true }), null);
  assert.equal(item().force_run, undefined);
});

test("the orchestrator turns it on or off only by the message in which the owner asked", async () => {
  card();
  write(site('audit', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'm1', ts: ago(1), kind: 'item-message', data: { key: KEY, text: 'Force run this one' } })}\n${JSON.stringify({ id: 'c1', ts: ago(1), kind: 'card-bump', data: { key: KEY } })}\n`);
  const force = (...args) => board('item', 'force', KEY, ...args, '--site', 'audit');
  assert.match((await force()).err, /--quote/);
  assert.match((await force('--quote', 'c1')).err, /names none/);
  assert.equal(item().force_run, undefined);
  const on = await force('--quote', 'm1');
  assert.match(on.out, /Force run on/);
  assert.ok(item().force_run);
  assert.match((await force('--quote', 'm1')).err, /already on Force run/);
  assert.match((await force('--quote', 'm1', '--off')).out, /Force run off/);
  assert.equal(item().force_run, undefined);
  assert.deepEqual(said().map(([who, text]) => [who, text]), [['claude', 'Force run on'], ['claude', 'Force run off']]);
});

test("a forced task's test run waits for no busy host, and one turned on while it waits goes on", async (t) => {
  onHome(t);
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const steps = [];
  const say = (l) => steps.push(l);
  assert.equal(await untilHostEases({ say, forced: async () => true, wait: async () => assert.fail('it waits for nothing') }), false);
  assert.deepEqual(steps, []);
  let on = false;
  assert.equal(await untilHostEases({ say, forced: async () => on, wait: async () => { on = true; } }), true);
  assert.deepEqual(steps, [HOST_BUSY]);
});
