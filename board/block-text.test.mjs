// [A block with text asks when it ends, and one without just unblocks](../docs/adr/2026-12-30-1700-a-block-with-text-asks-when-it-ends.md)
// A block by a task, a time, both or neither, with text and without, through the CLI and the owner's taps on a running
// board server, on a clock the test sets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardWith, closeTask, home, lines, read, site, wave, write } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { recordOwnerTap } from './cards.mjs';
import { endOutsideDep } from './outside-deps.mjs';
import { timeWords } from './hub-lines.mjs';
import { handActs } from './unseen-acts.mjs';

// In the past, so a lock's file, which carries the real time, never reads as an old one to take over (hub/locks.mjs).
const START = Date.parse('2026-12-07T10:00:00.000Z');
const HOUR = 3_600_000;
const iso = (hours) => new Date(START + hours * HOUR).toISOString();
// The audit board keeps its tasks in its own data/, whose writes its server hears of before they return.
const KEY = 'audit/A1';
const audit = (...p) => site('audit', ...p);
const itemsFile = () => audit('data', 'items.json');
const set = (...args) => boardWith(['--site', 'audit', 'item', 'set', KEY, ...args]);
const item = () => read(itemsFile()).items.find((it) => it.id === 'A1');
// Task A1 with fields a1, and B1, which can block it.
const tasks = (a1 = {}) => write(itemsFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing', talked_at: iso(-1), ...a1 }, { id: 'B1', title: 'feat: blocker', lane: 'progress' }] });

// The board of task A1 and B1, which can block it, with a server running. → {to(hours), restart(), waits(), wakes(),
// unblocked()}: to() moves the clock on and runs the minute's checks; waits are A1's, wakes those that woke the
// orchestrator for A1, by kind.
async function board(t, a1 = {}) {
  const before = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = before; });
  t.mock.timers.enable({ apis: ['Date'], now: START });
  tasks(a1);
  let running = await startBoard(t, { site: audit() });
  await running.settled();
  const minute = async () => { running.minute(); await running.settled(); };
  const open = () => read(audit('data', 'orchestrator-waits.json')).waits.filter((w) => w.key === KEY);
  return {
    minute,
    to: async (hours) => { t.mock.timers.setTime(START + hours * HOUR); await minute(); },
    stop: () => running.close(),
    restart: async () => { running = await startBoard(t, { site: audit() }); await running.settled(); await minute(); },
    waits: () => open().map((w) => w.kind),
    next: () => open().find((w) => w.kind === 'block-check')?.next,
    wakes: () => eventLog(audit(), 'waits-history.jsonl').filter((e) => e.kind === 'orchestrator-waits').flatMap((e) => e.data.opened).filter((w) => w.key === KEY).map((w) => w.kind),
    unblocked: () => eventLog(audit()).filter((e) => e.kind === 'card-unblocked' && e.data.key === KEY).length,
  };
}
// The owner's tap on A1, which the orchestrator has seen before its next command (unseen-acts.mjs).
const tap = async (kind, data) => { await recordOwnerTap(audit(), kind, { key: KEY, ...data }); await handActs(audit(), KEY, () => true); };
const ok = async (run) => { const r = await run; assert.equal(r.code, 0, r.err); return r.out; };
const lands = () => ok(closeTask('audit', 'audit/B1', { closing: ['handed-closed', {}], landed: 'abc1234' }));
const isBlocked = () => ['blocked_until', 'block_time', 'held'].some((field) => field in item());

test('a block by a time with no text just unblocks the task as it comes, asking nobody', async (t) => {
  const b = await board(t);
  assert.match(await ok(set('--blocked-until', '3h')), new RegExp(`^A1: blocked until ${timeWords(iso(3))}\n`));
  await b.to(2.9);
  assert.deepEqual([item().block_time, b.waits()], [iso(3), []]);
  await b.to(3.1);
  assert.deepEqual([isBlocked(), b.unblocked(), b.waits(), b.wakes()], [false, 1, [], []]);
});

test('a block by a time with text asks the orchestrator once as it comes; the task stays blocked until the text is cleared', async (t) => {
  const b = await board(t);
  const out = await ok(set('--blocked-until', 'the API ships', '--look', '3h'));
  assert.ok(out.startsWith(`A1: blocked until the API ships, checked ${timeWords(iso(3))}\n`), out);
  await b.to(2.9);
  assert.deepEqual(b.waits(), []);
  await b.to(3.1);
  await b.minute();
  assert.deepEqual([b.waits(), b.wakes(), item().blocked_until, b.unblocked()], [['block-check'], ['block-check'], 'the API ships', 0]);
  assert.match(b.next(), /^Check what it is blocked on: "the API ships"\. If that holds, item set audit\/A1 --blocked-until ""; if not yet, say when to look again with --look/);
  await ok(set('--blocked-until', ''));
  await b.minute();
  assert.deepEqual([b.waits(), isBlocked(), b.unblocked()], [[], false, 1]);
});

