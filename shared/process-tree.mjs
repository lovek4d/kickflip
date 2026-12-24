// [One way to stop everything a run started](../docs/adr/2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)
// Everything a run started, and stopping all of it: a Build (hub/try.mjs), a test run (board/test-runs.mjs), a `turn`
// command (board/turn.mjs) and each stop of an agent or a land (board/stop.mjs, board/headless.mjs stopAgents). Each is
// spawned `detached`, so its first process, its leader, leads a session and a process group numbered by its pid. What it
// starts inherits the session, even in a group of its own as Xcode's compiler is, and even once its parent has ended.
// Never for a board's server: the agents it starts are under it, and outlive its restart.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { BoardError } from '../board/checks.mjs';

/** @typedef {{pid: number, ppid: number, pgid: number, session: number | undefined, args: string}} Row */
/** @typedef {(argv: string[]) => string | null | Promise<string | null>} Ps ps's answer for argv, or null when it gave none */

/** @returns {Promise<string | null>} */
const answerOf = (command, args) => new Promise((resolve) => {
  execFile(command, args, { encoding: 'utf8', timeout: 3000, maxBuffer: 64 * 1024 * 1024 }, (e, stdout) => resolve(e ? null : stdout));
});
const livePs = (argv) => answerOf('ps', argv);

// getsid of each pid, by syscall number: macOS's ps prints no session, and node has no call for it.
const GETSID = 'print "$_ ", syscall(310, $_ + 0), "\\n" for @ARGV';
// pids → Map pid → its session, without those that have ended, or null when they can't be read
/** @param {number[]} pids @returns {Promise<Map<number, number> | null>} */
async function sessionsOf(pids) {
  if (process.platform === 'darwin') {
    const text = await answerOf('/usr/bin/perl', ['-e', GETSID, ...pids.map(String)]);
    return text === null ? null : new Map(text.trim().split('\n').map((l) => /** @type {[number, number]} */ (l.split(' ').map(Number))));
  }
  const read = await Promise.all(pids.map(async (pid) => {
    // "pid (command) state ppid pgrp session …", where the command can hold spaces and brackets.
    const stat = await fs.promises.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => null);
    return stat && /** @type {[number, number]} */ ([pid, Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[3])]);
  }));
  return new Map(read.filter((r) => r !== null));
}

/** @param {Ps} ps @returns {Promise<Row[] | null>} */
async function tableOf(ps) {
  const text = await ps(['-A', '-o', 'pid=,ppid=,pgid=,args=']);
  if (text === null) return null;
  const rows = text.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m) => m !== null)
    .map(([, pid, ppid, pgid, args]) => ({ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), args }));
  const sessions = await sessionsOf(rows.map((r) => r.pid));
  return sessions && rows.map((r) => ({ ...r, session: sessions.get(r.pid) }));
}

// Every process in a leader's session or group, or under one of those, or under one of known, by parent, but for this
// process's own group. Refuses when the process table can't be read: a loaded Mac can outlast ps's timeout once, so it
// is read twice first.
/** @param {number[]} leaders @param {{ps?: Ps, known?: number[]}} [options] @returns {Promise<Row[]>} */
export async function startedBy(leaders, { ps = livePs, known = [] } = {}) {
  const rows = await tableOf(ps) ?? await tableOf(ps);
  if (!rows) throw new BoardError('ps gave no answer, so nothing was stopped; run it again');
  const found = new Set(rows.filter((r) => leaders.includes(r.pgid) || leaders.includes(r.session ?? 0) || known.includes(r.pid)).map((r) => r.pid));
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows) if (!found.has(r.pid) && found.has(r.ppid)) { found.add(r.pid); grew = true; }
  }
  // Nor group 1, init's: a signal to it would reach every process.
  const own = rows.find((r) => r.pid === process.pid)?.pgid;
  return rows.filter((r) => found.has(r.pid) && r.pgid > 1 && r.pgid !== own);
}

// Whether pid runs, or with -pgid whether any process of that group does.
export const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const signalGroup = (pgid, signal) => { try { process.kill(-pgid, signal); } catch { /* the group is gone */ } };
// How long the kernel has to remove what SIGKILL ended.
const KILLED_WITHIN = 1000;

// Stops everything the runs of leaders started (startedBy): SIGTERM to each group of theirs, then SIGKILL to what still
// runs after grace ms, a grace of 0 killing at once. The table is read again once those are gone, for what was started
// meanwhile. It resolves once all of it is gone.
// unread is for a caller that can't refuse: called with words for its log when the process table can't be read, after
// which each leader's own group is stopped, the one part known without it. With no unread that is a refusal, and nothing
// is stopped. → the processes it stopped, each {pid, args}
/** @param {number[]} leaders @param {{grace?: number, ps?: Ps, unread?: (why: string) => void}} [options] */
export async function stopAll(leaders, { grace = 5000, ps, unread } = {}) {
  /** @type {Map<number, {pid: number, pgid: number, args: string}>} */
  const asked = new Map();
  const running = async () => {
    try { return (await startedBy(leaders, { ps, known: [...asked.keys()] })).filter((p) => pidAlive(p.pid)); }
    catch (e) {
      if (!asked.size) {
        if (!unread) throw e;
        unread("the process table couldn't be read, so only its own process group was stopped");
      }
      return [...asked.values(), ...leaders.map((pgid) => ({ pid: -pgid, pgid, args: '' }))].filter((p) => pidAlive(p.pid));
    }
  };
  let left = await running();
  const deadline = Date.now() + grace;
  while (left.length) {
    const force = Date.now() >= deadline;
    for (const pgid of new Set(left.map((p) => p.pgid))) signalGroup(pgid, force ? 'SIGKILL' : 'SIGTERM');
    for (const p of left) asked.set(p.pid, p);
    const until = force ? Date.now() + KILLED_WITHIN : deadline;
    while (left.some((p) => pidAlive(p.pid)) && Date.now() < until) await sleep(20);
    if (force && Date.now() >= deadline + 2 * KILLED_WITHIN) break;
    left = await running();
  }
  return [...asked.values()].filter((p) => p.pid > 0).map(({ pid, args }) => ({ pid, args }));
}
