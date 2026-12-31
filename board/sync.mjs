// The board's change numbers (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md). One counter, n, steps once
// for each built board that differs from the one before; each card, question and topic carries the number of its last
// change as changed, and the board carries n as its version. A page that holds the board at some number asks for what
// came after it, and patchSince answers from the current board alone: every record whose number is above it, the
// removals above it, and each other part of the board, sent whole, that changed above it. server.mjs keeps the state in
// data/sync.json, so a restart carries on counting; public/ui-patch.js applies the patch on the page.
// [One table says what a device keeps](../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md): what a task
// brings to the device beside the board, a row of KEPT (public/ui-enums.js) for each kind, rides the same counter. kept
// is {<row>: Map of a task's key → its thing} for the tasks the row's category calls for (keptOf). A whole board carries
// none of it; a patch carries each one changed since, as its row says (SENT).
// [The board sends every archived task's name](../docs/adr/2026-12-24-2328-the-board-sends-every-archived-tasks-name.md):
// each name in offBoard ({<key>: <ref>}) is stamped by itself, so a patch carries the names that changed.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { replace } from './files.mjs';
import { KEPT, SYNCED, keeps } from './page-enums.mjs';
import { pageRuns } from './run-read.mjs';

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

// {<row>: fn(row)} for each of a task's rows that ride the sync.
/** @returns {any} */
const eachRow = (fn) => Object.fromEntries(SYNCED.map((name) => [name, fn(name)]));

// The state of a sync file that doesn't exist yet. It counts from start, the time in ms it begins, so a number a page
// holds from an earlier file is below its floor and gets the whole board. floor is the lowest since it can answer.
export const freshSync = (start) => ({ n: start, floor: start, stamps: {}, hashes: {}, tombstones: [], ...eachRow(() => ({})) });

// How each row reads a task's thing off the build (server.mjs buildPageBoard): its messages, its markdown, its
// prototypes' packs by topic (prototype-pack.mjs), its resolved questions and its runs (run-read.mjs pageRuns), each but
// the first null for none.
const READ = {
  threads: (built, key) => built.threadViews[key],
  notes: (built, key) => built.cardNotes[key] ?? null,
  prototypes: (built, key) => built.cardPrototypes[key] ?? null,
  resolved: (built, key) => built.cardResolved[key] ?? null,
  runs: (built, key) => pageRuns(built.cardRuns[key] ?? null),
};
// → kept for the board's items
export const keptOf = (built, items) => eachRow((name) => new Map(items.filter((i) => keeps(name, i)).map((i) => [i.key, READ[name](built, i.key)])));

// How a row's sent keeps the record of a thing whose hash h is new at n, over its old record, and what a patch sends of it
// since a number below its last change. Every record has n, the number of its last change, and h.
const WHOLE = { record: (old, thing, h, n) => ({ n, h }), since: (record, thing) => thing };
const SENT = {
  text: WHOLE,
  packs: WHOLE,
  // each is {<run>: {n, h}} for the task's runs, with no h once one has gone, which a patch sends as null.
  runs: {
    record(old, runs, h, n) {
      const each = Object.fromEntries(Object.entries(old?.each ?? {}).filter(([run]) => !runs?.[run]).map(([run, was]) => [run, was.h ? { n } : was]));
      for (const [run, said] of Object.entries(runs ?? {})) {
        const now = hash(said);
        each[run] = old?.each[run]?.h === now ? old.each[run] : { n, h: now };
      }
      return { n, h, each };
    },
    since: (record, runs, since) => Object.fromEntries(Object.entries(record.each).filter(([, { n }]) => n > since).map(([run]) => [run, runs?.[run] ?? null])),
  },
  // docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md: h is the hash of its len lines, and appends [[n, from], …]
  // each append since cut, the lines from index from on added at n. A since below cut gets them whole.
  lines: {
    record(old, lines, h, n, before) {
      // Whether old's lines still lead the thread: as the lines it was made of, else by their hash.
      const led = old && lines.length > old.len && (before ? isDeepStrictEqual(before, lines.slice(0, old.len)) : hash(lines.slice(0, old.len)) === old.h);
      if (!led) return { n, cut: n, len: lines.length, h, appends: [] };
      const appends = [...old.appends, [n, old.len]];
      const dropped = appends.splice(0, Math.max(0, appends.length - THREAD_APPENDS_KEPT));
      return { n, cut: Math.max(old.cut, dropped.at(-1)?.[0] ?? old.cut), len: lines.length, h, appends };
    },
    since(record, lines, since) {
      const from = since < record.cut ? 0 : record.appends.find(([n]) => n > since)[1];
      return { from, lines: lines.slice(from) };
    },
  },
};

// [A page's update hashes only the threads and notes that changed](../docs/adr/2026-12-26-1010-a-pages-update-hashes-only-what-changed.md)
// The thing each record was last made of in this process, so one that reads the same is not hashed again: a kept line is
// the same frozen object (thread-cache.mjs), and one a build makes anew is compared by value. A record read from
// data/sync.json has none, so its thing is hashed once.
const madeOf = new WeakMap();

