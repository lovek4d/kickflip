// docs/adr/2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md
// How many days each log kickflip writes keeps, and the day files its line logs are kept in. A line log (the audit
// logs, auto-restarts, a board's event log and waits records) is one file per local day beside its name, audit.jsonl's lines in
// audit-2026-12-07.jsonl: a write appends to today's file, a read reads the files of the days it asks for, and the hub's
// daily sweep (hub/leftovers.mjs) deletes each file past its log's days, but for the audit's setting lines, which stay for
// good. No file a write can still reach is rewritten.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileMark } from './file-mark.mjs';
import { failedRead } from './sure-read.mjs';

export const RETENTION = {
  // hub/host-load-log.mjs, ~3 KB a tick: its own days, which its writer sweeps.
  'host-load': 7,
  // Each file in ~/.claude/kickflip/logs that board/log-expiry.mjs neither leaves nor gives 'script-logs': the agents',
  // Merge taps', lands' and kickflip updates' logs, about 2 GB a week
  // (docs/adr/2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md).
  'run-logs': 7,
  // A script run's log and pid (board/scripts.mjs scriptLogName, scriptPidName).
  'script-logs': 30,
  // The hub's and each board's audit (shared/audit.mjs), whose setting lines stay past it (shared/setting-audit.mjs).
  audit: 30,
  // ~/.claude/kickflip/auto-restarts.jsonl (hub/auto-restarts.mjs).
  'auto-restarts': 30,
  // A board's data/events.jsonl and data/waits-history.jsonl (board/files.mjs appendEvents).
  events: 30,
  'waits-history': 30,
  // ~/.claude/kickflip/hub.log, which launchd or systemd opens to append, so the sweep trims it in place.
  'hub.log': 30,
  // ~/.claude/kickflip/logs/<route>.log, each board server's output, which the hub holds open to append, so the sweep trims
  // it in place by the "--- <time> hub starting" line the hub writes at each start.
  'board-server': 30,
  // A board's data/try/<key>.log, one try serve's output: deleted past its days unless that serve is up.
  'try-serve': 30,
};

const DAY = 86400_000;
export const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// The first local day a log keeping days keeps at now.
const firstKept = (days, now) => localDay(new Date(now.getTime() - days * DAY));

// base's file for now's local day: <dir>/audit.jsonl → <dir>/audit-2026-12-07.jsonl.
export const dayFile = (base, now = new Date()) => base.replace(/\.jsonl$/, `-${localDay(now)}.jsonl`);

// base's day files among names, the files in its folder: [{day, file}], oldest first.
export function dayFiles(base, names) {
  const pattern = new RegExp(`^${path.basename(base, '.jsonl')}-(\\d{4}-\\d{2}-\\d{2})\\.jsonl$`);
  return names.flatMap((name) => { const day = name.match(pattern)?.[1]; return day ? [{ day, file: path.join(path.dirname(base), name) }] : []; })
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}

// Appends value as one JSON line to base's file for now's day. mode: what the file is to have, whoever made it, set before
// the line is written.
/** @param {string} base @param {any} value @param {{now?: Date, mode?: number}} [options] */
export function appendDayLine(base, value, { now = new Date(), mode } = {}) {
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const fd = fs.openSync(dayFile(base, now), 'a', mode);
  try {
    if (mode !== undefined) fs.fchmodSync(fd, mode);
    fs.appendFileSync(fd, JSON.stringify(value) + '\n');
  } finally { fs.closeSync(fd); }
}

