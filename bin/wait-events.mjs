#!/usr/bin/env node
// Waits for the next viewer event on a site, then exits so the owning Claude
// session wakes up. Run it as a background task; relaunch it after handling.
//   wait-events.mjs <route> <session-id>
// Watches the logs in the site's manifest `watch` list (relative to its dir), and on a board its waits records
// (data/waits-history.jsonl), each the file of that name or its day files (../shared/retention.mjs logParts), counting lines
// that match `filter` (a regex; every line when unset). Its cursor names, for each log, the day file and line it has
// read to (../shared/retention.mjs unseen), so it reads a day's file to its end before the next day's.
// It looks as one of those logs is written, and every 2 s for what no log's change tells, and exits at the first line
// that wakes, whoever wrote it, taking every line written by then
// (docs/adr/2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md).
// Prints and exits on:
//   event <file> <line>       each new matching line, followed by one plain line saying
//                             what came in, on which card and what to do (plainLine, from ./event-lines.mjs), without what
//                             the wait it opened says under it; the record of a wait prints as its plain line alone. On a board
//                             it stamps each event it woke for delivered, a message's record read with it (board/messages.mjs handOver), and answers a ping for the
//                             session (board/settings.mjs ackPing). The owner's own words (./event-lines.mjs ownerWords)
//                             print instead as one signal line each, those on the orchestrator's topic first
//                             (board/topic.mjs), then `read first: …`, never the words and with no stamp:
//   new reply on <task>: inbox read <key>   (or new ask, Start asked), prefixed `already read: ` for
//                             one board.mjs inbox read already handed over; that read prints the words and stamps them
//                             (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md).
//                             It then prints:
//   waits <kind> <ref> <key>[ bumped] since <iso>[, picked up <iso>]: <next>
//                             each wait on the orchestrator, a line for each of a card's waits, bumped cards first, then the owner's replies and answers, New, Todo, In Progress and In Review, oldest first in each, from data/orchestrator-waits.json,
//                             (when new or changed since the last wake, the steps it shares with other waits once and left
//                             out after; the rest on one `waits still waiting: <kind> <ref>, … · <kind> …` line
//                             naming each and the board.mjs waits command that prints them in full again),
//                             which the board server keeps (board/server.mjs checkWaits); a session's first watcher on a
//                             board wakes at once to print them while one needs the orchestrator: handle each one on every wake
//                             (docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md), then
//   the standing words        whole on the session's first wake and the first after its context was compacted, else only
//                             what changed, with `no longer: <line>` for one that is gone, and one `standing: …` line naming
//                             the command that prints them all (./standing-words.mjs,
//                             docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md):
//     rule hub <text>         each hub rule (settings.json `rules`)
//     rule board <text>       each of the board's own (board.json `rules`): the owner's standing instructions
//                             (docs/adr/2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md)
//     setting <name> <value>  each board setting from board.json: auto-merge, auto-close, skip-draft and the rest on|off,
//                             github-login <login> and tickets <json> when set
//                             (docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md)
//     with <setting> on: …    what to do while auto-start or auto-close is on, there only while it is (WHILE_ON)
//     quiet <text>            the fixed instruction to keep the terminal quiet (QUIET), then
//   usage paused <iso> <window> <used>%  while Claude is paused, after rules/settings; hub work events wait for reset;
//                             `usage paused <iso|forever> manual hub` under Pause hub
//   paused: <text>            after it, the fixed line saying the board starts the paused work itself (HELD)
//   host busy <reason>        while the host is busy (../shared/machine-gate.mjs), which holds only heavy work
//   link <name> <detail>: <LINK_FIX>  each hub link that doesn't reach the board (../hub/boards.mjs linksOf), the list its
//                             Hub links sheet shows (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md), at
//                             once, while the sheet still reads it settling
//                             (docs/adr/2026-10-29-1639-hub-links-turn-red-only-after-a-grace-period.md)
//   handed-over <owner json>: …  another session took the route over: stop, don't relaunch
//   Record-only events never wake the session (docs/adr/2026-11-05-1000-record-only-events-do-not-wake-the-session.md):
//   each kind ./event-lines.mjs EVENT_KINDS says wakes nobody, the board server's own taps and usage-resumed among them; nor does the record of a
//   wait whose own event already woke it, or a waits-history record (./event-lines.mjs toldAlready), which never print.
//   The cursor moves past them at once, a ping is answered then, and their lines print, in order, ahead of the new events on the next wake.
//   site-removed: …           the route left the manifest: stop, don't relaunch
// On start it writes <site dir>/data/watcher.json {pid, since, last_wake?}, last_wake the last wake of the watcher before it, and adds woke_at when it wakes on events, before it stamps them delivered, and exited_at when it exits; a board reads it
// to say whether a watcher runs (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md).
// When wait-events.mjs or a module it imports changed since it started (../shared/code-stamp.mjs), it goes on as the new
// code in its own process (startAgain), printing nothing, its events left for the new code to tell of. Where it can't,
// it exits printing `watcher-updated: …`, and the session relaunches it, as for any exit.
// An idle pass reads neither its code nor its logs: each is read again only once a file of it moved
// (docs/adr/2026-12-26-0945-noticing-new-code-or-lines-reads-only-what-moved.md).
// It first stops the watcher that file records for the same route and session (../hub/boards.mjs stopPreviousWatcher),
// and exits printing nothing, its events left for the next watcher, once the session that launched it has died
// (../hub/live.mjs sessionGone), checked on each wake and again before it prints
// (docs/adr/2026-11-03-2010-a-watcher-exits-when-its-session-dies.md).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { routeRecord } from '../hub/routes.mjs';
import { boardAt, boardWatch, claimStart, linksOf, stopPreviousWatcher, withTasks } from '../hub/boards.mjs';
import { parentOf, sessionGoneWhy } from '../hub/live.mjs';
import { replace } from '../board/files.mjs';
import { ackPing, markDelivered, readDelivered } from '../board/store.mjs';
import { handOver } from '../board/messages.mjs';
import { handEvents, handStagingWaits } from '../board/unseen-acts.mjs';
import { readUsageGate, heldUsageEvent, pausedLine } from '../shared/usage-gate.mjs';
import { cursorAt, logMark, logParts, unseen } from '../shared/retention.mjs';
import { needsOrchestrator } from '../board/domain.mjs';
import { codeOf } from '../shared/code-stamp.mjs';
import { notingReads } from '../shared/sure-read.mjs';
import { byTopic, ownerWords, plainLine, recordOnly, saysItAll, signalLine, takenBackIn, toldAlready, waitsOf, wasRead } from './event-lines.mjs';
import { readTold, standingLines, standingWords, toldFile, waitLines } from './standing-words.mjs';

