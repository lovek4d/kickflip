import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { freshSync, keptOf, stamp, patchSince, syncAnswer, TOMBSTONES_KEPT, THREAD_APPENDS_KEPT } from './sync.mjs';

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./public/ui-patch.js', import.meta.url), 'utf8'), context);
const { applyPatch } = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));

const card = (key, lane = 'todo', extra = {}) => ({ key, lane, title: `Card ${key}`, ...extra });
let clock = 0;
const board = (over = {}) => ({
  generatedAt: `2026-11-06T00:00:${String(clock++).padStart(2, '0')}Z`, title: 'T',
  items: [card('w/A', 'progress'), card('w/B'), card('ask:e1')],
  owner: [{ id: 'q1', topic: 'item:w/A', state: 'open' }, { id: 'q2', topic: 'plan', state: 'open' }],
  ownerTopics: [{ id: 'item:w/A', card: 'w/A', open: 1 }, { id: 'plan', title: 'Plan', open: 1 }],
  needs: [], settings: { autoMerge: false },
  ...over,
});
const START = 1000;
const first = () => stamp(freshSync(START), board());

test('the first board stamps every card, question and topic with the one change number it brings, and the board carries it as its version', () => {
  const { sync, board: b } = first();
  assert.equal(sync.n, START + 1);
  assert.equal(b.version, START + 1);
  for (const r of [...b.items, ...b.owner, ...b.ownerTopics]) assert.equal(r.changed, START + 1);
  assert.equal(b.settings.changed, undefined, 'a part that comes whole carries no number of its own');
});

test('a board that reads the same moves no number, even when its records already carry their numbers', () => {
  const { sync, board: b } = first();
  const again = stamp(sync, board());
  assert.equal(again.sync.n, sync.n);
  assert.equal(stamp(sync, b).sync.n, sync.n, "a record's hash leaves out its own changed");
});

test('a changed card takes the next number alone, and since the last number the patch carries it whole and applies to the board the page holds', () => {
  const { sync, board: was } = first();
  const { sync: next, board: now } = stamp(sync, board({ items: [card('w/A', 'progress'), card('w/B', 'todo', { title: 'Renamed' }), card('ask:e1')] }));
  assert.equal(next.n, sync.n + 1);
  assert.deepEqual(now.items.map((i) => i.changed), [sync.n, sync.n + 1, sync.n]);
  const p = plain(patchSince(next, now, was.version));
  assert.deepEqual(p, { since: was.version, version: next.n, generatedAt: now.generatedAt, set: {}, unset: [], lists: { items: { set: [plain(now.items[1])], drop: [] } } });
  assert.deepEqual(plain(applyPatch(was, p)), plain(now));
});

test('a removed card leaves a tombstone the patch drops by key, a new card comes with the new order, and a card that comes back loses its tombstone', () => {
  const { sync, board: was } = first();
  const { sync: next, board: now } = stamp(sync, board({ items: [card('w/C'), card('w/A', 'progress'), card('w/B')] }));
  assert.deepEqual(next.tombstones, [{ id: 'items:ask:e1', n: next.n }]);
  const p = plain(patchSince(next, now, was.version));
  assert.deepEqual(p.lists.items, { set: [plain(now.items[0])], drop: ['ask:e1'], order: ['w/C', 'w/A', 'w/B'] });
  assert.deepEqual(plain(applyPatch(was, p)), plain(now));
  const back = stamp(next, board());
  assert.deepEqual(back.sync.tombstones, [{ id: 'items:w/C', n: back.sync.n }]);
  assert.deepEqual(plain(applyPatch(now, patchSince(back.sync, back.board, now.version))), plain(back.board));
});

test('questions and topics patch by id, and any other part comes whole when it changed since or unset when it went', () => {
  const { sync, board: was } = stamp(freshSync(START), board({ setup: { events: true } }));
  const { sync: next, board: now } = stamp(sync, board({
    owner: [{ id: 'q1', topic: 'item:w/A', state: 'answered' }, { id: 'q2', topic: 'plan', state: 'open' }, { id: 'q3', topic: 'plan', state: 'open' }],
    ownerTopics: [{ id: 'item:w/A', card: 'w/A', open: 0 }, { id: 'plan', title: 'Plan', open: 2 }],
    settings: { autoMerge: true },
  }));
  const p = plain(patchSince(next, now, was.version));
  assert.deepEqual(p.set, { settings: { autoMerge: true } });
  assert.deepEqual(p.unset, ['setup']);
  assert.deepEqual(p.lists.owner, { set: [plain(now.owner[0]), plain(now.owner[2])], drop: [], order: ['q1', 'q2', 'q3'] });
  assert.deepEqual(p.lists.ownerTopics, { set: plain(now.ownerTopics), drop: [] });
  assert.equal(p.lists.items, undefined);
  assert.deepEqual(plain(applyPatch(was, p)), plain(now));
});

