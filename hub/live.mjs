// Which Claude Code sessions are running. Claude Code writes ~/.claude/sessions/<pid>.json {pid, sessionId, cwd,
// procStart, kind ("interactive" | "bg"), name, …} for each running session, and can leave one behind when it dies.
// A record counts as live while its pid runs and, since pids get reused, that process started when procStart says.
// procStart is `ps -o lstart=` text in UTC.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

const sessionsDir = () => path.join(os.homedir(), '.claude', 'sessions');
const START_SLACK = 2000;

const utc = (lstart) => Date.parse(`${String(lstart).trim().replace(/\s+/g, ' ')} UTC`);

// [record] and a Map pid → the process's start (ms) → the records whose process still runs.
export function liveOf(records, starts) {
  return records.filter((r) => {
    if (!starts.has(r.pid)) return false;
    if (typeof r.procStart !== 'string') return true;
    const recorded = utc(r.procStart);
    return Number.isNaN(recorded) || Math.abs(recorded - starts.get(r.pid)) <= START_SLACK;
  });
}

// Whether pid runs, by signal 0, which needs no ps: EPERM is a process this user can't signal, still running.
const running = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

// The records in dir, and whether the read can't be trusted (torn). Claude Code rewrites a record in place, so a read
// between its truncate and its write sees an empty or half-written file: a record file for a pid that still runs that
// won't parse, or a folder that can't be listed, leaves which sessions run unknown. A folder that isn't there has none.
function readSessionRecords(dir = sessionsDir()) {
  let files = [];
  let torn = false;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) { torn = e.code !== 'ENOENT'; }
  const records = files.flatMap((f) => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      return Number.isInteger(r?.pid) && typeof r.sessionId === 'string' ? [r] : [];
    } catch {
      const pid = Number(path.basename(f, '.json'));
      if (Number.isInteger(pid) && pid > 0 && running(pid)) torn = true;
      return [];
    }
  });
  return { records, torn };
}

export const sessionRecords = (dir = sessionsDir()) => readSessionRecords(dir).records;

const PS_LIMIT = 3000;

/** @template T @typedef {T | Promise<T>} Soon */
/** @typedef {(pids: number[]) => Soon<Map<number, any> | null>} Starts processStarts, as a caller takes it */
/** @typedef {(options?: any) => Soon<Map<string, any> | null>} Live liveSessions, as a caller takes it */

// [The hub's 15 second check never waits on a command](../docs/adr/2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md)
// → a promise of ps's answer for argv, or of null when ps gave none: it passed limit ms (a loaded Mac takes seconds),
// when it is killed, or it didn't run. ps exits 1 when a pid it was asked about doesn't run, and that is still its
// answer. Each function here that asks ps takes its ps as an option, this one by default, so a test answers for it in
// process.
/** @param {string[]} argv @param {{run?: any, limit?: number}} [options] @returns {Promise<string | null>} */
export function ps(argv, { run = execFile, limit = PS_LIMIT } = {}) {
  return new Promise((resolve) => {
    const child = run('ps', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, TZ: 'UTC' } }, (e, stdout) => {
      clearTimeout(late);
      resolve(!e || (typeof e.code === 'number' && !e.signal) ? stdout || '' : null);
    });
    // Its own timer, since execFile's waits for the killed process's output to close.
    const late = setTimeout(() => { child.kill('SIGKILL'); resolve(null); }, limit);
  });
}

// The columns psOnce asks for, in ps's order: every one a question here or in machine-load.mjs names. lstart is five words.
const TABLE = ['pid', 'ppid', 'uid', 'tty', 'etime', 'pcpu', 'lstart', 'command'];
const TABLE_ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+((?:\S+\s+){4}\S+)\s*(.*)$/;
const columnsOf = (list) => list.split(',').map((column) => column.replace(/=$/, ''));

// One ps answer for a whole check: a ps, taking argv as ps() does, that asks for the table of every process at its first
// question and answers each from it. Sharing it makes no process's liveness older than asking again would: a pid the
// table has that no longer runs is left out, and one that runs and isn't in it is asked about afresh. A table ps gave no
// answer for is no answer to any question.
export function psOnce(ask = ps) {
  let table = null;
  const read = async () => {
    const text = await ask(['-axo', TABLE.map((column) => `${column}=`).join(',')]);
    return text === null ? null : new Map(text.split('\n').map((line) => line.match(TABLE_ROW)).filter(Boolean)
      .map(([, ...cells]) => [Number(cells[0]), Object.fromEntries(TABLE.map((column, i) => [column, cells[i]]))]));
  };
  return async (argv) => {
    const after = (flag) => argv[argv.indexOf(flag) + 1];
    const columns = columnsOf(argv.includes('-axo') ? after('-axo') : after('-o'));
    const rows = await (table ??= read());
    if (rows === null) return null;
    const lines = (found) => found.map((row) => columns.map((column) => row[column]).join(' ')).join('\n');
    if (argv.includes('-axo')) return lines([...rows.values()]);
    const pids = after('-p').split(',').map(Number).filter(running);
    return pids.every((pid) => rows.has(pid)) ? lines(pids.map((pid) => rows.get(pid))) : ask(argv);
  };
}