function siteOf(route) {
  try { return routeRecord(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'kickflip', 'manifest.json'), 'utf8')).sites, route) || null; } catch { return undefined; }
}
// The parts of each log the watcher reads (../shared/retention.mjs logParts): the manifest's watch list, and on a board
// its waits records too (../hub/boards.mjs boardWatch). A log whose cursor (base) names a day is read from that day's
// file on, since every day before it is read.
function matching(s, base = {}) {
  const re = s.filter ? new RegExp(s.filter) : null;
  const res = Object.create(null);
  for (const f of boardOf(s) ? boardWatch(s) : s.watch || ['data/events.jsonl']) res[f] = logParts(path.resolve(s.dir, f), re, { from: routeRecord(base, f)?.day });
  return res;
}
// What matching would read, told without reading it: it moves once a log of its does, or the filter or watch list.
const logsMark = (s, base) => JSON.stringify([s.filter, ...(boardOf(s) ? boardWatch(s) : s.watch || ['data/events.jsonl'])
  .map((f) => logMark(path.resolve(s.dir, f), { from: routeRecord(base, f)?.day }))]);
// → (s, base) => {now, told}: matching's parts and the reader of what each wait record's events already told
// (./event-lines.mjs toldAlready), both kept until a log moves, so an idle pass reads no log
// (docs/adr/2026-12-26-0945-noticing-new-code-or-lines-reads-only-what-moved.md). A read that failed isn't kept.
function logReader() {
  let mark, kept;
  return (s, base) => {
    // Taken before the read, so a line written during it shows on the next pass.
    const next = logsMark(s, base);
    if (next !== mark) {
      const unread = [];
      const now = notingReads(unread, () => matching(s, base));
      const gone = takenBackIn(Object.values(now).flatMap((parts) => parts.flatMap((p) => p.lines)));
      kept = { now, gone: (line) => gone.size > 0 && gone.has(parsed(line)?.id), told: toldAlready(() => Object.values(matching(s)).flatMap((parts) => parts.flatMap((p) => p.lines))) };
      mark = unread.length ? undefined : next;
    }
    return kept;
  };
}
// Each log's cursor past every line it holds now.
const cursorsAt = (seen) => Object.fromEntries(Object.entries(seen).map(([f, parts]) => [f, cursorAt(parts)]));

