// docs/adr/2026-12-17-2200-a-block-holds-only-the-launch.md
// One block check holds the launch and what follows it, and every way a block ends goes through one step that moves the
// card or opens one wait. What a block does past Todo otherwise is block-past-todo.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardWith, home, at, site, write, read, lines, wave, itemOf, threadOf, closeCard } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import * as store from './store.mjs';
import { buildBoard, blockWordsOf, landSkipOf, launchesDue, orchestratorWaits, pullOf } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';

// ---- The waits: stale is a fault only, and a block's end opens the unblocked wait ----
const now = Date.parse('2026-11-22T12:00:00Z');
const stoppedRun = { A1: { main: { kind: 'claude', started: '2026-11-22T10:00:00Z', stopped: { run: 'build', at: '2026-11-22T11:00:00Z' } } } };
const goneRun = { A1: { main: { kind: 'claude', started: '2026-11-22T10:00:00Z', session: { pid: 999999 } } } };
/** @param {object} a1 @param {{ agents?: object, blocker?: string, alive?: object }} [opts] */
const builtOf = (a1, { agents = stoppedRun, blocker = 'progress', alive = {} } = {}) => buildBoard({ now, alive, files: [{ slug: 'w', agents, itemFile: { internal: true, items: [
  { id: 'A1', title: 'feat: one', lane: 'progress', phase: 'ready', ...a1 }, { id: 'B1', title: 'feat: blocker', lane: blocker, phase: 'ready' }] } }] });
const waitsOf = (built) => orchestratorWaits(built).filter((w) => w.key === 'w/A1').map((w) => w.kind);
const a1Of = (built) => built.items.find((i) => i.key === 'w/A1');
// The three blocks, each by name: a task, a condition and the owner's.
const BLOCKS = /** @type {[string, object][]} */ ([['task', { deps: ['B1'] }], ['condition', { blocked_until: 'the API ships' }], ['owner', { held: true }]]);

test('a stopped builder on a card blocked by an open task has no wait and never reads stale', () => {
  const built = builtOf({ deps: ['B1'] });
  assert.deepEqual(waitsOf(built), []);
  assert.equal(a1Of(built).stale, false);
  assert.equal(a1Of(builtOf({ held: true })).stale, false, "the owner's block holds it too");
  assert.deepEqual(waitsOf(builtOf({ blocked_until: 'the API ships' })), []);
});

