// [A landed task that still waits on you counts as open everywhere](../docs/adr/2027-01-01-1656-a-landed-task-that-still-waits-on-you-counts-as-open-everywhere.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEvents, at, board, boardsManifest, lines, onHome, read, site, slackAnswered, write } from './board-fixture.mjs';
import { archiveCards, recordOwnerTap, remindItem, shownCard } from './cards.mjs';
import { isForced } from './owner-marks.mjs';
import { isOver } from './is-over.mjs';
import { endOnOtherBoards } from './outside-deps.mjs';
import { closeGonePlanners } from './planner-runs.mjs';
import { markStalled } from './runs.mjs';
import { describeBoard } from './settings.mjs';
import { followedSlackThreads, slackStatusDue } from './slack-store.mjs';
import { giveBack } from './stopped-brief.mjs';

const LANDED = '2026-12-30T10:00:00.000Z';
const LATER = '2026-12-30T11:00:00.000Z';
const DONE = { lane: 'done', lane_at: LANDED, closed_at: LANDED, closed: { by: 'land', at: LANDED } };
const WAITS = { ...DONE, owner_step: 'Try it on the phone' };
const RELEASE = { version: '1.0.0', tag: 'v1.0.0', since: LANDED, state: 'publishing' };

const audit = () => site('audit');
const file = () => site('audit', 'data', 'items.json');
const KEY = 'audit/L1';
const task = (more = {}) => write(file(), { items: [{ id: 'L1', title: 'feat: landed', ...more }] });
const stored = () => read(file()).items.find((i) => i.id === 'L1');
const tap = (kind, more) => recordOwnerTap(audit(), kind, { key: KEY, ...more });

test('a stored task is over once it is in Done with nothing holding it open, and the board draws the same', async (t) => {
  onHome(t);
  for (const [what, item, over] of /** @type {[string, any, boolean][]} */ ([
    ['closed', DONE, true],
    ['an owner step', WAITS, false],
    ['a release, published too', { ...DONE, release: { ...RELEASE, state: 'published' } }, false],
    ['a Next set since the close', { ...DONE, next: 'Turn it on', next_at: LATER }, false],
    ['a Next from before the close', { ...DONE, next: 'Turn it on', next_at: '2026-12-30T09:00:00.000Z' }, true],
    ['in review', { lane: 'review', owner_step: 'Try it on the phone' }, false],
  ])) {
    assert.equal(isOver(item), over, what);
    task(item);
    assert.equal((await shownCard(audit(), KEY)).lane === 'done', over, `${what}, drawn`);
  }
});

test("the owner's bell, Force run and Block, a reminder and a stall take on a landed task that waits on them, and not on a Done one", async (t) => {
  onHome(t);
  task(WAITS);
  assert.deepEqual(await tap('card-bell', { on: true }), { on: true });
  assert.deepEqual(await tap('card-force', { on: true }), { on: true });
  assert.equal(await isForced(audit(), KEY), true);
  assert.equal(await tap('card-hold', { hold: true }), 'held');
  assert.equal(await tap('card-hold', { hold: false }), 'resumed');
  assert.deepEqual(await remindItem(audit(), KEY, { when: 'done', cancel: false }), { when: 'done' });
  assert.equal(await markStalled(audit(), KEY, 'Its release never came'), 'Its release never came');
  assert.deepEqual([stored().bell, stored().remind_when, stored().lane], [true, 'done', 'done']);

  await tap('card-done');
  await tap('card-reopen');
  assert.equal(await isForced(audit(), KEY), false, 'the Done ended it');
  task(DONE);
  const before = stored();
  for (const [kind, more] of /** @type {[string, any][]} */ ([['card-bell', { on: true }], ['card-force', { on: true }], ['card-hold', { hold: true }], ['card-done', {}]])) assert.equal(await tap(kind, more), null, kind);
  await assert.rejects(remindItem(audit(), KEY, { when: 'done', cancel: false }), /is already done/);
  assert.deepEqual(stored(), before);
});

test('a task given something to wait on as it was being archived stays on the board', async (t) => {
  onHome(t);
  task(WAITS);
  assert.deepEqual(await archiveCards(audit(), [{ key: KEY, closed_at: LANDED }]), []);
  assert.equal(stored().id, 'L1');
});

