// docs/adr/2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md
// How many days each log kickflip writes keeps, and the day files its line logs are kept in. A line log (the audit
// logs, auto-restarts, limbo-waits) is one file per local day beside its name, audit.jsonl's lines in
// audit-2026-12-07.jsonl: a write appends to today's file, a read reads the files of the days it asks for, and the hub's
// daily sweep (hub/leftovers.mjs) deletes each file past its log's days. Nothing is rewritten.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const RETENTION = {
  // hub/host-load-log.mjs, ~3 KB a tick: its own days, which its writer sweeps.
  'host-load': 7,
  // Agent logs (board/headless.mjs AGENT_LOG) and land logs and taps (board/worktree.mjs LAND_LOG), about 2 GB a week
  // (docs/adr/2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md).
  'run-logs': 7,
  // Each kickflip update's log (hub/hub.mjs runUpdate), one file per pull.
  'kickflip-update': 7,
  // A script run's log and pid (board/scripts.mjs scriptLogName, scriptPidName).
  'script-logs': 30,
  // The hub's and each board's audit (shared/audit.mjs).
  audit: 30,
  // ~/.claude/kickflip/auto-restarts.jsonl (hub/auto-restarts.mjs).
  'auto-restarts': 30,
  // A board's data/limbo-waits.jsonl (board/server.mjs).
  'limbo-waits': 30,
  // ~/.claude/kickflip/hub.log, which launchd or systemd opens to append, so the sweep trims it in place.
  'hub.log': 30,
};

const DAY = 86400_000;
export const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// The first local day a log keeping days keeps at now.
const firstKept = (days, now) => localDay(new Date(now.getTime() - days * DAY));

// base's file for now's local day: <dir>/audit.jsonl → <dir>/audit-2026-12-07.jsonl.
export const dayFile = (base, now = new Date()) => base.replace(/\.jsonl$/, `-${localDay(now)}.jsonl`);

// base's day files in its folder, [{day, file}], oldest first.
function dayFiles(base, names) {
  const pattern = new RegExp(`^${path.basename(base, '.jsonl')}-(\\d{4}-\\d{2}-\\d{2})\\.jsonl$`);
  return names.flatMap((name) => { const day = name.match(pattern)?.[1]; return day ? [{ day, file: path.join(path.dirname(base), name) }] : []; })
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}

// Appends value as one JSON line to base's file for now's day.
export function appendDayLine(base, value, { now = new Date() } = {}) {
  fs.mkdirSync(path.dirname(base), { recursive: true });
  fs.appendFileSync(dayFile(base, now), JSON.stringify(value) + '\n');
}

// The lines of base's day files from the last days days at now, parsed, oldest first. A line a crash cut short is skipped.
export function readDayLines(base, { days, now = new Date() }) {
  let names;
  try { names = fs.readdirSync(path.dirname(base)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const from = firstKept(days, now);
  return dayFiles(base, names).filter((f) => f.day >= from)
    .flatMap((f) => fs.readFileSync(f.file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }));
}

// The daily sweep of base's day files: each past days at now is deleted. base itself, the single file the log was before
// it kept days, becomes the day file of its last write, which the reads then see and a later sweep deletes. → the names
// deleted.
export async function sweepDays(base, days, now = new Date()) {
  const last = await fsp.stat(base).then((s) => s.mtime, () => null);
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
    await fsp.rm(file, { force: true });
    deleted.push(path.basename(file));
  }
  return deleted;
}

// A line the hub logs with its time (hub/hub.mjs stampedLog): "2026-12-07T08:00:00.000Z …".
const TIMED = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) /;

// The daily trim of a free-text log such as hub.log, in place: the lines before the first timed line within days of now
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