test('a block by a task with no text just unblocks as the task ends; with text it asks then, and never before', async (t) => {
  const b = await board(t);
  await ok(set('--blocked-by', 'B1'));
  await lands();
  await b.minute();
  assert.deepEqual([b.unblocked(), b.waits()], [1, []]);

  tasks();
  const out = await ok(set('--blocked-by', 'B1', '--blocked-until', 'the API ships'));
  assert.match(out, /^A1: blocked until the API ships, checked once nothing else blocks it, blocked by B1$/m);
  assert.equal(item().block_time, undefined, 'its text gets no time of its own');
  await b.to(72);
  assert.deepEqual([b.waits(), b.wakes()], [[], []], 'days on, the task still open');
  await lands();
  await b.minute();
  assert.deepEqual([b.waits(), b.unblocked(), item().blocked_until], [['block-check'], 1, 'the API ships']);
});

test('a block by a task and a time ends once both have, asking only with text', async (t) => {
  const b = await board(t);
  await ok(set('--blocked-by', 'B1', '--blocked-until', '3h'));
  await b.to(3.1);
  assert.deepEqual([b.unblocked(), b.waits()], [0, []], 'the task still blocks it');
  await lands();
  assert.deepEqual([b.unblocked(), b.waits()], [1, []]);

  tasks();
  await ok(set('--blocked-by', 'B1', '--blocked-until', 'the API ships', '--look', '3h'));
  await lands();
  await b.minute();
  assert.deepEqual(b.waits(), [], 'its time is still to come');
  await b.to(6.2);
  assert.deepEqual([b.waits(), item().blocked_until], [['block-check'], 'the API ships']);
});

test('text with neither a task nor a time is checked 4 hours on, whoever wrote it', async (t) => {
  const b = await board(t);
  for (const write of [() => ok(set('--blocked-until', 'the API ships')), () => tap('card-block', { until: 'the API ships', on: true })]) {
    await write();
    assert.equal(item().block_time, new Date(Date.now() + 4 * HOUR).toISOString());
    await b.minute();
    assert.deepEqual(b.waits(), []);
    await ok(set('--blocked-until', ''));
  }
  await ok(set('--blocked-until', 'the API ships'));
  await b.to(4.1);
  assert.deepEqual(b.waits(), ['block-check']);
});

test('a check not answered never opens again; a next look closes it, and it opens again then', async (t) => {
  const b = await board(t);
  await ok(set('--blocked-until', 'the API ships', '--look', '1h'));
  for (const hours of [1.1, 5, 30]) await b.to(hours);
  assert.deepEqual([b.waits(), b.wakes()], [['block-check'], ['block-check']]);
  const out = await ok(set('--look', '2d'));
  assert.ok(out.startsWith(`A1: blocked until the API ships, checked ${timeWords(iso(78))}\n`), out);
  await b.minute();
  assert.deepEqual(b.waits(), []);
  await b.to(77);
  assert.deepEqual(b.waits(), []);
  await b.to(78.1);
  assert.deepEqual([b.waits(), b.wakes()], [['block-check'], ['block-check', 'block-check']]);
  await ok(set('--blocked-by', 'B1'));
  await b.minute();
  assert.deepEqual(b.waits(), [], 'a task to wait for answers it too');
});

test('a board that was off as the time came checks the text, or unblocks, when it starts', async (t) => {
  const b = await board(t);
  await ok(set('--blocked-until', 'the API ships', '--look', '1h'));
  await b.stop();
  t.mock.timers.setTime(START + 9 * HOUR);
  await b.restart();
  assert.deepEqual([b.waits(), b.wakes()], [['block-check'], ['block-check']]);
  await b.stop();
  await b.restart();
  assert.deepEqual(b.wakes(), ['block-check'], 'and a restart asks no second time');
  await ok(set('--blocked-until', '1h'));
  await b.stop();
  t.mock.timers.setTime(START + 12 * HOUR);
  await b.restart();
  assert.deepEqual([isBlocked(), b.unblocked(), b.waits()], [false, 1, []]);
});

test('with no block to check, the board asks nothing for days', async (t) => {
  const b = await board(t);
  for (let day = 1; day <= 5; day++) await b.to(day * 24);
  assert.deepEqual([b.waits(), b.wakes()], [[], []]);
});