test("once the block ends, a stopped or gone builder's card has the unblocked wait to restart it, not a stale one", () => {
  for (const [name, agents, alive] of /** @type {[string, object, object][]} */ ([['stopped', stoppedRun, {}], ['gone', goneRun, { 'w/A1': false }]])) {
    const built = builtOf({ deps: ['B1'], unblocked_at: '2026-11-22T11:30:00Z' }, { agents, blocker: 'done', alive });
    const waits = orchestratorWaits(built).filter((w) => w.key === 'w/A1');
    assert.deepEqual(waits.map((w) => w.kind), ['unblocked'], name);
    assert.match(waits[0].next, /^Its block ended and its builder isn't running: restart the build with builder resume w\/A1 --text/);
  }
});

test('a stopped builder with nothing blocking it is stale', () => {
  assert.deepEqual(waitsOf(builtOf({})), ['stale']);
  assert.equal(a1Of(builtOf({})).stale, true);
});

test('a blocker that closed without landing opens a wait to check the task still applies, in Todo too', () => {
  for (const lane of ['todo', 'progress', 'review']) {
    const built = builtOf({ lane, phase: lane === 'todo' ? 'grilling' : 'ready', deps: ['B1'], unblocked_at: '2026-11-22T11:30:00Z', unblock_check: '#9' }, { agents: {}, blocker: 'done' });
    const wait = orchestratorWaits(built).find((w) => w.key === 'w/A1' && w.kind === 'unblocked');
    assert.match(wait?.next ?? '', /^#9 closed without landing, which this task waited on: check it still applies/, lane);
  }
});

test("a blocked staged card keeps its staging wait, and its block's end leaves it owed from its staging", () => {
  const staged = { lane: 'todo', phase: 'staging', staged_at: '2026-11-22T09:00:00Z' };
  assert.deepEqual(waitsOf(builtOf({ ...staged, deps: ['B1'] }, { agents: {} })), ['staging']);
  assert.deepEqual(waitsOf(builtOf({ ...staged, held: true }, { agents: {} })), ['staging']);
  const ended = orchestratorWaits(builtOf({ ...staged, deps: ['B1'], unblocked_at: '2026-11-22T11:30:00Z' }, { agents: {}, blocker: 'done' })).find((w) => w.key === 'w/A1');
  assert.deepEqual([ended.kind, ended.since], ['staging', '2026-11-22T09:00:00Z']);
});

test('a blocked ready card stays ready and the pull skips it; once its block ends the pull takes it and no wait opens', () => {
  const ready = { lane: 'todo', phase: 'ready', size: 'small', notes: 'Build it.', ready_at: '2026-11-22T09:00:00Z' };
  const pullable = (built) => pullOf(built.items).pullable;
  for (const [name, block] of BLOCKS) {
    const blocked = builtOf({ ...ready, ...block }, { agents: {} });
    assert.deepEqual([a1Of(blocked).phase, a1Of(blocked).blocked, a1Of(blocked).ready], ['ready', true, false], name);
    assert.deepEqual(pullable(blocked), [], name);
    assert.deepEqual(waitsOf(blocked), [], `${name}: a blocked ready card owes the orchestrator nothing`);
  }
  assert.deepEqual(pullable(builtOf(ready, { agents: {} })), ['w/A1'], 'the same card unblocked is pullable');
  const ended = builtOf({ ...ready, deps: ['B1'], unblocked_at: '2026-11-22T11:30:00Z' }, { agents: {}, blocker: 'done' });
  assert.deepEqual([pullable(ended), waitsOf(ended)], [['w/A1'], []]);
  const timed = builtOf({ ...ready, unblocked_at: '2026-11-22T11:30:00Z', unblock_timed: true }, { agents: {} });
  assert.deepEqual([pullable(timed), waitsOf(timed)], [['w/A1'], []], 'a pick-up time ending on it opens no wait either');
});

test('a grill brief on a blocked card launches its planner', () => {
  const brief = { kind: 'grill', at: '2026-11-22T11:00:00Z', brief: { heading: 'Brief for grill round 1', text: 'Ask what is open.', at: '2026-11-22T11:10:00Z' } };
  const built = builtOf({ lane: 'todo', phase: 'grilling', deps: ['B1'], briefs: [brief] }, { agents: {} });
  assert.equal(a1Of(built).blocked, true);
  assert.deepEqual(launchesDue(built.items).filter((l) => l.key === 'w/A1').map((l) => [l.run, l.agent]), [['brief', 'grill']]);
});

test("the one block check reads the owner's block beside tasks and a condition, and holds a verified build's land", () => {
  const built = builtOf({ held: true, deps: ['B1'], blocked_until: 'the API ships' }, { agents: {} });
  assert.equal(blockWordsOf(a1Of(built)), 'by the owner and by B1 and until the API ships');
  assert.deepEqual(landSkipOf(a1Of(builtOf({ held: true }, { agents: {} })), null), { step: 'blocked', blocked: 'by the owner' });
});

// ---- The holds and the block's end, through the CLI and the board's taps ----
const waveFile = () => at('waves', 'w', 'wave.json');
const events = () => eventLog(site('orch'));
const onOrch = (...args) => boardWith(['--site', 'orch', ...args]);
const notes = () => write(at('waves', 'w', 'a1-notes.md'), 'Build it.\n');
const items = (a1, b1 = { lane: 'progress' }) => write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', size: 'small', plan: 'a1-notes.md', ...a1 }, { id: 'B1', title: 'feat: blocker', ...b1 }] });
const asHome = (t) => { const old = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = old; }); };

const pullableOn = async () => pullOf((await builtBoard(site('orch'))).items).pullable;

test('a blocked staged card goes ready, by a task, a condition or the owner, and the pull skips it', async (t) => {
  asHome(t);
  notes();
  for (const [name, block] of BLOCKS) {
    items({ phase: 'staging', staged_at: new Date().toISOString(), ...block });
    const r = await onOrch('item', 'set', 'w/A1', '--phase', 'ready', '--text', 'Checked.');
    assert.equal(r.code, 0, `${name}: ${r.err}`);
    assert.equal(itemOf().phase, 'ready', name);
    assert.deepEqual(await pullableOn(), [], name);
  }
  items({ phase: 'ready', ready_at: new Date().toISOString() });
  assert.deepEqual(await pullableOn(), ['w/A1'], 'the same card unblocked is pullable');
});

test('blocking a ready card keeps it ready, by a task, a condition, or the owner’s Block, and the pull skips it', async (t) => {
  asHome(t);
  notes();
  const ready = { phase: 'ready', ready_at: new Date().toISOString() };
  for (const flags of [['--blocked-by', 'B1'], ['--blocked-until', 'the API ships']]) {
    items(ready);
    fs.rmSync(site('orch', 'data', 'threads'), { recursive: true, force: true });
    const r = await onOrch('item', 'set', 'w/A1', ...flags);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([itemOf().phase, itemOf().ready_at, itemOf().staged_at], ['ready', ready.ready_at, undefined], flags[0]);
    const thread = fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? threadOf() : [];
    assert.equal(thread.some((l) => l.command === 'staged'), false, flags[0]);
    assert.deepEqual(await pullableOn(), [], flags[0]);
  }
  items(ready);
  await store.recordOwnerTap(site('orch'), 'card-hold', { key: 'w/A1', hold: true });
  assert.deepEqual([itemOf().phase, itemOf().held], ['ready', true]);
  assert.deepEqual(await pullableOn(), []);
});