// The lines of base's day files from the last days days at now, every day with null, parsed, oldest first. A line a crash
// cut short is skipped.
export function readDayLines(base, { days, now = new Date() }) {
  let names;
  try { names = fs.readdirSync(path.dirname(base)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const from = days === null ? '' : firstKept(days, now);
  return dayFiles(base, names).filter((f) => f.day >= from)
    .flatMap((f) => fs.readFileSync(f.file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }));
}

// base's day files in its folder now, as dayFiles.
export const dayFilesOf = (base) => {
  try { return dayFiles(base, fs.readdirSync(path.dirname(base))); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
};

// A line log as its parts, [{day, file, lines}] with the raw lines re matches (every line when null): the single file
// base, day null, when it is there, then base's day files oldest first, from day from on when given. A last line with no
// newline counts once it parses, and is left out while it is still being written (as in board/files.mjs readLog), so a
// cursor (cursorAt) never moves past half a line.
export function logParts(base, re = null, { from = '' } = {}) {
  const single = rawLines(base, re);
  return [...(single ? [{ day: null, file: base, lines: single }] : []), ...dayFilesOf(base).filter(({ day }) => day >= from).map(({ day, file }) => ({ day, file, lines: rawLines(file, re) || [] }))];
}
// One part's lines, or null for a file that can't be read or isn't there.
function rawLines(file, re) {
  let lines;
  try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch (e) { failedRead(file, e); return null; }
  // What follows the last newline: empty, or a line with none yet.
  const open = lines.pop();
  try { JSON.parse(open); lines.push(open); } catch {}
  return lines.filter((l) => l && (!re || re.test(l)));
}

// What logParts would read, told without reading it: the marks (./file-mark.mjs) of base and of its day files from
// day from on, which differ once one of them moved or a day file came or went.
export const logMark = (base, { from = '' } = {}) => [base, ...dayFilesOf(base).filter(({ day }) => day >= from).map((f) => f.file)]
  .map((file) => `${file} ${fileMark(file)}`).join('\n');

// A watcher's cursor on a log's parts (bin/wait-events.mjs) is {day, line}: every line of the days before day read,
// and line lines of day's file. A number is the cursor on a log of one file, the lines of it read, or, with no such
// file, of its day files in turn. The lines of parts past cursor c:
export function unseen(parts, c = 0) {
  if (typeof c === 'number') {
    const single = parts.find((p) => p.day === null);
    return (single ? single.lines : parts.flatMap((p) => p.lines)).slice(c);
  }
  return parts.flatMap((p) => (p.day === null || p.day < c.day ? [] : p.day === c.day ? p.lines.slice(c.line) : p.lines));
}
// The cursor past every line of parts: on the newest day file, else on the single file.
export function cursorAt(parts) {
  const last = parts.filter((p) => p.day !== null).at(-1);
  return last ? { day: last.day, line: last.lines.length } : (parts.find((p) => p.day === null)?.lines.length ?? 0);
}
// cursorAt(logParts(base, re)), read from the one file it counts, the newest day's, else the single file, and that only
// once its mark moved since the last call.
const ends = new Map();
export function endCursor(base, re = null) {
  const last = dayFilesOf(base).at(-1) ?? { day: null, file: base };
  const mark = `${last.file} ${fileMark(last.file)}`;
  const key = `${base}\n${re}`;
  let end = ends.get(key);
  if (end?.mark !== mark) {
    const lines = rawLines(last.file, re);
    end = { mark, line: lines?.length ?? 0 };
    if (lines) ends.set(key, end);
  }
  return last.day === null ? end.line : { day: last.day, line: end.line };
}
// Whether cursor a is past cursor b on one log. A cursor on day files is past any count, which the log of one file it
// was split from had.
export function cursorPast(a = 0, b = 0) {
  if (typeof a === 'number' || typeof b === 'number') return typeof a === typeof b ? a > b : typeof b === 'number';
  return a.day > b.day || (a.day === b.day && a.line > b.line);
}

// The daily sweep of base's day files: each past days at now is deleted. base itself, the single file the log was before
// it kept days, becomes the day file of its last write, which the reads then see and a later sweep deletes; adopt false
// leaves it whole (a board's event log and waits records). keep(entry) → whether a line of a day past days stays for good
// (the audit's setting lines): that day's file is then replaced by its kept lines, and deleted only with none. Every
// append goes to its own day's file, so nothing is written to one that old meanwhile. → the names deleted.
/** @param {string} base @param {number} days @param {Date} [now] @param {{adopt?: boolean, keep?: ((entry: any) => boolean) | null}} [options] */
export async function sweepDays(base, days, now = new Date(), { adopt = true, keep = null } = {}) {
  const last = adopt ? await fsp.stat(base).then((s) => s.mtime, () => null) : null;
  if (last) {
    const into = dayFile(base, last);
    const there = await fsp.readFile(into).catch(() => null);
    if (!there) await fsp.rename(base, into);
    else { await fsp.writeFile(into, Buffer.concat([await fsp.readFile(base), there])); await fsp.rm(base); }
  }
  const from = firstKept(days, now);
  const deleted = [];
  for (const { day, file } of dayFiles(base, await fsp.readdir(path.dirname(base)).catch(() => []))) {
    if (day >= from) continue;
    if (keep) {
      const lines = (await fsp.readFile(file, 'utf8')).split('\n').filter(Boolean);
      const kept = lines.filter((l) => { try { return keep(JSON.parse(l)); } catch { return false; } });
      if (kept.length) {
        if (kept.length === lines.length) continue;
        const tmp = `${file}.tmp`;
        await fsp.writeFile(tmp, kept.join('\n') + '\n', { mode: 0o600 });
        await fsp.rename(tmp, file);
        continue;
      }
    }
    await fsp.rm(file, { force: true });
    deleted.push(path.basename(file));
  }
  return deleted;
}

// A line the hub logs with its time (hub/hub.mjs stampedLog): "2026-12-07T08:00:00.000Z …", or a board server's start
// header (hub/hub.mjs start): "--- 2026-12-07T08:00:00.000Z hub starting: …".
const TIMED = /^(?:--- )?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) /;

// The daily trim of a free-text log such as hub.log or a board server's log, in place: the lines before the first timed line within days of now
// go, an untimed line going with the timed line before it, and every line when none is that recent. A log with no timed
// line is left whole. The read and the write are one synchronous step, so no line the hub logs meanwhile is lost; the
// log holds days of lines (about 50 KB a day). → the number of lines dropped.
export function trimTimedLog(file, days, now = new Date()) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
  const cutoff = now.getTime() - days * DAY;
  const lines = text.split('\n');
  const timeOf = (line) => line.match(TIMED)?.[1];
  if (!lines.some(timeOf)) return 0;
  const recent = lines.findIndex((l) => timeOf(l) && Date.parse(timeOf(l)) >= cutoff);
  // The last element is what follows the last newline: empty, or a line still being written.
  const keepFrom = recent === -1 ? lines.length - 1 : recent;
  if (keepFrom <= 0) return 0;
  fs.writeFileSync(file, lines.slice(keepFrom).join('\n'));
  return keepFrom;
}
