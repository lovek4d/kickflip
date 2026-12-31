// docs/adr/2026-11-17-0521-every-process-writes-site-data-through-one-files-module.md
// How every process (the CLI through store.mjs, the board server, the hub) reads and writes a board's data files: JSON
// files changed by an edit under their lock or replaced whole (Saving a shared file, below), each by a rename of a tmp
// file of the write's own, JSON-lines appends, the event log's one append, and the change signal each write sends the
// board servers that show the file (wrote).
import { AsyncLocalStorage } from 'node:async_hooks';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { isBoardSite, readManifest } from '../hub/boards.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { keepBadBytes } from '../shared/keep-bad.mjs';
import { failedRead, plainRead } from '../shared/sure-read.mjs';
import { dayFile, dayFiles } from '../shared/retention.mjs';
import { recordBoardFile } from '../shared/setting-audit.mjs';
import { currentRoute } from '../hub/routes.mjs';
import { fail } from './checks.mjs';
import { madeBefore } from './made.mjs';
import { withSlackThreads } from './slack-threads.mjs';

export const sitesDir = () => path.join(os.homedir(), '.claude', 'kickflip', 'sites');
export const wavesDir = () => path.join(os.homedir(), '.claude', 'waves');
// A route a board was renamed from is its current one's folder.
export async function siteDir(route) {
  if (!/^[\w-]+$/.test(route || '')) fail(`--site takes a route such as ios-orchestrator, not "${route}"`);
  const dir = path.join(sitesDir(), currentRoute(route));
  if (!(await fs.stat(dir).then((s) => s.isDirectory(), () => false))) fail(`no site at ${dir}`);
  return dir;
}

// f's value, for reading: a change to it is saved only by an edit (Saving a shared file, below). Every reader here gives its
// fallback for a file it can't read, unless it runs in sureRead (shared/sure-read.mjs), as work that writes from what it
// read does.
export const readJSON = async (f, fallback) => {
  let text;
  try { text = await fs.readFile(f, 'utf8'); } catch (e) { failedRead(f, e); return fallback; }
  try { return JSON.parse(text); } catch { keepBadBytes(f, text); return fallback; }
};

