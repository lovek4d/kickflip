// The host's land queue and locks, which lands (land.mjs landInTurn), stops and bumps (stop.mjs) and the hub read and move.
// One land at a time on the host: ~/.claude/kickflip/land.lock
// {card, pid, at} names the card landing. A land that finds it held waits its turn across every process, in a file per
// ask in ~/.claude/kickflip/land.queue, named <asked ms>-<count>-<pid> and holding {card, site, key, first}, calling
// onWait(card) with the card it waits for. The queue goes in the hub's turns (queuedAsks): bumped first, the earliest
// bump (first) ahead, then the boards in turn, each board's first in first out by asked, when the land was asked for, so
// a land that lets go of the lock to test again keeps its place
// (docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md,
// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md). A bump never stops the land holding the
// lock. A waiter wakes when its own ask is moved, the queue's turn moves, or the one file it waits on goes: the lock,
// or the nearest ask ahead of it. A lock or ask whose process is gone is taken over, found by a slow recheck since a process that dies removes
// neither.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inTurns, turnAfter } from '../shared/turns.mjs';
import { samePath } from '../hub/boards.mjs';

export const kickflipDir = () => path.join(os.homedir(), '.claude', 'kickflip');
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const RECHECK_MS = 5000;
// Resolves once any of files is removed or replaced, or after RECHECK_MS; at once if one is already gone. On macOS a
// file's watch is a kqueue note the event loop registers on its next poll, so the files are checked again once a poll
// has run (two immediates on, since one can fall in the check phase right after the poll that ran this): a file removed
// before the note was live is caught there (docs/adr/2026-11-05-2159-a-land-waits-on-one-file-and-a-hub-event-is-written-once.md).
export async function untilGone(files) {
  const watched = [];
  let timer;
  try {
    for (const file of files) {
      try { watched.push({ file, ino: fs.statSync(file).ino, watcher: fs.watch(file) }); } catch { return; }
    }
    await new Promise((resolve) => {
      for (const { watcher } of watched) watcher.on('change', resolve).on('error', resolve);
      timer = setTimeout(resolve, RECHECK_MS);
      setImmediate(() => setImmediate(() => {
        for (const { file, ino } of watched) {
          let now = null;
          try { now = fs.statSync(file).ino; } catch {}
          if (now !== ino) resolve();
        }
      }));
    });
  } finally { clearTimeout(timer); for (const { watcher } of watched) watcher.close(); }
}
const queueDir = (name) => path.join(kickflipDir(), `${name}.queue`);
const ticketPid = (ticket) => Number(ticket.split('-')[2]);
const readTicket = (queue, ticket) => { try { return JSON.parse(fs.readFileSync(path.join(queue, ticket), 'utf8')); } catch { return {}; } };
// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// <name>.turn {last}: the board the queue's last turn went to.
const turnOf = (name) => path.join(kickflipDir(), `${name}.turn`);
const lastTurn = (name) => { try { return JSON.parse(fs.readFileSync(turnOf(name), 'utf8')).last ?? null; } catch { return null; } };
// The live asks of queue name (a dead process's ticket is removed as it is read), in the hub's turn order (shared/turns.mjs inTurns), each board's by name, which starts
// with asked, each {ticket, card, site, key, first}.
export function queuedAsks(name) {
  const queue = queueDir(name);
  let tickets = [];
  try { tickets = fs.readdirSync(queue).filter((t) => !t.endsWith('.tmp')).sort(); } catch {}
  for (const t of tickets) if (!alive(ticketPid(t))) fs.rmSync(path.join(queue, t), { force: true });
  return inTurns(tickets.filter((t) => alive(ticketPid(t))).map((ticket) => ({ ticket, ...readTicket(queue, ticket) })), lastTurn(name));
}
// The ask that takes queue name's next place moves its turn on (turnAfter), which wakes every ask waiting there to
// read its place again. The turn file is there before any ask waits on it.
function takeTurn(name, ask) {
  const last = lastTurn(name);
  const next = turnAfter([ask], last);
  if (next !== last) writeJSON(turnOf(name), { last: next });
}
const turnKept = (name) => { if (!fs.existsSync(turnOf(name))) writeJSON(turnOf(name), { last: null }); };
const writeJSON = (file, content) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(content));
  fs.renameSync(tmp, file);
};
const writeTicket = (queue, ticket, content) => writeJSON(path.join(queue, ticket), content);
let asks = 0;
// The lock named name (<name>.lock, queue in <name>.queue) held while fn runs; onWait(card) names who it waits for.
// site and key name the board card the ask is for, and first its standing bump, so a bump can move it.
async function holdingQueuedLock(name, card, fn, { onWait, onTurn, asked = Date.now(), site = null, key = null, first = null } = {}) {
  const file = path.join(kickflipDir(), `${name}.lock`);
  const queue = queueDir(name);
  fs.mkdirSync(queue, { recursive: true });
  const ticket = `${String(asked).padStart(15, '0')}-${String(asks++).padStart(6, '0')}-${process.pid}`;
  writeTicket(queue, ticket, { card, site, key, first });
  turnKept(name);
  let waitingFor = null;
  try {
    for (;;) {
      const all = queuedAsks(name);
      const mine = all.findIndex((a) => a.ticket === ticket);
      const ahead = all.slice(0, mine);
      let held = null;
      if (!ahead.length) {
        try { fs.writeFileSync(file, JSON.stringify({ card, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' }); takeTurn(name, all[mine]); break; }
        catch (e) {
          if (e.code !== 'EEXIST') throw e;
          try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
          if (!(Number.isInteger(held?.pid) && alive(held.pid))) { fs.rmSync(file, { force: true }); continue; }
        }
      }
      const who = held?.card ?? (ahead.length ? `the ${name} ahead` : null);
      if (who && who !== waitingFor) { waitingFor = who; await onWait?.(who); }
      await untilGone([ahead.length ? path.join(queue, ahead.at(-1).ticket) : file, path.join(queue, ticket), turnOf(name)]);
    }
  } finally {
    fs.rmSync(path.join(queue, ticket), { force: true });
    if (waitingFor) await onTurn?.();
  }
  try { return await fn(); } finally {
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.rmSync(file, { force: true }); } catch {}
  }
}
export const holdingLandLock = (card, fn, opts) => holdingQueuedLock('land', card, fn, opts);

// docs/adr/2026-11-16-0700-land-test-runs-take-turns-on-the-host.md
// fn run in one of slots test slots on the host, a file per run in ~/.claude/kickflip/landtest.running named like its
// ask in landtest.queue, which orders the asks as the land queue does (bumped, then the boards in turn). The ask at the head
// of the queue starts once fewer than slots runs are live; onWait(card) names the run it waits for. A run whose process
// is gone is not counted.
export async function holdingTestSlot(card, fn, { slots, onWait, onTurn, asked = Date.now(), site = null, key = null, first = null } = {}) {
  const queue = queueDir('landtest');
  const running = path.join(kickflipDir(), 'landtest.running');
  fs.mkdirSync(queue, { recursive: true });
  fs.mkdirSync(running, { recursive: true });
  const ticket = `${String(asked).padStart(15, '0')}-${String(asks++).padStart(6, '0')}-${process.pid}`;
  writeTicket(queue, ticket, { card, site, key, first });
  turnKept('landtest');
  let waitingFor = null;
  try {
    for (;;) {
      const all = queuedAsks('landtest');
      const mine = all.findIndex((a) => a.ticket === ticket);
      const ahead = all.slice(0, mine);
      const live = [];
      for (const name of fs.readdirSync(running).filter((t) => !t.endsWith('.tmp'))) {
        if (alive(ticketPid(name))) live.push(name);
        else fs.rmSync(path.join(running, name), { force: true });
      }
      if (!ahead.length && live.length < slots) { writeTicket(running, ticket, { card }); takeTurn('landtest', all[mine]); break; }
      const who = ahead.length ? ahead.at(-1).card : readTicket(running, live[0]).card;
      if (who && who !== waitingFor) { waitingFor = who; await onWait?.(who); }
      await untilGone([...(ahead.length ? [path.join(queue, ahead.at(-1).ticket)] : live.map((t) => path.join(running, t))), path.join(queue, ticket), turnOf('landtest')]);
    }
  } finally {
    fs.rmSync(path.join(queue, ticket), { force: true });
    if (waitingFor) await onTurn?.();
  }
  try { return await fn(); } finally { fs.rmSync(path.join(running, ticket), { force: true }); }
}

// A bump of the card key on the board at site moves its queued lands and their test runs: first, the bump's time,
// puts them ahead of every ask not bumped and behind the ones bumped earlier; null puts them back in ask order.
// → how many asks it moved
export function moveQueuedLand(site, key, first) {
  let moved = 0;
  for (const name of ['land', 'landtest']) {
    const queue = queueDir(name);
    const mine = queuedAsks(name).filter((a) => a.key === key && a.site && samePath(a.site, site));
    for (const { ticket, ...content } of mine) writeTicket(queue, ticket, { ...content, first });
    moved += mine.length;
  }
  return moved;
}

// The host's land queue in its order: the land holding the lock, running, then the asks waiting, each {card, running,
// first}.
export function landQueue() {
  const holder = landLock();
  return [
    ...(holder ? [{ card: holder.card, running: true, first: null }] : []),
    ...queuedAsks('land').map(({ card, first }) => ({ card, running: false, first: first ?? null })),
  ];
}

// The live land lock {card, pid, at}, or null.
export function landLock() {
  try {
    const held = JSON.parse(fs.readFileSync(path.join(kickflipDir(), 'land.lock'), 'utf8'));
    return Number.isInteger(held?.pid) && alive(held.pid) ? held : null;
  } catch { return null; }
}

// After a stop: the queued land asks whose process was one of pids leave, so none reads as waiting.
export function clearStoppedAsks(pids) {
  let tickets = [];
  try { tickets = fs.readdirSync(queueDir('land')); } catch {}
  for (const t of tickets.filter((t) => pids.includes(ticketPid(t)))) fs.rmSync(path.join(queueDir('land'), t), { force: true });
}