test('a patch since any earlier number catches up across several changes from the current board alone', () => {
  let { sync, board: b } = first();
  const held = b;
  for (const title of ['One', 'Two', 'Three']) ({ sync, board: b } = stamp(sync, board({ items: [card('w/A', 'progress', { title }), card('w/B')] })));
  const p = plain(patchSince(sync, b, held.version));
  assert.deepEqual(p.lists.items.set.map((i) => [i.key, i.title, i.changed]), [['w/A', 'Three', sync.n]]);
  assert.deepEqual(p.lists.items.drop, ['ask:e1']);
  assert.deepEqual(plain(applyPatch(held, p)), plain(b));
});

test('a since older than the oldest tombstone kept, newer than the counter, or from before a fresh sync file gets no patch: the page takes the whole board', () => {
  let { sync, board: b } = first();
  const held = b.version;
  for (let i = 0; i <= TOMBSTONES_KEPT; i++) ({ sync, board: b } = stamp(sync, board({ items: [card(`w/T${i}`)] })));
  assert.equal(sync.tombstones.length, TOMBSTONES_KEPT);
  assert.ok(sync.floor > held);
  assert.equal(patchSince(sync, b, held), null);
  assert.ok(patchSince(sync, b, sync.floor));
  assert.equal(patchSince(sync, b, sync.n + 1), null);
  assert.equal(patchSince(sync, b, Number.NaN), null);
  const fresh = stamp(freshSync(Date.now()), board());
  assert.equal(patchSince(fresh.sync, fresh.board, b.version), null, 'a fresh file counts from the time it began, past any number a page could hold');
});

test("a patch carries the request's onHost beside the board, and applies only to the board it was made against, leaving that board as it was", () => {
  const { sync, board: was } = first();
  const { sync: next, board: now } = stamp(sync, board({ items: [card('w/B')] }));
  const p = { ...patchSince(next, now, was.version), onHost: false };
  const before = plain(was);
  assert.equal(applyPatch({ ...was, version: was.version - 1 }, p), null);
  assert.equal(applyPatch({ ...was, onHost: true }, p).onHost, false);
  assert.deepEqual(plain(was), before);
});

// [The board sends every archived task's name](../docs/adr/2026-12-24-2328-the-board-sends-every-archived-tasks-name.md)
const NAMES = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`w/T-${i}`, `#${i + 5000}`]));

test("archiving one task sends its name alone, a new ticket that task's, and a reopened task's name goes", () => {
  const { sync, board: was } = stamp(freshSync(START), board({ offBoard: NAMES }));
  const archived = stamp(sync, board({ items: [card('w/A', 'progress'), card('ask:e1')], offBoard: { ...NAMES, 'w/B': '#7' } }));
  const p = plain(patchSince(archived.sync, archived.board, was.version));
  assert.deepEqual(p.offBoard, { set: { 'w/B': '#7' }, drop: [] });
  assert.deepEqual(p.set, {}, 'no part of the board comes whole');
  const held = applyPatch(was, p);
  assert.deepEqual(plain(held), plain(archived.board));
  assert.equal(was.offBoard['w/B'], undefined, 'the board the page held is left as it was');
  const { 'w/T-0': _, ...rest } = NAMES;
  const later = stamp(archived.sync, board({ offBoard: { ...rest, 'w/T-1': '#1' } }));
  const q = plain(patchSince(later.sync, later.board, archived.board.version));
  assert.deepEqual([q.offBoard.set, q.offBoard.drop.sort()], [{ 'w/T-1': '#1' }, ['w/B', 'w/T-0']]);
  assert.deepEqual(plain(applyPatch(held, q)), plain(later.board));
  const back = stamp(later.sync, board({ offBoard: { ...NAMES, 'w/T-1': '#1' } }));
  assert.deepEqual(plain(patchSince(back.sync, back.board, was.version)).offBoard, { set: { 'w/T-0': '#5000', 'w/T-1': '#1' }, drop: ['w/B'] }, 'a name that comes back is dropped no more');
  assert.equal(patchSince(back.sync, back.board, back.board.version).offBoard, undefined, 'a patch with no name changed carries none');
});