// [A file that hasn't changed isn't read again](../docs/adr/2026-12-25-0045-a-file-that-hasnt-changed-isnt-read-again.md)
// What each caller made of a file, kept in this process until the file's stamp moves: its inode, size, and modified and
// changed dates (the last moves with its mode too, so a file that can no longer be read is found out). Every read stats
// the file, so nothing is kept by time.
// - read(f, make, by): the kept value, else make(st, was)'s, st the file's stat and was the value made of it before. by is
//   what else make reads, and moves the stamp too. A failed stat or make throws and keeps nothing new.
// - readSync(f, make): read for a caller that can't wait, make(st, was) giving the value itself.
// - last(f): the value last made of f, whether or not f still matches it; none once f was found gone.
// The value is shared by every reader until the file moves, so make gives one nobody can change: a string, or frozen.
// settles: a value made within that many ms of f's last change isn't kept.
export function keeper({ settles = 0 } = {}) {
  const kept = new Map();
  const stampOf = (st, by) => [st.ino, st.size, st.mtimeMs, st.ctimeMs, by].join('\n');
  // asked: when f's stat was asked for, before make read anything.
  const keep = (f, st, asked, stamp, value) => {
    if (!settles || asked - st.ctimeMs > settles) kept.set(f, { stamp, value });
    return value;
  };
  const gone = (f, e) => { if (e.code === 'ENOENT') kept.delete(f); throw e; };
  return {
    async read(f, make, by = '') {
      try {
        const asked = Date.now();
        const st = await fs.stat(f);
        const stamp = stampOf(st, by);
        const was = kept.get(f);
        if (was?.stamp === stamp) return was.value;
        return keep(f, st, asked, stamp, await make(st, was?.value));
      } catch (e) { return gone(f, e); }
    },
    readSync(f, make) {
      try {
        const asked = Date.now();
        const st = fsSync.statSync(f);
        const stamp = stampOf(st, '');
        const was = kept.get(f);
        if (was?.stamp === stamp) return was.value;
        return keep(f, st, asked, stamp, make(st, was?.value));
      } catch (e) { return gone(f, e); }
    },
    last: (f) => kept.get(f)?.value,
  };
}
// A keeper of what is made of a folder of files that are each saved by a rename into it, which moves the folder's dates. Its
// size and inode can stay the same, and Linux dates a change by the clock's tick, so two saves in one tick read alike: a
// value made this soon after a change isn't kept.
export const folderKeeper = () => keeper({ settles: 2000 });
export const frozen = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) frozen(v[k]); }
  return v;
};
// make of f's JSON value, frozen. Bytes that don't parse are kept beside it (keep-bad.mjs), and throw.
async function madeOfJSON(f, make = (value) => value) {
  const text = await fs.readFile(f, 'utf8');
  let value;
  try { value = JSON.parse(text); } catch (e) { keepBadBytes(f, text); throw e; }
  return frozen(make(value));
}
// [A task's thread is one module that knows no lane](../docs/adr/2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md)
// readJSON for a reader that changes nothing in the value, which is kept, frozen, and the same object until the file
// changes, so the same object is the same content (thread-cache.mjs).
const values = keeper();
export async function readKept(f, fallback = null) {
  try { return await values.read(f, () => madeOfJSON(f)); } catch (e) { failedRead(f, e); return fallback; }
}
// [The board sends every archived task's name](../docs/adr/2026-12-24-2328-the-board-sends-every-archived-tasks-name.md)
// make(value) for f's JSON value ({} with no such file or one that doesn't parse), kept without the value it was made from.
// by: what else make reads. A failed read is told as every reader's is, and where its fallback stands it gives what the
// last good read made.
const made = keeper();
export async function keptJSON(f, by, make) {
  try { return await made.read(f, () => madeOfJSON(f, make), by); } catch (e) {
    failedRead(f, e);
    return (e.code && made.last(f)) || frozen(make({}));
  }
}

export const boardConfig = async (site) => ({ title: 'Board', items: 'waves', ...(site ? await readJSON(path.join(site, 'board.json'), {}) : {}) });

// Each item file the board shows: {slug, dir, file}. Builder records sit in <dir>/agents.
export async function itemSources(site) {
  const cfg = await boardConfig(site);
  if (cfg.items === 'waves') {
    try {
      return (await fs.readdir(wavesDir(), { withFileTypes: true })).filter((d) => d.isDirectory())
        .map((d) => ({ slug: d.name, dir: path.join(wavesDir(), d.name), file: path.join(wavesDir(), d.name, 'wave.json') }));
    } catch (e) { failedRead(wavesDir(), e); return []; }
  }
  const file = path.resolve(site, cfg.items);
  return [{ slug: cfg.slug || path.basename(cfg.items, '.json'), dir: path.dirname(file), file }];
}

// The names in dir, [] when there is no such folder.
export const namesIn = (dir) => fs.readdir(dir).catch((e) => { failedRead(dir, e); return []; });