test('a blocker closed without landing asks whether the task still applies, with text in the one check of it', async (t) => {
  const b = await board(t);
  const closes = () => ok(closeTask('audit', 'audit/B1', { text: 'Dropped: not needed.' }));
  await ok(set('--blocked-by', 'B1'));
  await closes();
  await b.minute();
  assert.deepEqual([b.waits(), item().unblock_check, isBlocked()], [['unblocked'], 'B1', false]);

  tasks();
  await ok(set('--blocked-by', 'B1', '--blocked-until', 'the API ships'));
  await closes();
  await b.minute();
  assert.deepEqual(b.waits(), ['block-check']);
  assert.match(b.next(), /^B1 closed without landing, which this task waited on: check the task still applies\. Then check what it is blocked on: "the API ships"/);

  tasks({ deps: ['o/r#5'], blocked_until: 'the API ships', blocked_until_at: iso(0) });
  await endOutsideDep(audit(),KEY, 'o/r#5', 'closed');
  await b.minute();
  assert.match(b.next() ?? '', /^o\/r#5 closed without landing/, 'a PR closed unmerged too');
});

test('the same block set by the owner and by the orchestrator is stored alike and ends alike', async (t) => {
  const b = await board(t);
  const record = ({ blocked_until: words, block_time: time, block_due_at: due }) => ({ words, time, due });
  const ends = async (hours) => { const from = b.unblocked(); await b.to(hours); return [record(item()), b.waits(), b.unblocked() - from]; };

  await ok(set('--blocked-until', iso(3)));
  const [theirs, theirEnd] = [record(item()), await ends(3.1)];
  await recordOwnerTap(audit(),'card-hold', { key: KEY, hold: true, until: iso(6) });
  assert.deepEqual([record(item()), await ends(6.1)], [{ ...theirs, time: iso(6) }, theirEnd], 'a time');

  await ok(set('--blocked-until', 'the API ships'));
  const words = { ...record(item()), time: undefined };
  await ok(set('--blocked-until', ''));
  await tap('card-block', { until: 'the API ships', on: true });
  assert.deepEqual({ ...record(item()), time: undefined }, words, 'text');

  // The owner's Block over text to check: the later time stands, and the text is checked once it comes.
  await recordOwnerTap(audit(),'card-hold', { key: KEY, hold: true, until: iso(24) });
  await ok(set('--look', '1h'));
  assert.equal(item().block_time, iso(24), "a next look never brings the owner's time forward");
  await b.to(12);
  assert.deepEqual(b.waits(), []);
  await b.to(24.1);
  assert.deepEqual([b.waits(), item().held, item().blocked_until], [['block-check'], undefined, 'the API ships']);
});

test("the owner's Unblock over text leaves the text to check now", async (t) => {
  const b = await board(t, { blocked_until: 'the API ships', blocked_until_at: iso(0), held: true, block_time: iso(24) });
  await recordOwnerTap(audit(),'card-hold', { key: KEY, hold: false });
  await b.minute();
  assert.deepEqual([b.waits(), item().block_time, item().blocked_until], [['block-check'], undefined, 'the API ships']);
});

test('past Todo a check is asked of a task in any lane, a paused build included', async (t) => {
  for (const a1 of [{ lane: 'review', phase: 'ready', prs: [{ number: 7 }] }, { lane: 'progress', phase: 'ready' }]) {
    await t.test(a1.lane, async (tt) => {
      const b = await board(tt, a1);
      if (a1.lane === 'progress') write(audit('data', 'agents', 'A1.json'), { label: 'Builder', kind: 'claude', started: iso(-2), stopped: { run: 'build', at: iso(-1) }, session: { id: 's1' } });
      await ok(set('--blocked-until', 'the API ships', '--look', '1h'));
      await b.to(1.1);
      assert.ok(b.waits().includes('block-check'), JSON.stringify(b.waits()));
      await b.stop();
    });
  }
});

test('a time field refuses what it can’t read, saying the forms it takes, and a day its month lacks; the block stays as it was', async (t) => {
  await board(t);
  await ok(set('--blocked-until', 'the API ships', '--look', '3h'));
  const before = item();
  for (const typed of ['1/8 17:00', '2027-01-08 5pm', '2027-02-30', 'soon', '3 h', '2027-01-08T25:00']) {
    const r = await set('--look', typed);
    assert.equal(r.code, 1, typed);
    assert.ok(r.err.includes(`--look ${typed} is no time: pass a length such as 3h, 2d or 1w, or a time such as 2026-11-04T09:00`), r.err);
  }
  const lacks = await set('--blocked-until', '2027-02-30');
  assert.match(lacks.err, /--blocked-until 2027-02-30 is no time/);
  assert.match((await set('--look', '2026-12-01T09:00')).err, /has passed/);
  assert.match((await set('--blocked-until', '3h', '--look', '4h')).err, /--look says when to check words, and --blocked-until names a time here/);
  assert.deepEqual(item(), before);
  await ok(set('--blocked-until', ''));
  assert.match((await set('--look', '3h')).err, /this one has none: pass --blocked-until "<words>" with it/);
  assert.equal(lines(audit('data', 'threads', 'audit__A1.jsonl')).filter((l) => l.line === 'unblocked').length, 1);
});