test('a task filed to block a ready card keeps it ready, and its blocker landing hands it to the pull with no wait', async (t) => {
  asHome(t);
  notes();
  items({ phase: 'ready', ready_at: new Date().toISOString() }, { lane: 'done' });
  const r = await onOrch('item', 'add', 'w/C1', '--title', 'feat: blocker', '--phase', 'grilling', '--notes', 'Do it first.', '--parent', 'A1', '--blocks', 'A1');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([itemOf().phase, itemOf().deps], ['ready', ['C1']]);
  assert.deepEqual(await pullableOn(), []);

  await store.setItem(site('orch'), 'w/C1', { done: true, closing: ['handed-closed', {}], landed: 'abc1234' });
  assert.ok(itemOf().unblocked_at);
  assert.deepEqual(orchestratorWaits(await builtBoard(site('orch'))).filter((w) => w.key === 'w/A1').map((w) => w.kind), []);
  assert.deepEqual(await pullableOn(), ['w/A1']);
});

// A blocker named by a ticket key (a card whose id is ENG-1), set in the same call as ready: the block is stored, the
// card shows blocked, and the pull skips it.
test('a block by a ticket key set with ready is stored, shows on the card, and holds the pull', async (t) => {
  asHome(t);
  notes();
  write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', size: 'small', plan: 'a1-notes.md', phase: 'staging', staged_at: new Date().toISOString() }, { id: 'ENG-1', title: 'feat: blocker', lane: 'progress' }] });
  const r = await onOrch('item', 'set', 'w/A1', '--blocked-by', 'ENG-1', '--phase', 'ready', '--text', 'Checked.');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([itemOf().phase, itemOf().deps], ['ready', ['ENG-1']]);
  const card = (await builtBoard(site('orch'))).items.find((i) => i.key === 'w/A1');
  assert.deepEqual([card.blocked, blockWordsOf(card)], [true, 'by ENG-1']);
  assert.deepEqual(await pullableOn(), []);
});

test('editing its blockers so none is open ends the block: a line, unblocked_at and card-unblocked', async () => {
  items({ phase: 'staging', staged_at: new Date().toISOString(), deps: ['B1'] });
  write(site('orch', 'data', 'events.jsonl'), '');
  const r = await onOrch('item', 'set', 'w/A1', '--blocked-by', '');
  assert.equal(r.code, 0, r.err);
  const line = threadOf().find((l) => l.line === 'unblocked');
  assert.equal(line?.text, 'Unblocked: no task blocks it now');
  assert.equal(itemOf().unblocked_at, line.ts);
  assert.ok(events().some((e) => e.kind === 'card-unblocked' && e.data.key === 'w/A1'));
});

test("the owner's Unblock, by tap or by its time running out, ends the block like any other", async (t) => {
  asHome(t);
  items({ lane: 'review', prs: [{ number: 7 }], held: true });
  write(site('orch', 'data', 'events.jsonl'), '');
  await store.recordOwnerTap(site('orch'), 'card-hold', { key: 'w/A1', hold: false });
  assert.ok(itemOf().unblocked_at);
  assert.ok(events().some((e) => e.kind === 'card-unblocked' && e.data.key === 'w/A1'));

  const until = new Date(Date.now() - 1000).toISOString();
  items({ lane: 'review', prs: [{ number: 7 }], held: true, pick_up_at: until });
  await store.pickUp(site('orch'), 'w/A1', until);
  const ended = threadOf().find((l) => l.line === 'hold-ended');
  assert.deepEqual([itemOf().held, itemOf().unblocked_at, itemOf().unblock_timed], [undefined, ended.ts, true], 'a pick-up time\'s end is marked timed');
  await store.recordOwnerTap(site('orch'), 'card-hold', { key: 'w/A1', hold: true });
  await store.recordOwnerTap(site('orch'), 'card-hold', { key: 'w/A1', hold: false });
  assert.equal(itemOf().unblock_timed, undefined, 'and an end another way clears the mark');

  // A card still blocked by a task stays blocked: nothing ends.
  items({ lane: 'review', prs: [{ number: 7 }], held: true, deps: ['B1'] });
  await store.recordOwnerTap(site('orch'), 'card-hold', { key: 'w/A1', hold: false });
  assert.equal(itemOf().unblocked_at, undefined);
});