// docs/adr/2026-11-16-0205-the-event-log-and-threads-are-parsed-once-and-archived-cards-agent-files-go-unread.md
// The lines of an append-only JSON-lines file (a day of the event log, a thread), each parsed once in this process: once
// the file's stamp moves (keeper), a read parses only the bytes appended since the last, read from the start of the last
// whole line it kept, so a file rewritten under it shows in bytes that no longer match and is read whole again, as is
// one replaced (another inode) or rewritten to the same length. A last line with no newline counts once it parses, and is
// left out while it is still being written. A broken whole line makes the file read as empty. → a new array each call, of
// frozen lines, so no caller changes what another reads.
const logs = keeper();
const parseLines = (text) => text.split('\n').filter(Boolean).map((l) => frozen(JSON.parse(l)));
export async function readLog(file) {
  try {
    const { lines, open } = await logs.read(file, (st, was) => logRead(file, st, was));
    return [...lines, ...open];
  } catch (e) { failedRead(file, e); return []; }
}
// What readLog keeps of file, whose stat is st, from was, what it kept before.
async function logRead(file, st, was) {
  let kept = was?.ino === st.ino && st.size > was.size ? was : null;
  for (;;) {
    const from = kept ? kept.end - kept.tail.length : 0;
    const fh = await fs.open(file);
    let buf;
    try {
      buf = Buffer.alloc(Math.max(0, st.size - from));
      buf = buf.subarray(0, (await fh.read(buf, 0, buf.length, from)).bytesRead);
    } finally { await fh.close(); }
    if (kept && !buf.subarray(0, kept.tail.length).equals(kept.tail)) { kept = null; continue; }
    const start = kept ? kept.tail.length : 0;
    const lastNewline = buf.lastIndexOf(10);
    const parsed = lastNewline >= start ? parseLines(buf.subarray(start, lastNewline + 1).toString('utf8')) : [];
    let open = [];
    try { open = parseLines(buf.subarray(lastNewline + 1).toString('utf8')); } catch {}
    const tailFrom = lastNewline > 0 ? buf.lastIndexOf(10, lastNewline - 1) + 1 : 0;
    return {
      ino: st.ino, size: from + buf.length, end: from + lastNewline + 1,
      tail: lastNewline >= 0 ? Buffer.from(buf.subarray(tailFrom, lastNewline + 1)) : Buffer.alloc(0),
      lines: kept ? kept.lines.concat(parsed) : parsed, open,
    };
  }
}

// docs/adr/2026-11-16-0312-a-store-write-tells-its-board-server.md
// The board servers running in this process, by site: startServer's changed(file), which a write in their folders calls
// directly. → a function that stops it
const servers = new Map();
export function tellOnWrite(site, changed) {
  servers.set(path.resolve(site), changed);
  return () => servers.delete(path.resolve(site));
}
const inside = (dir, file) => file === dir || file.startsWith(dir + path.sep);
// After each write, each board whose data/ or item file's folder holds file is told: one served in this process through
// its changed(file), any other by a POST of {file} to /_claude/changed on its port in the hub's manifest, not waited on.
// A board server in this process is told of a write to its data/ before the write returns, so a read the writer makes
// next builds the board with it. A board whose server isn't up reads the write as it starts, or its minute pass signals
// it (signalMissedWrites).
const wrote = (file) => plainRead(() => tellBoards(path.resolve(file)));
function tellBoards(file) {
  const ports = new Map(Object.values(readManifest().sites || {}).filter(isBoardSite).map((s) => [path.resolve(s.dir), s.port]));
  for (const site of new Set([...servers.keys(), ...ports.keys()])) {
    const tell = () => {
      // What the server starts on hearing of it is inside none of the edits this save is.
      if (servers.has(site)) return editing.run(undefined, () => servers.get(site)(file));
      if (!ports.get(site)) return;
      return fetch(`http://127.0.0.1:${ports.get(site)}/_claude/changed`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file }), signal: AbortSignal.timeout(10000),
      }).then((r) => r.body?.cancel(), () => {});
    };
    if (inside(path.join(site, 'data'), file)) tell();
    else itemSources(site).then((sources) => { if (sources.some((s) => inside(path.resolve(s.dir), file))) tell(); }, () => {});
  }
}

// Tells the board at site, as a write to its data/ does, that something it draws changed outside its folders.
export const tellBoard = (site) => wrote(path.join(site, 'data'));

// text replaces file by a rename of a tmp file named for this write alone, so two writes of one file at once each
// rename their own. told false: a file no board shows (a cache of what the board just read, a server pass's own marker),
// so telling would only build the board again for nothing. mode: the file's mode, else one that is there keeps its own.
// A link stays a link to the file it names. ready runs just before the rename, and its throw saves nothing.
/**
 * @param {string} file
 * @param {string} text
 * @param {{told?: boolean, mode?: number, ready?: () => void}} [options]
 */