const UPDATED = "watcher-updated: kickflip's code changed and the watcher couldn't start again on it; relaunch the watcher";
const REMOVED = "site-removed: the route left the hub, so stop and don't relaunch the watcher";
// What the session does about a pause, and about a hub link that doesn't reach the board.
const HELD = 'paused: the board starts the work a pause stopped once it lifts, so start no build, lander or helper by hand';
const LINK_FIX = 'fix it now if it is yours (a missing reviewer link, a stopped watcher), else tell the owner';

const parsed = (line) => { try { return JSON.parse(line); } catch { return null; } };
// A board is a site with a board.json; other sites get no rules.
function boardOf(s) {
  try { return JSON.parse(fs.readFileSync(path.resolve(s.dir, 'board.json'), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : {}; }
}
// Printing the ping is the proof the session hears the board (docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md).
async function ackPings(dir, lines, log) {
  for (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if ((e.kind === 'ping' || e.kind === 'hello') && typeof e.id === 'string') await ackPing(dir, e.id).catch((err) => log(`ping ${e.id} not answered (${err.message})`));
  }
}

// Prints what the wake tells beside its events, and keeps it as told: the waits on the orchestrator, then the standing
// words, each no more often than ./standing-words.mjs says.
async function tell(route, dir, session, waits, log) {
  // Taken before anything prints, so a compaction from here on has it all told again.
  const at = Date.now();
  const before = readTold(dir, session);
  const { lines, told } = waitLines(route, waits, before);
  for (const line of lines) log(line);
  // A staging wait printed hands the orchestrator the owner's Start.
  try { await handStagingWaits(dir, waits); } catch (e) { log(`the Starts these waits name stay unread (${e.message})`); }
  let { standing } = before;
  try {
    const words = await standingWords(dir);
    for (const line of standingLines(route, words, standing)) log(line);
    standing = words;
  } catch (e) { log(`standing words not checked (${e.message})`); }
  // Unsaved, the next wake says again what this one did.
  try { writeAtomic(toldFile(dir, session), JSON.stringify({ at, ...told, standing })); } catch (e) { log(`what this wake told is not saved (${e.message})`); }
}

// The hub links that don't reach the board, as `link <name> <detail>` lines. This watcher still runs, so the events
// link reads as reaching the board.
function linkLines(dir) {
  const self = boardAt(dir);
  return self ? linksOf(withTasks(self), { listen: 'listening' }).filter((l) => !l.ok).map((l) => `link ${l.link} ${l.detail}`) : [];
}

// Writes through a temp file and a rename, so a reader of the cursor or watcher.json sees the old file or the new one, never half.
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// check() → why the session is gone, or null. The reason comes back only on the second gone reading in a row; a reading
// that says not gone resets it, so one bad read can't end a watcher whose session is alive. watch keeps the reason in
// watcher.json as gone_by, not on stdout, which would wake the session with text to act on.
export function confirmed(check) {
  let before = false;
  return async () => {
    const why = await check();
    const again = before && why;
    before = Boolean(why);
    return again || null;
  };
}

// Calls heard(name) as each of files, or a day file of it (../shared/retention.mjs dayFile), is written, and heard()
// as it starts, for what they already hold; a folder that can't be watched is never heard. → a function that stops it
export function logChanges(files, heard) {
  const watchers = [...new Set(files.map((f) => path.dirname(f)))].flatMap((dir) => {
    const logs = files.filter((f) => path.dirname(f) === dir).map((f) => path.basename(f));
    const isLog = (name) => logs.some((base) => name === base || (name.startsWith(`${path.basename(base, '.jsonl')}-`) && name.endsWith('.jsonl')));
    try {
      const watcher = fs.watch(dir, (_, name) => { if (name === null || isLog(name)) heard(name); });
      watcher.on('error', () => watcher.close());
      return [watcher];
    } catch { return []; }
  });
  heard();
  return () => { for (const watcher of watchers) watcher.close(); };
}

// [A watcher starts again by itself when its own code changes](../docs/adr/2027-01-01-2215-a-watcher-starts-again-by-itself-when-its-own-code-changes.md)
// What the code that starts again is told, as JSON in its environment: {hash, parents}, the hash it is started for and
// the session's processes as the watcher first saw them.
const AGAIN = 'KICKFLIP_WATCHER_AGAIN';
// Goes on as the code on disk, in this process: the same pid, parent, command and output, so the session's background
// task never ends. The code is loaded once in a process of its own first, where the usage error (exit 2) says it loads.
// → only when it couldn't: the code doesn't load, or this node has no execve (22.15 has)
/** @param {{hash: string, parents: any[]}} told */
async function startAgain(told) {
  const [entry, ...args] = process.argv.slice(1);
  const code = await new Promise((resolve) => { execFile(process.execPath, [...process.execArgv, entry], { timeout: 30_000 }, (e) => resolve(e?.code)); });
  if (code !== 2 || !process.execve) return;
  try {
    process.execve(process.execPath, [process.execPath, ...process.execArgv, entry, ...args], { ...process.env, [AGAIN]: JSON.stringify(told) });
  } catch {}
}

// Watches one site for the session until an event wakes it, printing through log, and returns the exit code.
// hear(files, heard) calls heard as a watched log is written and returns a function that stops it (the command passes
// logChanges; none leaves the 2 s look alone), sleep(ms) paces that look, sessionGone() says whether the session that
// launched the watcher has died, and pid is the watcher's own pid in watcher.json; links(dir) gives the link lines.
// again(hash) starts the watcher again on the code of that hash, returning only when it can't, and startedOn is the hash
// it was started again for, which keeps the watcher.json it already has. A test drives each of them.
/** @param {{ route: string, session: string, entry?: string, startedOn?: string, again?: (hash: string) => Promise<void>, hear?: (files: string[], heard: () => void) => (() => void), sleep?: (ms: number) => Promise<any>, sessionGone: () => any, log?: (line: string) => void, pid?: number, links?: (dir: string) => string[] }} options */
export async function watch({ route, session, entry = fileURLToPath(import.meta.url), startedOn, again = async () => {}, hear = () => () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sessionGone, log = console.log, pid = process.pid, links = linkLines }) {
  const s0 = siteOf(route);
  if (!s0) { log(REMOVED); return 0; }
  // The cursor carries the counts across relaunches, so a line written while no watcher
  // ran is still reported. Without it, the first run starts from the current counts.
  const cursorFile = path.resolve(s0.dir, 'data', `.watch-cursor-${session}.json`);
  const watcherFile = path.resolve(s0.dir, 'data', 'watcher.json');
  const runs = startedOn ?? codeOf(entry).hash;
  // The changed code the last look found, which the next must find unchanged: a land writes its files one by one.
  let settling;
  await stopPreviousWatcher(s0.dir, route, session);
  const readLogs = logReader();
  // A newer watcher may already own the file, so only this watcher's record gets its exit time.
  let goneBy;
  // news: a watched log changed since the last look began; look ends the wait for it.
  let news = false;
  let look;
  let stopHearing;
  const markExited = () => {
    try {
      const w = JSON.parse(fs.readFileSync(watcherFile, 'utf8'));
      if (w.pid === pid) writeAtomic(watcherFile, JSON.stringify({ ...w, exited_at: new Date().toISOString(), ...(goneBy && { gone_by: goneBy }) }));
    } catch {}
  };
  // A stop by signal (a newer watcher, Ctrl-C) leaves its exit time too, then ends by the same signal.
  const onSignal = (signal) => { markExited(); process.kill(process.pid, signal); };
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, onSignal);
  try {
    fs.mkdirSync(path.dirname(cursorFile), { recursive: true });
    // Told to the board server, as a store write is: the start ends the session's turn, so another board's question
    // picked up in it reads waiting on the page now (board/domain.mjs turnOf). last_wake is the wake that began the turn
    // it was launched in, which the Stop hook's check of that turn counts from (board/left-idle.mjs).
    // One started again is the same watcher to the board: its start ended no turn.
    if (!startedOn) {
      let before = {};
      try { before = JSON.parse(fs.readFileSync(watcherFile, 'utf8')); } catch {}
      const last_wake = before.woke_at ?? before.last_wake;
      await replace(watcherFile, JSON.stringify({ pid, since: new Date().toISOString(), ...(last_wake && { last_wake }) }));
    }
  } catch {}
  // A board's first delivery stamp is written now if it has none, so the owner's words sent from here read waiting
  // until inbox read hands them over, not handed when sent (board/domain.mjs handedAt).
  if (boardOf(s0)) await markDelivered(s0.dir, []).catch((e) => log(`delivery stamps not written (${e.message})`));
  try {
    // A session the hub started has no cursor yet: its first watcher takes the hub's start mark, so lines written while
    // the board had no session still wake it (docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md).
    claimStart(s0.dir, session);
    let base;
    try { base = JSON.parse(fs.readFileSync(cursorFile, 'utf8')); } catch {}
    // A log the cursor doesn't name yet, such as a board's waits records on the first watcher after they left the
    // event log, starts past what it holds, so its history never wakes the session.
    const start = cursorsAt(matching(s0));
    if (!base || Object.keys(start).some((f) => routeRecord(base, f) === undefined)) {
      base = { ...start, ...base };
      fs.mkdirSync(path.dirname(cursorFile), { recursive: true });
      writeAtomic(cursorFile, JSON.stringify(base));
    }
    // A session's first watcher on a board, before any wake printed the waits to it, wakes at once while a wait needs
    // the orchestrator: a wait is what started the session, and the lines that opened it may sit behind its cursor
    // (docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md).
    const unseenWaits = Boolean(boardOf(s0)) && !fs.existsSync(toldFile(s0.dir, session)) && waitsOf(s0.dir).some(needsOrchestrator);
    stopHearing = hear((boardOf(s0) ? boardWatch(s0) : s0.watch || ['data/events.jsonl']).map((f) => path.resolve(s0.dir, f)), () => { news = true; look?.(); });
    // Each pass that finds nothing to wake for counts in watcher.json, which a test waits on instead of a timer.
    let checks = 0;
    for (;;) {
      // A line written looks at once, one written during the last look included; the 2 s look is for what no log's
      // change tells (the owner, this code, the session, a lifted pause) and for a folder that can't be watched.
      // poll: watcher-pass
      if (!news) await Promise.race([sleep(2000), new Promise((resolve) => { look = resolve; })]);
      news = false;
      const s = siteOf(route);
      if (s === undefined) continue;
      if (s === null) { log(REMOVED); return 0; }
      if (s.owner?.session && s.owner.session !== session) { log(`handed-over ${JSON.stringify(s.owner)}: another session owns the route now, so stop and don't relaunch the watcher`); return 0; }
      if ((goneBy = await sessionGone())) return 0;
      // The code this watcher runs changed on disk (a land, an update): start again on it once it settles, its events
      // left for the new code.
      const code = codeOf(entry).hash;
      if (code !== runs) {
        if (code === settling) {
          await again(code);
          log(UPDATED);
          return 0;
        }
        settling = code;
        continue;
      }
      settling = undefined;
      // Each pass reads the cursor the file holds.
      try { base = JSON.parse(fs.readFileSync(cursorFile, 'utf8')); } catch {}
      const gate = readUsageGate();
      const eligible = (line) => gate.state !== 'paused' || !heldUsageEvent(line);
      // The board records the wait a message opens about half a second after the message. The message's own wake told of
      // it, so told reads the record past, waking nobody and never printing it.
      // An event of a send the owner took back before this watcher told of it is read past too.
      const { now, told, gone } = readLogs(s, base);
      const unread = Object.entries(now).map(([f, parts]) => ({ f, lines: unseen(parts, routeRecord(base, f)) }));
      const added = Object.fromEntries(unread.map(({ f, lines }) => [f, lines.filter((line) => !told(line) && !gone(line))]));
      const waiting = Object.fromEntries(Object.keys(now).map((f) => [f, [...(routeRecord(base.$quietHeld, f) || []), ...(routeRecord(base.$usageHeld, f) || []), ...added[f]].filter((line) => !gone(line))]));
      if (!unseenWaits && !Object.values(waiting).some((lines) => lines.some((line) => eligible(line) && !recordOnly(line)))) {
        // Nothing to wake for: record-only lines are kept for the next wake, so the cursor can move past them.
        const fresh = Object.fromEntries(Object.entries(added).map(([f, lines]) => [f, lines.filter(recordOnly)]));
        const rest = Object.fromEntries(Object.entries(added).map(([f, lines]) => [f, lines.filter((l) => !recordOnly(l))]));
        if (unread.some(({ f, lines }) => fresh[f].length || lines.length > added[f].length)) {
          if (boardOf(s)) await ackPings(s.dir, Object.values(fresh).flat(), log);
          const append = (kept, add) => Object.fromEntries(Object.keys(now).map((f) => [f, [...(routeRecord(kept, f) || []), ...add[f]]]));
          base = { ...cursorsAt(now), $quietHeld: append(base.$quietHeld, fresh), $usageHeld: append(base.$usageHeld, rest) };
          if (!Object.values(base.$usageHeld).some((l) => l.length)) delete base.$usageHeld;
          writeAtomic(cursorFile, JSON.stringify(base));
        }
        checks += 1;
        try {
          const { since, last_wake } = JSON.parse(fs.readFileSync(watcherFile, 'utf8'));
          writeAtomic(watcherFile, JSON.stringify({ pid, since, last_wake, checks }));
        } catch {}
        continue;
      }
      // A second reading before anything prints: a session that died just now leaves its events for the next watcher.
      if ((goneBy = await sessionGone())) return 0;
      const held = Object.create(null);
      const delivered = [];
      const taps = [];
      const heard = new Set(Object.values(base.$quietHeld || {}).flat());
      const pings = [];
      const board = boardOf(s);
      const read = board ? await readDelivered(s.dir) : {};
      const waits = board ? waitsOf(s.dir) : [];
      for (const [f, lines] of Object.entries(waiting)) {
        held[f] = lines.filter((line) => !eligible(line));
        const handed = lines.filter(eligible);
        // docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md: the owner's
        // words on a board are only signalled, together where the first of them is, the current task's first; inbox read
        // prints and stamps them.
        const words = board ? handed.map(parsed).filter((e) => ownerWords(e) && typeof e.id === 'string') : [];
        let signalled = false;
        for (const line of handed) {
          if (!heard.has(line)) pings.push(line);
          const e = parsed(line);
          if (words.some((w) => w.id === e?.id)) {
            if (signalled) continue;
            signalled = true;
            const { here, elsewhere } = await byTopic(s.dir, words);
            for (const w of [...here, ...elsewhere]) log(`${wasRead(read, w) ? 'already read: ' : ''}${await signalLine(s.dir, w)}`);
            if (words.some((w) => !wasRead(read, w))) log(`read first: run board.mjs --site ${route} inbox read now, with reading this output and before anything else`);
            continue;
          }
          if (!board || !saysItAll(line)) log(`event ${f} ${line}`);
          const plain = await plainLine(s.dir, line, waits);
          if (plain) log(plain);
          if (typeof e?.id !== 'string') continue;
          if (recordOnly(line)) taps.push(e);
          else delivered.push(e.id);
        }
      }
      // The wake starts the session's turn: woke_at, written before the delivery stamps below, bounds it
      // (board/domain.mjs turnOf).
      try { writeAtomic(watcherFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(watcherFile, 'utf8')), woke_at: new Date().toISOString() })); } catch {}
      // Each event printed in full is stamped delivered, so its waits read picked up from now; a
      // record-only line asks nothing of the session, so it isn't
      // (docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md), but
      // the tap it tells of is seen.
      if (board) await handOver(s.dir, delivered).then(() => handEvents(s.dir, taps)).catch((e) => log(`delivery stamps not written (${e.message})`));
      if (board) await ackPings(s.dir, pings, log);
      if (board) await tell(route, s.dir, session, waits, log);
      if (gate.state === 'paused') { log(pausedLine(gate)); log(HELD); }
      if (gate.machine.state === 'busy') log(`host busy ${gate.machine.reason}`);
      // A failure here must not keep the cursor below from moving, or the same events would wake the session again.
      if (board) {
        try { for (const line of links(s.dir)) log(`${line}: ${LINK_FIX}`); } catch (e) { log(`link registry could not check the links (${e.message})`); }
      }
      const next = cursorsAt(now);
      if (Object.values(held).some((lines) => lines.length)) next.$usageHeld = held;
      writeAtomic(cursorFile, JSON.stringify(next));
      return 0;
    }
  } finally {
    stopHearing?.();
    for (const signal of ['SIGTERM', 'SIGINT']) process.removeListener(signal, onSignal);
    markExited();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [route, session] = process.argv.slice(2);
  if (!route || !session) { console.error('usage: wait-events.mjs <route> <session-id>'); process.exit(2); }
  const told = process.env[AGAIN] ? JSON.parse(process.env[AGAIN]) : null;
  delete process.env[AGAIN];
  const parents = told?.parents ?? [process.ppid, await parentOf(process.ppid)];
  const sessionGone = confirmed(async () => {
    parents[1] ??= await parentOf(parents[0]);
    return sessionGoneWhy(session, parents);
  });
  process.exit(await watch({ route, session, startedOn: told?.hash, again: (hash) => startAgain({ hash, parents }), hear: logChanges, sessionGone }));
}