test('a timed --blocked-until reads as words, not the owner\'s block, and its end runs as a pick-up time\'s does', async (t) => {
  asHome(t);
  const until = '2026-11-22T17:00:00.000Z';
  const card = a1Of(builtOf({ blocked_until: until }));
  assert.deepEqual([card.ownerBlock, card.blockedUntilAt, card.blocked], [null, until, true]);
  assert.equal(card.blockedUntil, new Date(until).toLocaleString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
  assert.equal(blockWordsOf(card), `until ${card.blockedUntil}`);
  assert.equal(a1Of(builtOf({ blocked_until: 'the API ships' })).blockedUntilAt, null, 'a condition has no time');

  items({ lane: 'review', prs: [{ number: 7 }], blocked_until: until, block_reason: 'the window opens then' });
  write(site('orch', 'data', 'events.jsonl'), '');
  await store.pickUp(site('orch'), 'w/A1', until);
  const ended = threadOf().find((l) => l.line === 'hold-ended');
  assert.deepEqual([itemOf().blocked_until, itemOf().block_reason, itemOf().unblocked_at, itemOf().unblock_timed], [undefined, undefined, ended.ts, true]);
  assert.ok(events().some((e) => e.kind === 'card-unblocked' && e.data.key === 'w/A1' && e.data.until === until));

  // The owner's block still standing holds the card: the time's own block goes, the owner's stays.
  items({ lane: 'review', prs: [{ number: 7 }], held: true, blocked_until: until });
  await store.pickUp(site('orch'), 'w/A1', until);
  assert.deepEqual([itemOf().blocked_until, itemOf().held, itemOf().unblocked_at], [undefined, true, undefined]);
});

// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
test('a wait left on purpose with --blocked-until is off the list until the condition ends, and one that opens under it is on it', async (t) => {
  asHome(t);
  const thread = (min) => write(site('orch', 'data', 'threads', 'w__A1.jsonl'), JSON.stringify({ ts: new Date(Date.now() + min * 60000).toISOString(), who: 'claude', kind: 'hub', line: 'planner-unasked', detail: 'grill', text: 'No question' }) + '\n');
  const waiting = async () => orchestratorWaits(await builtBoard(site('orch'))).filter((w) => w.key === 'w/A1').map((w) => [w.kind, w.owed === null]);
  items({ lane: 'todo', phase: 'grilling' });
  thread(-20);
  assert.deepEqual(await waiting(), [['unasked', false]]);
  assert.equal((await onOrch('item', 'set', 'w/A1', '--blocked-until', 'the design lands')).code, 0);
  assert.deepEqual(await waiting(), []);
  thread(20);
  assert.deepEqual(await waiting(), [['unasked', false]], 'a planner that ended with nothing asked since');
  thread(-20);
  assert.equal((await onOrch('item', 'set', 'w/A1', '--blocked-until', '')).code, 0);
  assert.deepEqual([await waiting(), 'blocked_until_at' in itemOf()], [[['unasked', false]], false]);
});

test('a blocker that closed without landing unblocks its waiters with a check; one that landed does not ask it', async (t) => {
  asHome(t);
  items({ lane: 'review', prs: [{ number: 7 }], deps: ['B1'] });
  assert.equal((await closeCard('orch', 'w/B1', { text: 'Dropped: not needed.' })).code, 0);
  assert.equal(threadOf().find((l) => l.line === 'unblocked-closed')?.text, 'Unblocked: B1 closed without landing');
  assert.deepEqual([Boolean(itemOf().unblocked_at), itemOf().unblock_check], [true, 'B1']);

  items({ lane: 'review', prs: [{ number: 7 }], deps: ['B1'], unblock_check: 'old' });
  await store.setItem(site('orch'), 'w/B1', { done: true, closing: ['handed-closed', {}], landed: 'abc1234' });
  assert.ok(threadOf().some((l) => l.line === 'unblocked-done'));
  assert.equal(itemOf().unblock_check, undefined);
});

test("a block holds a build's restart and resume on a card already In Progress", async (t) => {
  asHome(t);
  items({ lane: 'progress', phase: 'ready', deps: ['B1'] });
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Builder', kind: 'claude', started: '2026-11-22T10:00:00Z', done: '2026-11-22T10:30:00Z', handed_back: '2026-11-22T10:30:00Z', session: { id: 's1' } });
  await assert.rejects(store.startBuilder(site('orch'), 'w/A1', { kind: 'build', dispatch: 'session' }), { message: /w\/A1 is blocked by B1; its build starts again once nothing blocks it/ });
  await assert.rejects(store.builderResume(site('orch'), 'w/A1', 'Carry on.'), { message: 'A1 is blocked by B1; resume its build once nothing blocks it' });
});