export async function replace(file, text, { told = true, mode, ready } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const target = await fs.realpath(file).catch((e) => { if (e.code === 'ENOENT') return file; throw e; });
  const kept = mode === undefined ? await fs.stat(target).then((s) => s.mode & 0o7777, (e) => { if (e.code === 'ENOENT') return undefined; throw e; }) : undefined;
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, text, { mode: mode ?? kept });
    // writeFile's mode is cut by the umask, which the file's own mode is not.
    if (kept !== undefined) await fs.chmod(tmp, kept);
    ready?.();
    await fs.rename(tmp, target);
  } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
  if (told) wrote(file);
}
// Deletes file under its lock, so an edit in progress ends first and never puts it back.
export const remove = (file, { told = true } = {}) => locked(file, async (checkHeld) => {
  checkHeld();
  await fs.rm(file, { force: true });
  if (told) wrote(file);
});
const jsonText = (value) => JSON.stringify(value, null, 2) + '\n';

// ---- Saving a shared file ----
// [Every change to a shared file is an edit](../docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)
// Several processes write a board's JSON files, so a change to one is an edit (editJSON; edit-item.mjs's editItem,
// editRecord and editOwner over it), and a file written whole says so (replaceJSON). An edit is short: a wait on git,
// GitHub, a test or a launch comes before it, and the edit then checks the facts it relied on, throwing to save nothing.
// It may edit another file, never its own. An edit changes the object it is given: what it returns is the edit's answer to
// its caller, never the new value, so an edit that returns a changed copy saves nothing new.

// The edits the running code is inside, innermost first: {file, open, outer}, open until the edit's function returns.
const editing = new AsyncLocalStorage();
// fn under file's lock, kept fresh while it runs; fn is given checkHeld (locks.mjs), which each save here calls just
// before it writes, so one whose lock was taken from it saves nothing. Inside an edit of the same file fn would wait on
// itself, so that throws.
async function locked(file, fn) {
  file = path.resolve(file);
  for (let e = editing.getStore(); e; e = e.outer) {
    if (e.open && e.file === file) throw new Error(`${path.basename(file)} is saved inside its own edit, which holds its lock: change the value the edit was given instead`);
  }
  return withFileLock(file, fn, { heartbeat: true });
}
// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
// file's text, or null when there is no such file. Any other failed read throws, so the save it is for changes nothing.
const textOf = (file) => fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
// file's value as it stands, or {} when there is no such file or it doesn't parse, its bytes kept (keep-bad.mjs). strict: one
// that doesn't parse throws instead.
async function standing(file, strict) {
  const text = await textOf(file);
  if (text === null) return {};
  try { return JSON.parse(text); } catch (e) {
    if (strict) throw new Error(`${path.basename(file)} doesn't parse, so it is left as it is: ${e.message}`);
    keepBadBytes(file, text);
    return {};
  }
}

// One locked read, edit and write of a JSON object file ({} when there is none): edit changes the object it is given, the
// lock held from the read to the rename, so no other save of the file comes between. An edit that changes nothing saves
// nothing and tells no board. strict: a file that doesn't parse is refused, not started over, for a change that makes no
// sense without what the file held, such as a migration's. Each setting an edit moves in a board's settings files gets its
// audit line (shared/setting-audit.mjs); audited: false is for a move another line already records. → edit's answer
export function editJSON(file, edit, { told = true, strict = false, audited = true } = {}) {
  return locked(file, async (ready) => {
    const value = await standing(file, strict);
    const was = JSON.stringify(value);
    const own = { file: path.resolve(file), open: true, outer: editing.getStore() };
    let out;
    try { out = await editing.run(own, () => edit(value)); } finally { own.open = false; }
    if (JSON.stringify(value) !== was) {
      await replace(file, jsonText(value), { told, ready });
      if (audited) recordBoardFile(path.resolve(file), JSON.parse(was), value);
    }
    return out;
  });
}
// value replaces file whole, whatever others wrote to it: for a new file, one only one process writes, or a value that is
// complete in itself. An edit in progress ends first. A file that is there but can't be read stays as it is, since the
// value may come from that failed read.
export const replaceJSON = (file, value, { told = true } = {}) => locked(file, async (ready) => {
  await textOf(file);
  await replace(file, jsonText(value), { told, ready });
});