test('a sync file from when the names were one part gives a page from then the whole board, and patches from there on', () => {
  const { sync: now } = stamp(freshSync(START), board());
  const old = { ...now, stamps: { ...now.stamps, 'part:offBoard': now.n }, hashes: { ...now.hashes, 'part:offBoard': 'x' } };
  const next = stamp(old, board({ offBoard: NAMES }));
  assert.equal(patchSince(next.sync, next.board, old.n), null);
  const later = stamp(next.sync, board({ offBoard: { ...NAMES, 'w/B': '#7' } }));
  assert.deepEqual(plain(applyPatch(next.board, patchSince(later.sync, later.board, next.board.version))), plain(later.board));
});

// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md
const { threadPatch } = context.BoardUI;
const line = (text) => ({ ts: `2026-11-06T00:${text}`, who: 'claude', text });
const threadsOf = (map) => ({ threads: new Map(Object.entries(map)) });
// patchSince with the threads the board was stamped beside.
const since = (s, map, n) => patchSince(s, board(), n, threadsOf(map));
const cache = (threads) => new Map(Object.entries(plain(threads)));
const applied = (held, p) => {
  const { set, stale } = threadPatch(held, plain(p).threads || {});
  return plain({ threads: Object.fromEntries([...held, ...set]), stale });
};

test('each card on the board has its thread stamped beside it: a thread that changed alone steps the number, and an unchanged one moves nothing', () => {
  const one = stamp(freshSync(START), board(), threadsOf({ 'w/A': [line('a1')], 'w/B': [] }));
  assert.equal(one.sync.n, START + 1);
  assert.deepEqual(Object.keys(one.sync.threads), ['w/A', 'w/B']);
  assert.equal(one.board.threads, undefined, 'the board itself carries no threads; a whole board has none');
  assert.equal(stamp(one.sync, board(), threadsOf({ 'w/A': [line('a1')], 'w/B': [] })).sync.n, one.sync.n);
  const two = stamp(one.sync, board(), threadsOf({ 'w/A': [line('a1'), line('a2')], 'w/B': [] }));
  assert.equal(two.sync.n, one.sync.n + 1);
  assert.deepEqual(plain(patchSince(two.sync, two.board, one.board.version, threadsOf({ 'w/A': [line('a1'), line('a2')], 'w/B': [] })).threads), { 'w/A': { from: 1, lines: [line('a2')] } }, 'only the lines added since');
});

test("since a number before any thread's lines were edited or removed, the patch carries its whole thread; after it, the lines added since across several changes", () => {
  const at = (threads, s) => stamp(s, board(), threadsOf(threads));
  const one = at({ 'w/A': [line('a1'), line('a2')] }, freshSync(START));
  const edited = at({ 'w/A': [{ ...line('a1'), state: 'answered' }, line('a2')] }, one.sync);
  const more = at({ 'w/A': [{ ...line('a1'), state: 'answered' }, line('a2'), line('a3')] }, edited.sync);
  const most = at({ 'w/A': [{ ...line('a1'), state: 'answered' }, line('a2'), line('a3'), line('a4')] }, more.sync);
  const now = [{ ...line('a1'), state: 'answered' }, line('a2'), line('a3'), line('a4')];
  assert.deepEqual(plain(since(most.sync, { 'w/A': now }, one.board.version).threads), { 'w/A': { from: 0, lines: now } });
  assert.deepEqual(plain(since(most.sync, { 'w/A': now }, edited.board.version).threads), { 'w/A': { from: 2, lines: [line('a3'), line('a4')] } });
  assert.deepEqual(plain(since(most.sync, { 'w/A': now }, more.board.version).threads), { 'w/A': { from: 3, lines: [line('a4')] } });
  assert.equal(since(most.sync, { 'w/A': now }, most.board.version).threads, undefined, 'a patch with no thread changes carries no threads');
  const shorter = at({ 'w/A': [line('a1')] }, most.sync);
  assert.deepEqual(plain(since(shorter.sync, { 'w/A': [line('a1')] }, most.board.version).threads), { 'w/A': { from: 0, lines: [line('a1')] } }, 'a removed line sends it whole');
});