// A Slack request filed as the landed task, and a later message in its thread.
const THREAD = { channel: 'D1', thread_ts: '1.0' };
const slackTask = (more) => {
  slackAnswered();
  write(site('orch', 'board.json'), { title: 'Orch', items: 'data/items.json', slug: 'w' });
  write(site('orch', 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', from_ask: 'k1', ...more }] });
  write(site('orch', 'data', 'events.jsonl'), '');
  addEvents(
    { id: 'k1', ts: '2026-12-29T10:00:00Z', kind: 'ask', data: { text: 'kickflip, rename it', routed: { via: 'slack', by: 'Sam', link: 'https://acme.slack.com/archives/D1/p1', slack: { ...THREAD, ts: '1.0' } } } },
    ...['s1', 's2'].map((id, n) => ({ id, ts: `2026-12-30T12:0${n}:00Z`, kind: 'item-message', data: { key: 'w/A1', text: 'kickflip, is it out?', sendId: `slack:D1:${n + 2}.0`, slack: { by: 'Sam', link: 'https://acme.slack.com/archives/D1/p2', thread: THREAD } } })),
  );
};

test("a landed task that waits on the owner still follows its Slack thread, replies into it and marks its messages, and a Done one doesn't", async (t) => {
  onHome(t);
  const orch = () => site('orch');
  const run = (...args) => board(...args, '--site', 'orch');
  const due = () => slackStatusDue(orch(), { emojis: { received: 'eyes', thinking: 'thinking_face', waiting: 'raised_hand', done: 'white_check_mark' }, listening: async () => false });
  slackTask(WAITS);
  assert.deepEqual((await followedSlackThreads(orch())).map((f) => f.key), ['w/A1']);
  assert.deepEqual((await due()).map((d) => [d.ts, d.kind]), [['2.0', 'received'], ['3.0', 'received']]);
  await run('inbox', 'read');
  const replied = await run('reply', 's1', '--text', 'It is out.');
  assert.equal(replied.code, 0, replied.err);
  const quiet = await run('reply', 's2', '--no-reply');
  assert.equal(quiet.code, 0, quiet.err);

  slackTask(DONE);
  assert.deepEqual(await followedSlackThreads(orch()), []);
  await run('inbox', 'read');
  for (const args of [['--text', 'It is out.'], ['--no-reply']]) assert.match((await run('reply', 's2', ...args)).err, /is Done, so/);
});

test('a planner whose process is gone closes on a landed task that waits on the owner, and its brief stays owed when it is stopped', async (t) => {
  onHome(t);
  task(WAITS);
  write(site('audit', 'data', 'agents', 'L1@reader-1.json'), { kind: 'reader', label: 'Reader', beside: true, started: LATER, session: { id: 's', pid: 4242, log: 'x.log', at: LATER } });
  assert.deepEqual((await closeGonePlanners(audit(), { alive: () => false, failure: () => null })).map((c) => c.key), [KEY]);

  const brief = /** @type {any} */ ({ kind: 'reader', at: LATER, ask: { text: 'Why?' }, brief: { at: LATER } });
  await giveBack(audit(), KEY, brief);
  assert.deepEqual(stored().briefs?.map((b) => [b.kind, b.stopped]), [['reader', true]]);
  task(DONE);
  await giveBack(audit(), KEY, brief);
  assert.equal(stored().briefs, undefined);
});

test("another board's close unblocks a landed task that waits on the owner", async (t) => {
  onHome(t);
  boardsManifest();
  task({ ...WAITS, deps: ['orch:w/A1'] });
  assert.equal((await shownCard(audit(), KEY)).blocked, true);
  await endOnOtherBoards(site('orch'), 'w/A1', true);
  assert.equal((await shownCard(audit(), KEY)).blocked, false);
  assert.match(lines(site('audit', 'data', 'threads', 'audit__L1.jsonl')).at(-1).text, /^Unblocked/);
});

test('a description proposal stays open while its closed task waits on the owner', async (t) => {
  onHome(t);
  boardsManifest();
  const manifest = at('kickflip', 'manifest.json');
  const all = read(manifest);
  all.sites.audit.description_proposal = KEY;
  write(manifest, all);
  task(WAITS);
  assert.equal((await describeBoard(audit())).proposal, KEY);
  task(DONE);
  assert.equal((await describeBoard(audit())).proposal, null);
});
