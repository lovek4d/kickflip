// The board's change numbers (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md). One counter, n, steps once
// for each built board that differs from the one before; each card, question and topic carries the number of its last
// change as changed, and the board carries n as its version. A page that holds the board at some number asks for what
// came after it, and patchSince answers from the current board alone: every record whose number is above it, the
// removals above it, and each other part of the board, sent whole, that changed above it. server.mjs keeps the state in
// data/sync.json, so a restart carries on counting; public/ui-patch.js applies the patch on the page.
// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md: each card's thread rides the same counter beside the board.
// A whole board carries no threads; a patch carries, for each thread changed since, the lines added since, or the whole
// thread when a line already sent was edited or removed since.
// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md: each card's notes ride it too, sent whole when they changed.
// [The board sends every archived task's name](../docs/adr/2026-12-24-2328-the-board-sends-every-archived-tasks-name.md):
// each name in offBoard ({<key>: <ref>}) is stamped by itself, so a patch carries the names that changed.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { replace } from './files.mjs';

// Each list of records and the field that names a record in it.
const LISTS = { items: 'key', owner: 'id', ownerTopics: 'id' };
// Fields of a page board that are neither records nor stamped parts.
const OWN = new Set(['version', 'generatedAt', 'onHost', 'offBoard', ...Object.keys(LISTS)]);
// The removals kept; a since older than the newest one dropped gets the whole board.
export const TOMBSTONES_KEPT = 1000;
// The appends kept per thread; a since older than the oldest kept gets the thread whole.
export const THREAD_APPENDS_KEPT = 50;

const hash = (v) => crypto.createHash('sha1').update(JSON.stringify(v) ?? '').digest('base64url').slice(0, 16);

// A board's stamped things by id → hash: each record (`<list>:<id>`, its own changed left out), each list's order
// (`order:<list>`), each archived card's name (`offBoard:<key>`), whose ref stands as its own hash, and each other part
// (`part:<name>`).
function hashes(board) {
  const out = new Map(Object.entries(board.offBoard || {}).map(([key, ref]) => [`offBoard:${key}`, ref]));
  for (const [name, id] of Object.entries(LISTS)) {
    const list = board[name] || [];
    for (const { changed: _, ...r } of list) out.set(`${name}:${r[id]}`, hash(r));
    out.set(`order:${name}`, hash(list.map((r) => r[id])));
  }
  for (const [k, v] of Object.entries(board)) if (!OWN.has(k)) out.set(`part:${k}`, hash(v));
  return out;
}

// The state of a sync file that doesn't exist yet. It counts from start, the time in ms it begins, so a number a page
// holds from an earlier file is below its floor and gets the whole board. floor is the lowest since it can answer.
export const freshSync = (start) => ({ n: start, floor: start, stamps: {}, hashes: {}, tombstones: [], threads: {}, notes: {} });

// The thread records of the cards in threads (key → its messages), each {n, cut, len, h, appends}: n the number of its
// last change, h the hash of its len messages, and appends [[n, from], …] each append since cut, the lines from index
// from on added at n. A since below cut gets the thread whole. → the records, or null when none changed or went.
function threadRecords(was = {}, threads, n) {
  let changed = Object.keys(was).some((key) => !threads.has(key));
  const out = {};
  for (const [key, msgs] of threads) {
    const old = was[key];
    const h = hash(msgs);
    if (old?.h === h) { out[key] = old; continue; }
    changed = true;
    if (old && msgs.length > old.len && hash(msgs.slice(0, old.len)) === old.h) {
      const appends = [...old.appends, [n, old.len]];
      const dropped = appends.splice(0, Math.max(0, appends.length - THREAD_APPENDS_KEPT));
      out[key] = { n, cut: Math.max(old.cut, dropped.at(-1)?.[0] ?? old.cut), len: msgs.length, h, appends };
    } else out[key] = { n, cut: n, len: msgs.length, h, appends: [] };
  }
  return changed ? out : null;
}

// The notes records of the cards in notes (key → its markdown, or null for none), each {n, h}: n the number of its last
// change and h the hash of its markdown. → the records, or null when none changed or went.
function noteRecords(was = {}, notes, n) {
  let changed = Object.keys(was).some((key) => !notes.has(key));
  const out = {};
  for (const [key, markdown] of notes) {
    const h = hash(markdown);
    if (was[key]?.h === h) { out[key] = was[key]; continue; }
    changed = true;
    out[key] = { n, h };
  }
  return changed ? out : null;
}