// One locked read, edit and write of a text file several processes change, such as a script: edit is given its text, null
// with no such file, and answers the text it is to have, or null to delete it. mode: the file's mode.
/** @param {string} file @param {(was: string | null) => string | null} edit @param {{ mode?: number }} [options] */
export const editText = (file, edit, { mode } = {}) => locked(file, async (ready) => {
  const text = edit(await textOf(file));
  if (text !== null) return replace(file, text, { told: false, mode, ready });
  ready();
  await fs.rm(file, { force: true });
});

export async function appendLine(file, value, { told = true } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(value) + '\n');
  if (told) wrote(file);
}

// docs/adr/2026-12-08-0300-a-boards-event-log-and-waits-records-are-day-files.md
// The board's event log, which its orchestrator's watcher reads: every process appends to it here, with one id scheme,
// e, the time in base 36, then five random base-36 characters. The log is one file per local day beside
// data/events.jsonl (data/events-2026-12-07.jsonl, shared/retention.mjs), kept RETENTION.events days; the waits records
// (WAITS_KINDS) go to their own day files beside data/waits-history.jsonl, kept RETENTION['waits-history'] days. A line
// is in the file of the day it was appended at, so an id made from that time (eventId) names its day; an ask filed
// from the page keeps its send id, so a lookup by id reads every day kept.
export const eventsLog = (site) => path.join(site, 'data', 'events.jsonl');
export const waitsLog = (site) => path.join(site, 'data', 'waits-history.jsonl');
export const WAITS_KINDS = ['orchestrator-waits', 'waits-history'];
export const eventId = (at = new Date()) => 'e' + at.getTime().toString(36) + Array.from(crypto.randomBytes(5), (b) => (b % 36).toString(36)).join('');
// The lines of a log kept by day, each file through readLog: the single file base, the log as it was before it kept
// days, then base's day files, oldest first.
const readDays = async (base) => (await Promise.all([base, ...dayFiles(base, await namesIn(path.dirname(base))).map((f) => f.file)].map(readLog))).flat();
// The board's events, every day kept, oldest first, but for those of a send the owner took back (sends.mjs), whose
// send-withdrawn event names them.
export async function readEvents(site) {
  const all = await readDays(eventsLog(site));
  const gone = new Set(all.flatMap((e) => (e.kind === 'send-withdrawn' ? e.data.events : [])));
  return gone.size ? all.filter((e) => !gone.has(e.id)) : all;
}
// [[kind, data, id?]] → their ids, every line in one append at `at` to its log's day file. An event tells the board as
// each write does; a waits record tells none, since no build reads their log
// ([A change to the waits tells the pages and builds nothing](../docs/adr/2026-12-24-2225-a-change-to-the-waits-tells-the-pages-and-builds-nothing.md)).
export async function appendEvents(site, list, at = new Date()) {
  const ts = at.toISOString();
  const lines = list.map(([kind, data, id = eventId(at)]) => ({ id, ts, ...(WAITS_KINDS.includes(kind) ? {} : madeBefore(ts)), kind, data: withSlackThreads(kind, data) }));
  await fs.mkdir(path.join(site, 'data'), { recursive: true });
  for (const base of [eventsLog(site), waitsLog(site)]) {
    const mine = lines.filter((e) => WAITS_KINDS.includes(e.kind) === (base === waitsLog(site)));
    if (!mine.length) continue;
    const file = dayFile(base, at);
    await fs.appendFile(file, mine.map((e) => JSON.stringify(e) + '\n').join(''));
    if (base === eventsLog(site)) wrote(file);
  }
  return lines.map((e) => e.id);
}
export const appendEvent = async (site, kind, data, at) => (await appendEvents(site, [[kind, data]], at))[0];
