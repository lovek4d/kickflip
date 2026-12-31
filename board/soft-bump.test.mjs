// [What blocks a bumped task gets a soft bump](../docs/adr/2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md):
// which tasks have one, its place in each queue, and the page's drawing of it. The mark itself is ui.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { at as homeAt, board, onHome, read, site, write } from './board-fixture.mjs';
import { boardHold } from './board-hold.mjs';
import { buildBoard, launchesDue, pullOf } from './domain.mjs';
import { queuedAsks } from './land-queue.mjs';
import { rankOn, settleRanks } from './owner-marks.mjs';
import { RANK, rankOf } from './page-enums.mjs';
import { builtBoard } from './snapshot.mjs';
import { orchestratorWaits } from './wait-order.mjs';
import { holdOn, usageGate } from '../shared/usage-gate.mjs';

const at = (m) => `2026-12-30T10:${String(m).padStart(2, '0')}:00.000Z`;
const ready = (id, m, more = {}) => ({ id, title: `feat: ${id}`, phase: 'ready', created: at(m), ready_at: at(m), ...more });
const bump = (id, m = 40, kind = 'card-bump') => ({ id: `${kind}-${id}-${m}`, ts: at(m), kind, data: { key: `w/${id}` } });
const built = (items, events = [], more = {}) => buildBoard(/** @type {any} */ ({ fromWaves: false, events, threads: {}, now: Date.parse(at(59)), files: [{ slug: 'w', itemFile: { internal: true, items } }], ...more })).items;
const softOf = (items) => Object.fromEntries(items.filter((i) => i.softBumps).map((i) => [i.id, [...i.softBumps].map((b) => b.ref)]).sort());
const order = (items) => items.map((i) => i.id);

// A1 is blocked by B1, and B1 by C1. P1 is the oldest and in no chain.
const chain = [ready('P1', 1), ready('A1', 2, { deps: ['B1'] }), ready('B1', 3, { deps: ['C1'] }), ready('C1', 4)];

test('every task down the chain of a bumped one is soft-bumped, after the bumped and before the rest', () => {
  const items = built(chain, [bump('A1')]);
  assert.deepEqual(softOf(items), { B1: ['A1'], C1: ['A1'] });
  assert.deepEqual(order(items), ['A1', 'B1', 'C1', 'P1']);
  assert.deepEqual(order(built(chain)), ['P1', 'A1', 'B1', 'C1']);
});

test('the unbump, the end of the block and the bumped task closing each put the order back', () => {
  assert.deepEqual(softOf(built(chain, [bump('A1'), bump('A1', 41, 'card-unbump')])), {});
  const [p, a, b, c] = chain;
  assert.deepEqual(softOf(built([p, { ...a, deps: [] }, b, c], [bump('A1')])), {});
  assert.deepEqual(softOf(built([p, { ...a, lane: 'done', closed_at: at(50) }, b, c], [bump('A1')])), {});
  const middleDone = built([p, a, { ...b, lane: 'done', closed_at: at(50) }, c], [bump('A1')]);
  assert.deepEqual(softOf(middleDone), {}, 'what blocked a task now done holds nothing up');
});

test('a task that blocks several bumped ones names each, and one with a bump of its own is bumped, not soft-bumped', () => {
  const items = [ready('A1', 1, { deps: ['C1'] }), ready('B1', 2, { deps: ['C1'] }), ready('C1', 3, { deps: ['D1'] }), ready('D1', 4)];
  assert.deepEqual(softOf(built(items, [bump('A1'), bump('B1')])), { C1: ['A1', 'B1'], D1: ['A1', 'B1'] });
  const own = built(items, [bump('A1'), bump('C1')]);
  assert.deepEqual(softOf(own), { D1: ['A1', 'C1'] });
  assert.equal(rankOf(own.find((i) => i.id === 'C1')), RANK.bumped);
});

test('a loop of blocks ends', () => {
  const loop = [ready('A1', 1, { deps: ['B1'] }), ready('B1', 2, { deps: ['C1'] }), ready('C1', 3, { deps: ['A1'] })];
  assert.deepEqual(softOf(built(loop, [bump('A1')])), { B1: ['A1'], C1: ['A1'] });
});

test('a forced task passes nothing on, and one in the middle of a bumped chain stays forced while the chain goes on', () => {
  const [p, a, b, c] = chain;
  const forced = { force_run: at(45) };
  assert.deepEqual(softOf(built([p, { ...a, ...forced }, b, c])), {});
  const items = built([p, a, { ...b, ...forced }, c], [bump('A1')]);
  assert.deepEqual(order(items), ['B1', 'A1', 'C1', 'P1']);
});