// pids → Map pid → start time (ms) for those still running, from one ps call over the pids that still run, or null
// when ps gave no answer or left out a pid that signal 0 shows running, which leaves every pid's liveness unknown.
/** @param {number[]} pids @param {{ps?: any}} [options] @returns {Promise<Map<number, number> | null>} */
export async function processStarts(pids, { ps: ask = ps } = {}) {
  const starts = new Map();
  const alive = pids.filter(running);
  if (!alive.length) return starts;
  const text = await ask(['-o', 'pid=,lstart=', '-p', alive.join(',')]);
  if (text === null) return null;
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (m) starts.set(Number(m[1]), utc(m[2]));
  }
  // One that ended while ps ran is gone, not left out.
  return alive.every((pid) => starts.has(pid) || !running(pid)) ? starts : null;
}

// Whether at, a time as Date reads it, came before this host started, so no process noted then still runs.
export const beforeBoot = (at) => Date.parse(at) < Date.now() - os.uptime() * 1000;

// [A claim names a program, not just a number](../docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md)
// Whether pid's process is still the one that had that id at at, such as a landing marker's or a launch claim's: a pid
// since reused started after. → null when ps gave no answer
/** @param {{pid?: number | null, at?: string}} noted @param {Starts} [starts] @returns {Promise<boolean | null>} */
export async function startedAs({ pid, at }, starts = processStarts) {
  if (beforeBoot(at)) return false;
  const found = await starts([pid]);
  return found && found.get(pid) <= Date.parse(at) + 2000;
}

/** @param {any} record @param {Starts} [starts] */
export async function verifiedProcess(record, starts = processStarts) {
  if (!Number.isInteger(record?.pid) || record.pid <= 0 || !record.sessionId || typeof record.procStart !== 'string') return false;
  const recorded = utc(record.procStart);
  if (!Number.isFinite(recorded)) return false;
  const actual = (await starts([record.pid]))?.get(record.pid);
  return Number.isFinite(actual) && Math.abs(recorded - actual) <= START_SLACK;
}

// → Map sessionId → its live record, or null when which sessions run is unknown: ps gave no answer, or a record that
// may be a running session's couldn't be read (readSessionRecords). session limits it to that session's records, so ps
// is asked about its pid alone.
export async function liveSessions({ dir = sessionsDir(), ps: ask = ps, starts = (pids) => processStarts(pids, { ps: ask }), session = null } = {}) {
  const read = readSessionRecords(dir);
  if (read.torn) return null;
  const records = read.records.filter((r) => !session || r.sessionId === session);
  const found = await starts([...new Set(records.map((r) => r.pid))]);
  return found && new Map(liveOf(records, found).map((r) => [r.sessionId, r]));
}

// pid's parent pid, null once pid no longer runs, or undefined when ps gave no answer.
/** @param {number} pid @param {{ps?: any}} [options] @returns {Promise<number | null | undefined>} */
export async function parentOf(pid, { ps: ask = ps } = {}) {
  const text = await ask(['-o', 'ppid=', '-p', String(pid)]);
  if (text === null) return undefined;
  return Number(text.trim()) || (running(pid) ? undefined : null);
}

// Why the Claude Code session that launched a process counts as gone, for bin/wait-events.mjs, or null while it
// doesn't: its parent (the shell the session ran it in) changed, that shell's parent (the session's process) changed,
// which happens when the session dies and the shell is reparented to launchd, or the session no longer runs at all.
// start is [parent, grandparent] as the process started, the grandparent undefined while ps hasn't answered for it. A
// check ps gives no answer for, or a record that couldn't be read, leaves the session's liveness unknown, which never
// counts as gone (docs/adr/2026-11-03-2010-a-watcher-exits-when-its-session-dies.md).
/**
 * @param {string} session @param {(number | null | undefined)[]} start
 * @param {{ppid?: number, parent?: (pid: number) => Soon<number | null | undefined>, live?: (options: {session: string}) => Soon<{has(session: string): boolean} | null>}} [options]
 */
export async function sessionGoneWhy(session, start, { ppid = process.ppid, parent = parentOf, live = liveSessions } = {}) {
  if (ppid !== start[0]) return `ppid changed from ${start[0]} to ${ppid}`;
  const grandparent = await parent(start[0]);
  if (grandparent === null) return `shell ${start[0]} no longer runs`;
  if (grandparent !== undefined && start[1] !== undefined && grandparent !== start[1]) return `shell's parent changed from ${start[1]} to ${grandparent}`;
  const running = await live({ session });
  return running !== null && !running.has(session) ? 'session not in liveSessions' : null;
}

/** @param {Parameters<typeof sessionGoneWhy>} args */
export const sessionGone = async (...args) => await sessionGoneWhy(...args) !== null;