test('a card new to the board comes with its whole thread, and a card that leaves drops its thread from the sync', () => {
  const one = stamp(freshSync(START), board(), threadsOf({ 'w/A': [line('a1')] }));
  const two = stamp(one.sync, board(), threadsOf({ 'w/B': [line('b1')] }));
  assert.deepEqual(Object.keys(two.sync.threads), ['w/B']);
  assert.deepEqual(plain(since(two.sync, { 'w/B': [line('b1')] }, one.board.version).threads), { 'w/B': { from: 0, lines: [line('b1')] } });
});

test('a thread keeps the numbers of its newest appends; a since older than them all gets the thread whole', () => {
  let s = freshSync(START);
  const lines = [];
  ({ sync: s } = stamp(s, board(), threadsOf({ 'w/A': [] })));
  const held = s.n;
  for (let i = 0; i <= THREAD_APPENDS_KEPT; i++) { lines.push(line(`x${i}`)); ({ sync: s } = stamp(s, board(), threadsOf({ 'w/A': lines }))); }
  assert.equal(s.threads['w/A'].appends.length, THREAD_APPENDS_KEPT);
  assert.equal(plain(since(s, { 'w/A': lines }, held).threads)['w/A'].from, 0);
  assert.equal(plain(since(s, { 'w/A': lines }, s.n - 1).threads)['w/A'].from, lines.length - 1);
});

// [A page's update hashes only the threads and notes that changed](../docs/adr/2026-12-26-1010-a-pages-update-hashes-only-what-changed.md)
// The hashes fn takes.
const hashed = (t, fn) => {
  const spy = t.mock.method(crypto, 'createHash');
  fn();
  const { length } = spy.mock.calls;
  spy.mock.restore();
  return length;
};
const bothOf = (threads, notes) => ({ ...threadsOf(threads), ...notesOf(notes) });

test('a stamp hashes no thread or notes that read the same, whether its lines are the same objects or new copies', (t) => {
  const threads = { 'w/A': [Object.freeze(line('a1')), Object.freeze(line('a2'))], 'w/B': [Object.freeze(line('b1'))] };
  const notes = { 'w/A': '# A', 'w/B': null };
  const one = stamp(freshSync(START), board(), bothOf(threads, notes));
  const boardAlone = hashed(t, () => stamp(one.sync, board()));
  assert.equal(hashed(t, () => stamp(one.sync, board(), bothOf(threads, notes))), boardAlone);
  assert.equal(hashed(t, () => stamp(one.sync, board(), bothOf({ 'w/A': [...threads['w/A']], 'w/B': plain(threads['w/B']) }, { ...notes }))), boardAlone, "a line a build makes anew, as a builder's is");
  assert.equal(stamp(one.sync, board(), bothOf(plain(threads), notes)).sync.n, one.sync.n);
});

test('a stamp hashes a changed thread once, its old lines not again, and changed notes once', (t) => {
  const old = Array.from({ length: 100 }, (_, i) => Object.freeze(line(`a${i}`)));
  const one = stamp(freshSync(START), board(), bothOf({ 'w/A': old, 'w/B': [] }, { 'w/A': '# A' }));
  const boardAlone = hashed(t, () => stamp(one.sync, board()));
  const appended = { 'w/A': [...plain(old), line('new')], 'w/B': [] };
  assert.equal(hashed(t, () => stamp(one.sync, board(), bothOf(appended, { 'w/A': '# A' }))), boardAlone + 1);
  assert.equal(hashed(t, () => stamp(one.sync, board(), bothOf({ 'w/A': old, 'w/B': [] }, { 'w/A': '# A, changed' }))), boardAlone + 1);
});

test('a sync file read back hashes every thread and notes once, then none', (t) => {
  const kept = bothOf({ 'w/A': [line('a1')], 'w/B': [] }, { 'w/A': '# A' });
  const { sync } = stamp(freshSync(START), board(), kept);
  const read = plain(sync);
  const boardAlone = hashed(t, () => stamp(read, board()));
  assert.equal(hashed(t, () => stamp(read, board(), kept)), boardAlone + 3);
  assert.equal(hashed(t, () => stamp(read, board(), kept)), boardAlone);
  assert.equal(stamp(read, board(), kept).sync.n, sync.n);
});