// → {sync, board}: sync moved on by board, threads, the messages of each card on it by key, and notes, the markdown of
// each card on it by key or null for none (n stepped once when anything in them changed or went), and board with n as
// its version and each record's changed. Leaves sync and board as they were.
export function stamp(sync, board, threads = new Map(), notes = new Map()) {
  const now = hashes(board);
  const changed = [...now].filter(([id, h]) => sync.hashes[id] !== h);
  const gone = Object.keys(sync.hashes).filter((id) => !now.has(id));
  const threadsNext = threadRecords(sync.threads, threads, sync.n + 1);
  const notesNext = noteRecords(sync.notes, notes, sync.n + 1);
  let next = sync;
  if (changed.length || gone.length || threadsNext || notesNext) {
    const n = sync.n + 1;
    const stamps = { ...sync.stamps };
    const kept = { ...sync.hashes };
    for (const [id, h] of changed) { stamps[id] = n; kept[id] = h; }
    for (const id of gone) { delete stamps[id]; delete kept[id]; }
    const tombstones = [...sync.tombstones.filter((t) => !now.has(t.id)), ...gone.map((id) => ({ id, n }))];
    const dropped = tombstones.splice(0, Math.max(0, tombstones.length - TOMBSTONES_KEPT));
    // A sync file from when offBoard was one part: a page from then takes the whole board, as its code reads no names patch.
    const wasPart = 'part:offBoard' in sync.hashes ? n : sync.floor;
    next = { n, floor: Math.max(wasPart, dropped.at(-1)?.n ?? sync.floor), stamps, hashes: kept, tombstones, threads: threadsNext || sync.threads || {}, notes: notesNext || sync.notes || {} };
  }
  const out = { ...board, version: next.n };
  for (const [name, id] of Object.entries(LISTS)) {
    if (board[name]) out[name] = board[name].map((r) => ({ ...r, changed: next.stamps[`${name}:${r[id]}`] }));
  }
  return { sync: next, board: out };
}

// board is the one sync last stamped, and threads and notes what it stamped beside it. → {since, version, generatedAt,
// set, unset, lists: {<list>: {set, drop, order?}}, offBoard?: {set: {<key>: ref}, drop: [key]},
// threads?: {<key>: {from, lines}}, notes?: {<key>: markdown or null}} with what changed after since, or null when since
// is no number this sync can answer from. A thread's lines take the place of its messages from index from on: from 0 is
// the whole thread.
export function patchSince(sync, board, since, threads = new Map(), notes = new Map()) {
  if (!Number.isInteger(since) || since < sync.floor || since > sync.n) return null;
  const after = (id) => sync.stamps[id] > since;
  const gone = sync.tombstones.filter((t) => t.n > since).map((t) => t.id);
  const dropped = (kind) => gone.filter((id) => id.startsWith(`${kind}:`)).map((id) => id.slice(kind.length + 1));
  const set = {};
  for (const [k, v] of Object.entries(board)) if (!OWN.has(k) && after(`part:${k}`)) set[k] = v;
  const unset = dropped('part');
  const names = { set: Object.fromEntries(Object.entries(board.offBoard || {}).filter(([key]) => after(`offBoard:${key}`))), drop: dropped('offBoard') };
  const lists = {};
  for (const [name, id] of Object.entries(LISTS)) {
    const p = {
      set: (board[name] || []).filter((r) => r.changed > since),
      drop: dropped(name),
      ...(after(`order:${name}`) ? { order: (board[name] || []).map((r) => r[id]) } : {}),
    };
    if (p.set.length || p.drop.length || p.order) lists[name] = p;
  }
  const sent = {};
  for (const [key, t] of Object.entries(sync.threads || {})) {
    if (t.n <= since) continue;
    const from = since < t.cut ? 0 : t.appends.find(([n]) => n > since)[1];
    sent[key] = { from, lines: threads.get(key).slice(from) };
  }
  const notesSent = {};
  for (const [key, t] of Object.entries(sync.notes || {})) if (t.n > since) notesSent[key] = notes.get(key);
  return { since, version: sync.n, generatedAt: board.generatedAt, set, unset, lists, ...(Object.keys(names.set).length || names.drop.length ? { offBoard: names } : {}), ...(Object.keys(sent).length ? { threads: sent } : {}),
    ...(Object.keys(notesSent).length ? { notes: notesSent } : {}) };
}

// docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
// The whole board as a page first draws it: board without each question's context and options, which syncAnswer brings.
export const firstBoard = (board) => ({ ...board, owner: board.owner.map(({ context: _, options: __, ...q }) => q) });

// What a whole board leaves out, for its open cards or its Done ones (cards: 'open' | 'done'), from the same stamped
// board, threads and notes patchSince reads: {threads: {<key>: messages}, notes: {<key>: markdown}, questions: {<id>:
// {context, options}}}, a card with no notes left out of notes, and every question's in the open cards' answer.
export function syncAnswer(board, threads, notes, cards) {
  const keys = board.items.filter((i) => (i.lane === 'done') === (cards === 'done')).map((i) => i.key);
  return {
    threads: Object.fromEntries(keys.map((k) => [k, threads.get(k)])),
    notes: Object.fromEntries(keys.map((k) => [k, notes.get(k)]).filter(([, markdown]) => markdown !== null)),
    questions: cards === 'done' ? {} : Object.fromEntries(board.owner.map((q) => [q.id, { context: q.context, options: q.options }])),
  };
}

// data/sync.json → the state it holds, or a fresh one starting now when there is none.
export async function readSync(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return freshSync(Date.now());
  }
}

// Told to no board: the server's changed ignores data/sync.json.
export const writeSync = (file, sync) => replace(file, JSON.stringify(sync) + '\n', { told: false });