// A row's records after was, for its things now (key → thing). → the records, or null when none changed or went.
function recordsOf(name, was = {}, things = new Map(), n) {
  let changed = Object.keys(was).some((key) => !things.has(key));
  const out = {};
  for (const [key, thing] of things) {
    const old = was[key];
    const before = old && madeOf.get(old);
    let record = old;
    if (before === undefined || !isDeepStrictEqual(before, thing)) {
      const h = hash(thing);
      if (old?.h !== h) {
        changed = true;
        record = SENT[KEPT[name].sent].record(old, thing, h, n, before);
      }
    }
    // A thread's array is copied, so a line its caller adds to it later still shows as one.
    madeOf.set(record, Array.isArray(thing) ? [...thing] : thing);
    out[key] = record;
  }
  return changed ? out : null;
}

// → {sync, board}: sync moved on by board and kept (n stepped once when anything in them changed or went), and board with
// n as its version and each record's changed. Leaves sync and board as they were.
export function stamp(sync, board, kept = {}) {
  const now = hashes(board);
  const changed = [...now].filter(([id, h]) => sync.hashes[id] !== h);
  const gone = Object.keys(sync.hashes).filter((id) => !now.has(id));
  const records = eachRow((name) => recordsOf(name, sync[name], kept[name], sync.n + 1));
  let next = sync;
  if (changed.length || gone.length || Object.values(records).some(Boolean)) {
    const n = sync.n + 1;
    const stamps = { ...sync.stamps };
    const held = { ...sync.hashes };
    for (const [id, h] of changed) { stamps[id] = n; held[id] = h; }
    for (const id of gone) { delete stamps[id]; delete held[id]; }
    const tombstones = [...sync.tombstones.filter((t) => !now.has(t.id)), ...gone.map((id) => ({ id, n }))];
    const dropped = tombstones.splice(0, Math.max(0, tombstones.length - TOMBSTONES_KEPT));
    // A sync file from when offBoard was one part: a page from then takes the whole board, as its code reads no names patch.
    const wasPart = 'part:offBoard' in sync.hashes ? n : sync.floor;
    next = { n, floor: Math.max(wasPart, dropped.at(-1)?.n ?? sync.floor), stamps, hashes: held, tombstones, ...eachRow((name) => records[name] || sync[name] || {}) };
  }
  const out = { ...board, version: next.n };
  for (const [name, id] of Object.entries(LISTS)) {
    if (board[name]) out[name] = board[name].map((r) => ({ ...r, changed: next.stamps[`${name}:${r[id]}`] }));
  }
  return { sync: next, board: out };
}

// board is the one sync last stamped, and kept what it stamped beside it. → {since, version, generatedAt,
// set, unset, lists: {<list>: {set, drop, order?}}, offBoard?: {set: {<key>: ref}, drop: [key]},
// threads?: {<key>: {from, lines}}, notes?: {<key>: markdown or null}, prototypes?: {<key>: packs or null}} with what changed after since, or null when since
// is no number this sync can answer from. A thread's lines take the place of its messages from index from on: from 0 is
// the whole thread. A task a row stops keeping sends nothing: the page drops it by the same table.
export function patchSince(sync, board, since, kept = {}) {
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
  const sent = /** @type {any} */ ({});
  for (const name of SYNCED) {
    const late = Object.entries(sync[name] || {}).filter(([, record]) => record.n > since);
    if (late.length) sent[name] = Object.fromEntries(late.map(([key, record]) => [key, SENT[KEPT[name].sent].since(record, kept[name].get(key), since)]));
  }
  return { since, version: sync.n, generatedAt: board.generatedAt, set, unset, lists, ...(Object.keys(names.set).length || names.drop.length ? { offBoard: names } : {}), ...sent };
}

// docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
// The whole board as a page first draws it: board without each question's context and options, which syncAnswer brings.
export const firstBoard = (board) => ({ ...board, owner: board.owner.map((q) => Object.fromEntries(Object.entries(q).filter(([field]) => !KEPT.questions.fields.includes(field)))) });

// What a whole board leaves out, for its open cards or its Done ones (cards: 'open' | 'done'), from the same stamped
// board and kept patchSince reads: {threads: {<key>: messages}, notes: {<key>: markdown}, questions: {<id>:
// {context, options}}}, a card with nothing of a row left out of it, and every question's in the open cards' answer.
export function syncAnswer(board, kept, cards) {
  const keys = board.items.filter((i) => (i.lane === 'done') === (cards === 'done')).map((i) => i.key);
  return {
    ...eachRow((name) => Object.fromEntries(keys.map((k) => [k, kept[name].get(k)]).filter(([, thing]) => (thing ?? null) !== null))),
    questions: cards === 'done' ? {} : Object.fromEntries(board.owner.map((q) => [q.id, Object.fromEntries(KEPT.questions.fields.map((field) => [field, q[field]]))])),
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