test("an array of lines the caller adds to after a stamp is still seen to have changed", () => {
  const lines = [line('a1')];
  const one = stamp(freshSync(START), board(), threadsOf({ 'w/A': lines }));
  lines.push(line('a2'));
  assert.equal(stamp(one.sync, board(), threadsOf({ 'w/A': lines })).sync.n, one.sync.n + 1);
});

test("the page appends a thread's new lines to the copy it holds, takes a whole thread in place, and names a thread whose copy doesn't end where the lines start as one to fetch", () => {
  const one = stamp(freshSync(START), board(), threadsOf({ 'w/A': [line('a1')], 'w/B': [line('b1')], 'w/C': [line('c1')] }));
  const now = { 'w/A': [line('a1'), line('a2')], 'w/B': [line('B1')], 'w/C': [line('c1'), line('c2')] };
  const p = since(stamp(one.sync, board(), threadsOf(now)).sync, now, one.board.version);
  const held = cache({ 'w/A': [line('a1')], 'w/B': [line('b1')] });
  const { threads, stale } = applied(held, p);
  assert.deepEqual(threads, { 'w/A': [line('a1'), line('a2')], 'w/B': [line('B1')] });
  assert.deepEqual(stale, ['w/C'], 'a thread the page never held');
  assert.deepEqual(applied(cache({ 'w/A': [line('a1'), line('a2')] }), p).stale, ['w/A', 'w/C'], 'a thread already fetched past the patch is fetched again rather than doubled');
  assert.deepEqual(held.get('w/A'), [line('a1')], 'the cache it was given stays as it was');
});

// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md
const notesOf = (map) => ({ notes: new Map(Object.entries(map)) });
const withNotes = (s, notes) => stamp(s, board(), notesOf(notes));
const notesSince = (s, notes, n) => plain(patchSince(s, board(), n, notesOf(notes))).notes;

test("each card's notes are stamped beside the board: notes that changed alone step the number, unchanged ones move nothing, and a whole board carries none", () => {
  const one = withNotes(freshSync(START), { 'w/A': '# A', 'w/B': null });
  assert.equal(one.sync.n, START + 1);
  assert.deepEqual(Object.keys(one.sync.notes), ['w/A', 'w/B']);
  assert.equal(one.board.notes, undefined, 'the board itself carries no notes; a whole board has none');
  assert.equal(withNotes(one.sync, { 'w/A': '# A', 'w/B': null }).sync.n, one.sync.n);
  const two = withNotes(one.sync, { 'w/A': '# A\n\n## Build notes', 'w/B': null });
  assert.equal(two.sync.n, one.sync.n + 1);
  assert.deepEqual(notesSince(two.sync, { 'w/A': '# A\n\n## Build notes', 'w/B': null }, one.board.version), { 'w/A': '# A\n\n## Build notes' }, 'changed notes come whole');
  assert.equal(notesSince(two.sync, { 'w/A': '# A\n\n## Build notes', 'w/B': null }, two.board.version), undefined, 'a patch with no notes changes carries no notes');
});

test('notes a card gains or loses since come in the patch, null for none, and a card that leaves the board drops its notes from the sync', () => {
  const one = withNotes(freshSync(START), { 'w/A': '# A', 'w/B': null });
  const two = withNotes(one.sync, { 'w/A': null, 'w/B': '# B' });
  assert.deepEqual(notesSince(two.sync, { 'w/A': null, 'w/B': '# B' }, one.board.version), { 'w/A': null, 'w/B': '# B' });
  const three = withNotes(two.sync, { 'w/B': '# B' });
  assert.equal(three.sync.n, two.sync.n + 1);
  assert.deepEqual(Object.keys(three.sync.notes), ['w/B']);
  assert.deepEqual(notesSince(three.sync, { 'w/B': '# B' }, one.board.version), { 'w/B': '# B' });
});

