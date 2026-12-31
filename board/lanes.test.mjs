// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, site, write, read, lines, board, wave, launched, readied, closeTask } from './board-fixture.mjs';
import { moveCard } from './store.mjs';
import { buildBoard, movesOf } from './domain.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { lockWaited } from '../shared/test-helpers.mjs';

const auditItem = (id = 'A1') => read(site('audit', 'data', 'items.json')).items.find((i) => i.id === id);
const auditThread = (id = 'A1') => { try { return lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)); } catch { return []; } };
const moveLines = (id) => auditThread(id).filter((m) => m.kind === 'move').map((m) => m.text);

test('item set refuses --status and --clear-status, and a close puts the card in Done with its line last', async () => {
  for (const args of [['--status', 'done'], ['--clear-status']]) {
    const r = await board('item', 'set', 'audit/A1', '--site', 'audit', ...args);
    assert.equal(r.code, 1);
    assert.match(r.err, /--(clear-)?status (and --clear-status )?(is|are) gone: .* A task ends with reply --close, which waits for the owner's Done/);
  }
  const r = await closeTask('audit', 'audit/A1', { text: 'Dropped: superseded by A2.' });
  assert.equal(r.code, 0, r.err);
  const item = auditItem();
  assert.equal(item.lane, 'done');
  assert.equal(item.closed_at, item.lane_at);
  assert.equal(item.status, undefined);
  assert.equal(auditThread().at(-1).text, 'Dropped: superseded by A2.');
  assert.deepEqual(moveLines('A1'), []);
});

test('a new card starts in Todo; a build start moves it to In Progress and a PR to In Review, each with a move line', async () => {
  assert.equal((await board('item', 'add', 'audit/B2', '--site', 'audit', '--parent', 'audit/A1', '--title', 'feat: two', '--phase', 'discussing', '--text', 'First.')).code, 0);
  const added = auditItem('B2');
  assert.equal(added.lane, 'todo');
  assert.equal(added.lane_at, added.created);
  readied('audit/B2');
  launched('audit', 'audit/B2');
  const started = await board('builder', 'start', 'audit/B2', '--site', 'audit', '--kind', 'claude');
  assert.equal(started.code, 0, started.err);
  assert.equal(auditItem('B2').lane, 'progress');
  assert.equal((await board('item', 'set', 'audit/B2', '--site', 'audit', '--pr', '5')).code, 0);
  assert.equal(auditItem('B2').lane, 'review');
  assert.deepEqual(moveLines('B2'), ['Moved to In Progress: a build started', 'Moved to In Review: PR #5 opened']);
});

test("moveCard places a card silently the first time, writes a move line after, and keeps a Done card's close and reopen times", async () => {
  const dir = site('audit');
  assert.equal(await moveCard(dir, 'audit/A1', 'todo', 'nothing builds it'), null);
  assert.equal(auditItem().lane, 'todo');
  assert.deepEqual(moveLines('A1'), []);
  assert.equal(await moveCard(dir, 'audit/A1', 'todo', 'again'), null);
  assert.equal(await moveCard(dir, 'audit/A1', 'review', 'it waits on review'), 'Moved to In Review: it waits on review');
  await assert.rejects(moveCard(dir, 'audit/A1', 'done', 'its PR merged'), /a close names what closes the task/);
  assert.equal((await closeTask('audit', 'audit/A1', { by: 'merge', text: 'Merged.' })).code, 0);
  const closed = auditItem();
  assert.equal(closed.closed_at, closed.lane_at);
  await moveCard(dir, 'audit/A1', 'progress', 'a message or question reopened it');
  const reopened = auditItem();
  assert.equal(reopened.reopened_at, reopened.lane_at);
  assert.equal(reopened.closed_at, closed.closed_at);
  assert.equal((await closeTask('audit', 'audit/A1', { by: 'tap', text: 'Done.' })).code, 0);
  assert.equal(auditItem().reopened_at, undefined);
  assert.deepEqual(moveLines('A1'), ['Moved to In Review: it waits on review', 'Moved to In Progress: a message or question reopened it']);
  await assert.rejects(moveCard(dir, 'audit/A1', 'stale', 'x'), /no lane "stale"/);
});

const built = (items, agents = {}, prs = {}) => buildBoard({ fromWaves: true, files: [{ slug: 'w', agents, itemFile: { repo: 'o/r', items } }], prs, owner: {}, events: [] });

test('the settle pass moves a card to where the board places it, never to Done, and leaves a stored Done card alone unless it reopened', async () => {
  const open = { started: '2026-11-04T09:00:00Z', kind: 'claude' };
  const board = built([
    { id: 'P1', title: 'Building', lane: 'todo' },
    { id: 'R1', title: 'PR open', lane: 'progress', prs: [{ number: 7 }] },
    { id: 'H1', title: 'Held', lane: 'progress', held: true },
    { id: 'M1', title: 'Merged', lane: 'review', prs: [{ number: 8 }] },
    { id: 'D1', title: 'Done', lane: 'done', closed_at: '2026-11-04T08:00:00Z' },
    { id: 'S1', title: 'Settled', lane: 'todo' },
  ], { P1: { main: open } }, { 'o/r#7': { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {} }, 'o/r#8': { state: 'MERGED' } });
  assert.deepEqual(movesOf(board).map((m) => [m.key, m.to, m.why]).sort(), [
    ['w/H1', 'todo', 'it is blocked'],
    ['w/P1', 'progress', 'a build started'],
    ['w/R1', 'review', 'Waiting for CI'],
  ]);
});

// docs/adr/2026-11-09-1804-in-progress-means-a-builder-runs.md
test('the settle pass leaves a Done card a message was left on in Done, and moves a ready PR gone red with no builder to In Review', async () => {
  const msg = { id: 'm1', ts: '2026-11-04T09:00:00Z', kind: 'item-message', data: { key: 'w/D1', text: 'One more thing' }, reply: null };
  const board = buildBoard({ fromWaves: true, owner: {}, events: [msg], prs: { 'o/r#7': { state: 'OPEN', isDraft: false, checks: { state: 'fail' }, reviews: {} } },
    files: [{ slug: 'w', agents: {}, itemFile: { repo: 'o/r', items: [
      { id: 'D1', title: 'Done', lane: 'done', closed_at: '2026-11-04T08:00:00Z' },
      { id: 'R1', title: 'Red', lane: 'progress', phase: 'reading', prs: [{ number: 7 }] },
    ] } }] });
  assert.deepEqual(movesOf(board).map((m) => [m.key, m.to, m.why]).sort(), [
    ['w/R1', 'review', 'Fix the failing CI'],
  ]);
});

// docs/adr/2026-11-09-2100-a-settle-move-never-undoes-a-tap-made-after-its-snapshot.md
test("a settle move made from a snapshot is skipped once the card's file reads another lane or phase than the snapshot did, so a tap in between stands", async () => {
  const dir = site('audit');
  write(site('audit', 'data', 'items.json'), { ...wave(), items: [{ id: 'T1', title: 'Ready', phase: 'ready' }, { id: 'T2', title: 'Ready too', phase: 'ready' }] });
  const [first, second] = movesOf(buildBoard({ fromWaves: true, files: [{ slug: 'audit', agents: {}, itemFile: read(site('audit', 'data', 'items.json')) }], prs: {}, owner: {}, events: [] }));
  assert.deepEqual([first.key, first.to, first.phase, first.from], ['audit/T1', 'todo', 'ready', { lane: null, phase: 'ready' }]);
  // The owner's Grill tap lands on T1 after the snapshot, so its move is skipped; T2's file still matches, so it moves.
  write(site('audit', 'data', 'items.json'), { ...wave(), items: [{ id: 'T1', title: 'Ready', phase: 'discussing' }, { id: 'T2', title: 'Ready too', phase: 'ready' }] });
  assert.equal(await moveCard(dir, first.key, first.to, first.why, first.phase, first.from), null);
  assert.equal(await moveCard(dir, second.key, second.to, second.why, second.phase, second.from), null);
  const items = read(site('audit', 'data', 'items.json')).items;
  assert.deepEqual([items[0].phase, items[0].lane], ['discussing', undefined]);
  assert.deepEqual([items[1].phase, items[1].lane], ['ready', 'todo']);
});

// A tap that holds the item file's lock while the settle move waits for it lands after the move started: the move checks
// its snapshot against the file it writes, under that lock, so the tap stands.
test("a settle move checks its snapshot under the item file's lock, so a tap written while it waited for the lock stands", async () => {
  const dir = site('audit');
  const file = site('audit', 'data', 'items.json');
  write(file, { ...wave(), items: [{ id: 'T3', title: 'New', held: true }] });
  const [move] = movesOf(buildBoard({ fromWaves: true, files: [{ slug: 'audit', agents: {}, itemFile: read(file) }], prs: {}, owner: {}, events: [] }));
  assert.deepEqual([move.key, move.to, move.phase, move.from], ['audit/T3', 'todo', 'new', { lane: null, phase: null }]);
  let moved;
  await withFileLock(file, async () => {
    const waiting = lockWaited(file);
    moved = moveCard(dir, move.key, move.to, move.why, move.phase, move.from);
    await waiting;
    // The owner's Start, as store.mjs stage writes it.
    write(file, { ...wave(), items: [{ id: 'T3', title: 'New', phase: 'staging', staged_at: '2026-11-09T22:11:49.491Z' }] });
  });
  assert.equal(await moved, null);
  const [item] = read(file).items;
  assert.deepEqual([item.lane, item.phase, item.staged_at], [undefined, 'staging', '2026-11-09T22:11:49.491Z']);
});