test('the pull takes a soft-bumped task after the bumped ones and ahead of one readied earlier, and a blocker not ready still waits for its Start', () => {
  const items = built([...chain, ready('X1', 20)], [bump('A1'), bump('X1')]);
  assert.deepEqual(pullOf(items).queue, ['w/X1', 'w/C1', 'w/P1']);
  assert.deepEqual(launchesDue(items).filter((d) => d.run === 'pull').map((d) => [d.key, d.rank]), [['w/X1', RANK.bumped], ['w/C1', RANK.soft], ['w/P1', 0]]);
  const [p, a, b] = chain;
  const unstarted = built([p, a, b, { id: 'C1', title: 'feat: C1', phase: 'discussing', created: at(4) }], [bump('A1')]);
  assert.deepEqual(softOf(unstarted), { B1: ['A1'], C1: ['A1'] });
  assert.deepEqual(pullOf(unstarted).queue, ['w/P1']);
});

test('a busy host holds a soft-bumped task', () => {
  const gate = usageGate(/** @type {any} */ ({ now: Date.parse(at(59)), machine: { state: 'busy', since: at(50) } }));
  const launchHolds = { claude: { build: holdOn(gate, 'claude', true), other: holdOn(gate, 'claude') } };
  const items = built([ready('A1', 2, { deps: ['C1'] }), ready('C1', 4)], [bump('A1')], { launchHolds });
  assert.equal(boardHold(items, { launchHolds }, launchesDue(items)), 'busy');
});

test("the orchestrator's waits put a soft-bumped task's after the bumped ones' and before the rest", () => {
  const wait = (key, more = {}) => ({ key, ref: key, title: key, lane: 'todo', waits: [{ kind: 'calls', since: at(1), picked: null, next: 'Verify' }], ...more });
  const items = [wait('plain'), wait('soft', { softBumps: [{ key: 'w/A1', ref: 'A1' }] }), wait('bumped', { bumpedAt: at(9) })];
  assert.deepEqual(orchestratorWaits({ items }).map((w) => w.key), ['bumped', 'soft', 'plain']);
});

test("a waiting land takes its task's rank as its chain changes, and the queue says why it is ahead", async (t) => {
  onHome(t);
  const audit = site('audit');
  const file = site('audit', 'data', 'items.json');
  const log = site('audit', 'data', 'events.jsonl');
  const items = (deps) => write(file, { ...read(file), items: [
    { id: 'S1', title: 'feat: S1', lane: 'progress', deps }, { id: 'S2', title: 'feat: S2', lane: 'progress' }, { id: 'S3', title: 'feat: S3', lane: 'progress' }] });
  items(['S2']);
  const queue = homeAt('kickflip', 'land.queue');
  t.after(() => fs.rmSync(queue, { recursive: true, force: true }));
  const ask = (id, n) => write(`${queue}/${String(n).padStart(15, '0')}-00000${n}-${process.pid}`, { card: id, site: audit, key: `audit/${id}`, first: 0 });
  ask('S3', 1);
  ask('S2', 2);
  const settled = async () => { await settleRanks(audit, (await builtBoard(audit)).items); return (await queuedAsks('land')).map((a) => [a.card, a.first]); };
  assert.deepEqual(await settled(), [['S3', 0], ['S2', 0]]);
  write(log, `${JSON.stringify({ id: 'b1', ts: at(40), kind: 'card-bump', data: { key: 'audit/S1' } })}\n`);
  assert.equal(await rankOn(audit, 'audit/S2'), RANK.soft);
  assert.deepEqual(await settled(), [['S2', RANK.soft], ['S3', 0]]);
  assert.match((await board('land', 'queue')).out, /^1\. .*S2 \(soft-bumped\)\n2\. .*S3\n$/);
  items([]);
  assert.deepEqual(await settled(), [['S3', 0], ['S2', 0]], 'the block ended');
});

test('a tap drawn before the board answers gives the order the board will', () => {
  const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout });
  for (const name of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-order.js', 'ui-progress-bar.js', 'app-sends.js', 'ui-snapshot.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${name}`, import.meta.url), 'utf8'), context);
  const { tapped } = context.BoardUI;
  const tap = (kind, key, fields) => ({ kind, key, sendId: `${kind}-${key}`, ts: at(41), ...(fields ? { fields } : {}) });
  const same = (drawn, board) => assert.deepEqual([order(drawn), softOf(drawn)], [order(board), softOf(board)]);
  const bumped = built(chain, [bump('A1')]);
  same(tapped(built(chain), [tap('card-bump', 'w/A1')]), bumped);
  same(tapped(bumped, [tap('card-unbump', 'w/A1')]), built(chain));
  same(tapped(bumped, [tap('card-bump', 'w/C1')]), built(chain, [bump('A1'), bump('C1')]));
  const [p, a, b, c] = chain;
  same(tapped(bumped, [tap('card-block', 'w/A1', { dep: 'w/B1', on: false })]), built([p, { ...a, deps: [] }, b, c], [bump('A1')]));
  same(tapped(built([p, { ...a, deps: [] }, b, c], [bump('A1')]), [tap('card-block', 'w/A1', { dep: 'w/B1', on: true })]), bumped);
  const untouched = bumped.find((i) => i.id === 'C1');
  assert.equal(tapped(bumped, [tap('card-bell', 'w/P1', { on: true })]).find((i) => i.id === 'C1'), untouched, 'a tap that moves no chain leaves the other cards be');
});