// [One table says what a device keeps](../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
test("the server reads each row for the tasks its category calls for: threads and notes for every task on the board, Done too, prototypes, resolved questions and runs for the active ones, null for none", () => {
  const items = [card('w/A', 'progress'), card('w/B'), card('w/D', 'done')];
  const built = { threadViews: { 'w/A': [line('a1')], 'w/B': [], 'w/D': [line('d1')], 'w/gone': [line('x')] }, cardNotes: { 'w/A': '# A', 'w/B': null, 'w/D': '# D', 'w/gone': '# Gone' }, cardPrototypes: { 'w/A': { cart: {} }, 'w/D': { old: {} } },
    cardResolved: { 'w/A': [{ id: 'q1', state: 'resolved' }], 'w/D': [{ id: 'q2', state: 'resolved' }] },
    cardRuns: { 'w/A': { r1: { notes: '# N', told: [], logs: [['old.log', { kind: 'claude', over: true }], ['new.log', { kind: 'claude', over: false }]] } } } };
  const kept = keptOf(built, items);
  assert.deepEqual(Object.fromEntries(Object.entries(kept).map(([name, values]) => [name, Object.fromEntries(values)])), {
    threads: { 'w/A': [line('a1')], 'w/B': [], 'w/D': [line('d1')] },
    notes: { 'w/A': '# A', 'w/B': null, 'w/D': '# D' },
    prototypes: { 'w/A': { cart: {} }, 'w/B': null },
    resolved: { 'w/A': [{ id: 'q1', state: 'resolved' }], 'w/B': null },
    runs: { 'w/A': { r1: { notes: '# N', told: [], logs: 2, live: true } }, 'w/B': null },
  });
});

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
test("a patch carries only a task's runs that changed since, null for one that went, and the sync answer every one", () => {
  const items = { items: [card('w/A', 'progress')], owner: [] };
  const runsOf = (runs) => ({ runs: new Map([['w/A', runs]]) });
  const said = (notes) => ({ notes, told: [], logs: 1, live: true });
  const one = stamp(freshSync(START), board(items), runsOf({ r1: said('a'), r2: said('b') }));
  const next = runsOf({ r1: said('a'), r2: said('b, then more') });
  const two = stamp(one.sync, board(items), next);
  assert.equal(two.sync.n, one.sync.n + 1);
  assert.deepEqual(plain(patchSince(two.sync, two.board, one.board.version, next)).runs, { 'w/A': { r2: said('b, then more') } });
  const gone = stamp(two.sync, board(items), runsOf({ r1: said('a') }));
  assert.deepEqual(plain(patchSince(gone.sync, gone.board, two.board.version, runsOf({ r1: said('a') }))).runs, { 'w/A': { r2: null } });
  const none = stamp(gone.sync, board(items), runsOf(null));
  assert.deepEqual(plain(patchSince(none.sync, none.board, two.board.version, runsOf(null))).runs, { 'w/A': { r1: null, r2: null } });
  assert.equal(plain(patchSince(none.sync, none.board, none.board.version, runsOf(null))).runs, undefined);
});

test("a row kept for active tasks alone sends nothing more for one that moved to Done, answers none in the Done tasks' part, and sends it whole once the task is reopened", () => {
  const at = (lane) => ({ items: [card('w/A', lane)], owner: [] });
  const one = stamp(freshSync(START), board(at('todo')), notesOf({ 'w/A': '# A' }));
  const done = stamp(one.sync, board(at('done')), notesOf({}));
  assert.equal(plain(patchSince(done.sync, done.board, one.board.version, notesOf({}))).notes, undefined);
  assert.deepEqual(plain(syncAnswer(done.board, { ...threadsOf({ 'w/A': [line('a1')] }), ...notesOf({}), prototypes: new Map(), resolved: new Map(), runs: new Map() }, 'done')), { threads: { 'w/A': [line('a1')] }, notes: {}, prototypes: {}, resolved: {}, runs: {}, questions: {} });
  const back = stamp(done.sync, board(at('review')), notesOf({ 'w/A': '# A' }));
  assert.deepEqual(plain(patchSince(back.sync, back.board, done.board.version, notesOf({ 'w/A': '# A' }))).notes, { 'w/A': '# A' });
});

test('a sync file from before notes were stamped stamps every card\'s notes once, so its first patch carries them all', () => {
  const { sync: old } = stamp(freshSync(START), board());
  delete old.notes;
  const next = withNotes(old, { 'w/A': '# A' });
  assert.equal(next.sync.n, old.n + 1);
  assert.deepEqual(notesSince(next.sync, { 'w/A': '# A' }, old.n), { 'w/A': '# A' });
});
