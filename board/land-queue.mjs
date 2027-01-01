// The host's land queue and locks, which lands (land.mjs landInTurn), stops and bumps (stop.mjs) and the hub read and move.
// One land at a time on the host: ~/.claude/kickflip/land.lock
// {card, pid, hold, at} names the card landing. A land that finds it held waits its turn across every process, in a file per
// ask in ~/.claude/kickflip/land.queue, named <asked ms>-<count>-<pid> and holding {card, site, key, first}, calling
// onWait(card) with the card it waits for. The queue goes in the hub's turns (queuedAsks): by first, the task's
// rank (public/ui-order.js rankOf), the forced ahead, then the bumped, then the soft-bumped, then the boards in turn, each group and each board's first in first out by asked, when the land was asked for, so a land
// that lets go of the lock to test again keeps its place
// (docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md,
// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md). A bump never stops the land holding the
// lock. A waiter wakes when its own ask is moved, the queue's turn moves, or the one file it waits on goes: the lock,
// or the nearest ask ahead of it. Each names a hold of its process's (shared/hold.mjs), by which the system says whether
// it is alive (living). One that isn't is taken over, found by a slow recheck since a process that dies removes neither.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inTurns, turnAfter } from '../shared/turns.mjs';
import { samePath } from '../hub/boards.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { isHeld, withHold } from '../shared/hold.mjs';
import { spoken } from '../shared/refs.mjs';
import { RANK } from './page-enums.mjs';
import { boardTitle, whose } from './task-ref.mjs';

export const kickflipDir = () => path.join(os.homedir(), '.claude', 'kickflip');
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// Whether the run of an ask, an entry of the line or the land lock is alive: its hold is held, by its process or by the
// keeper still stopping its command. One an older kickflip wrote names no hold and goes by its pids.
/** @param {{hold?: string, keeper?: number}} of @param {number} pid @returns {Promise<boolean>} */
export const living = async ({ hold, keeper }, pid) => (hold ? isHeld(hold) : alive(pid) || Boolean(keeper && alive(keeper)));
const RECHECK_MS = 5000;
// Resolves once any of files is changed, removed or replaced, once signal aborts, or after recheck ms; at once if one is
// already gone. On macOS a
// file's watch is a kqueue note the event loop registers on its next poll, so the files are checked again once a poll
// has run (two immediates on, since one can fall in the check phase right after the poll that ran this): a file removed
// before the note was live is caught there (docs/adr/2026-11-05-2159-a-land-waits-on-one-file-and-a-hub-event-is-written-once.md).
/** @param {string[]} files @param {{signal?: AbortSignal, recheck?: number}} [opts] */
export async function untilGone(files, { signal, recheck = RECHECK_MS } = {}) {
  const watched = [];
  let timer, aborted;
  try {
    for (const file of files) {
      try { watched.push({ file, ino: fs.statSync(file).ino, watcher: fs.watch(file) }); } catch { return; }
    }
    await /** @type {Promise<void>} */ (new Promise((resolve) => {
      for (const { watcher } of watched) watcher.on('change', resolve).on('error', resolve);
      timer = setTimeout(resolve, recheck);
      aborted = resolve;
      signal?.addEventListener('abort', aborted);
      if (signal?.aborted) resolve();
      setImmediate(() => setImmediate(() => {
        for (const { file, ino } of watched) {
          let now = null;
          try { now = fs.statSync(file).ino; } catch {}
          if (now !== ino) resolve();
        }
      }));
    }));
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', aborted); for (const { watcher } of watched) watcher.close(); }
}
// The queue of the host's line for heavy work (turn-line.mjs), beside the land lock's own, land.
export const LINE = 'landtest';
// The queue of the heavy jobs that wait for a busy host (host-eases.mjs).
export const EASING = 'busy';
export const queueDir = (name) => path.join(kickflipDir(), `${name}.queue`);
export const ticketPid = (ticket) => Number(ticket.split('-')[2]);
export const readTicket =(queue, ticket) => { try { return JSON.parse(fs.readFileSync(path.join(queue, ticket), 'utf8')); } catch { return {}; } };
// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// <name>.turn {last}: the board the queue's last turn went to.
const turnOf = (name) => path.join(kickflipDir(), `${name}.turn`);
const lastTurn = (name) => { try { return JSON.parse(fs.readFileSync(turnOf(name), 'utf8')).last ?? null; } catch { return null; } };
// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
// The groups a queue's asks go in: the forced ones; the owner's taps on Build, in the order tapped; those placed by hand
// (turn-line.mjs placeEntry), by place; the bumped ones; the soft-bumped ones; the hub's restart for new code; the lands;
// the checks (the nightly suite, a Build an agent asked for); a blocked task's lands and its checks; the benchmarks, a
// blocked task's after the others; those that yield, the builds of a board's base branch that nobody tapped, as asked
// ([The base branch's own build gives way to all other work](../docs/adr/2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)).
// Those beside the line (aside) come after them all, ahead of none.
const restarting = (ask) => ask.kind === 'restart';
const GROUPS = [0, 1, 2, 3, 4, 5];
const groupOf = (ask) => (ask.kind === 'benchmark' ? 4 + (ask.blocked ? 1 : 0) : (ask.blocked ? 2 : 0) + (ask.check ? 1 : 0));
const placed = (ask) => ask.place !== undefined;
const forced = (ask) => ask.first === RANK.forced;
// Whether an ask goes ahead of every one placed by hand.
export const goesFirst = (ask) => Boolean(ask.tap) || forced(ask);
// The live asks of queue name (a dead process's ticket is removed as it is read), group by group (groupOf), each in the
// hub's turn order (shared/turns.mjs inTurns), each board's by name, which starts with asked, each {ticket, card, site,
// key, first, check, blocked, tap, tapped, place, yields, aside}.
export async function queuedAsks(name) {
  const queue = queueDir(name);
  let tickets = [];
  try { tickets = fs.readdirSync(queue).filter((t) => !t.endsWith('.tmp')).sort(); } catch {}
  const all = tickets.map((ticket) => ({ ticket, ...readTicket(queue, ticket) }));
  const lives = await Promise.all(all.map((ask) => living(ask, ticketPid(ask.ticket))));
  const live = all.filter((ask, i) => {
    if (!lives[i]) fs.rmSync(path.join(queue, ask.ticket), { force: true });
    return lives[i];
  });
  const last = lastTurn(name);
  const tappedAt = (ask) => ask.tapped ?? ask.asked;
  const inLine = live.filter((ask) => !ask.aside);
  const unforced = inLine.filter((ask) => !forced(ask));
  const taps = unforced.filter((ask) => ask.tap).sort((a, b) => tappedAt(a) - tappedAt(b));
  const untapped = unforced.filter((ask) => !ask.tap && !ask.yields);
  const byHand = untapped.filter(placed).sort((a, b) => a.place - b.place);
  const rest = untapped.filter((ask) => !placed(ask));
  const unranked = rest.filter((ask) => !ask.first && !restarting(ask));
  return [...inLine.filter(forced), ...taps, ...byHand, ...inTurns(rest.filter((ask) => ask.first), last), ...rest.filter(restarting),
    ...GROUPS.flatMap((group) => inTurns(unranked.filter((ask) => groupOf(ask) === group), last)),
    ...unforced.filter((ask) => !ask.tap && ask.yields), ...live.filter((ask) => ask.aside)];
}
// The ask that takes queue name's next place moves its turn on (turnAfter), which wakes every ask waiting there to
// read its place again. The turn file is there before any ask waits on it. A tap, a hand-placed ask, the hub's restart or
// one that yields moves no turn, as a bump doesn't.
export function takeTurn(name, ask) {
  const last = lastTurn(name);
  const next = turnAfter([{ ...ask, first: ask.first || ask.tap || placed(ask) || restarting(ask) || ask.yields }], last);
  if (next !== last) writeJSON(turnOf(name), { last: next });
}
const turnKept = (name) => { if (!fs.existsSync(turnOf(name))) writeJSON(turnOf(name), { last: null }); };
export const writeJSON = (file, content) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(content));
  fs.renameSync(tmp, file);
};
export const writeTicket = (queue, ticket, content) => writeJSON(path.join(queue, ticket), content);
// Written on every change of the host's line for heavy work, so each entry waiting there reads its place again.
export const movedFile = () => path.join(kickflipDir(), `${LINE}.moved`);
export const lineMoved = () => writeJSON(movedFile(), { at: Date.now() });
const lockText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
let asks = 0;
// The name of an ask made at asked (ms) by this process, by which the asks of a queue sort first in, first out.
export const ticketName = (asked) => `${String(asked).padStart(15, '0')}-${String(asks++).padStart(6, '0')}-${process.pid}`;
// The lock named name (<name>.lock, queue in <name>.queue) held while fn runs; onWait(who) names who it waits for, as the
// board at site says it (task-ref.mjs whose). site and key name the board card the ask is for, and first its rank, so a bump or Force run can move it.
// The ask is named before its hold is taken, so asks made at once keep their order.
const holdingQueuedLock = (name, card, fn, opts = {}, ticket = ticketName(opts.asked ?? Date.now())) => withHold(async (hold) => {
  const { onWait, onTurn, site = null, key = null, first = 0 } = opts;
  const file = path.join(kickflipDir(), `${name}.lock`);
  const queue = queueDir(name);
  fs.mkdirSync(queue, { recursive: true });
  const own = { card, site, key, ...(site ? { board: boardTitle(site) } : {}), hold: hold.name };
  writeTicket(queue, ticket, { ...own, first });
  turnKept(name);
  let waitingFor = null;
  try {
    for (;;) {
      const all = await queuedAsks(name);
      const mine = all.findIndex((a) => a.ticket === ticket);
      const ahead = all.slice(0, mine);
      let held = null;
      if (!ahead.length) {
        try { fs.writeFileSync(file, JSON.stringify({ ...own, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' }); takeTurn(name, all[mine]); break; }
        catch (e) {
          if (e.code !== 'EEXIST') throw e;
          const found = lockText(file);
          try { held = JSON.parse(found); } catch {}
          if (!await lockLives(held)) {
            // Another waiter may have taken the dead one's lock over while the system was asked about it.
            if (lockText(file) === found) fs.rmSync(file, { force: true });
            continue;
          }
        }
      }
      const who = held ? whose(held, site) : ahead.length ? `the ${name} ahead` : null;
      // The queue may have moved while onWait ran, before any file of it was watched, so it is read again.
      if (who && spoken(who) !== waitingFor) { waitingFor = spoken(who); await onWait?.(who); continue; }
      await untilGone([ahead.length ? path.join(queue, ahead.at(-1).ticket) : file, path.join(queue, ticket), turnOf(name)]);
    }
  } finally {
    fs.rmSync(path.join(queue, ticket), { force: true });
    if (waitingFor) await onTurn?.();
  }
  try { return await fn(); } finally {
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).hold === hold.name) fs.rmSync(file, { force: true }); } catch {}
  }
});
export const holdingLandLock = (card, fn, opts) => holdingQueuedLock('land', card, fn, opts);

const asksOf = async (name, site) => (await queuedAsks(name)).filter((a) => a.key && a.site && samePath(a.site, site));
// The asks of the board at site's cards waiting to land, in the host's line or for a busy host, as queuedAsks reads them.
export const waitingOf = async (site) => (await Promise.all(['land', LINE, EASING].map((name) => asksOf(name, site)))).flat();
// Moves the queued lands of the card key on the board at site, and everything of it waiting in the host's line or for a
// busy host, to the rank first. Those of one rank go in ask order.
// → how many of a land's asks it moved
export async function moveQueuedLand(site, key, first) {
  const move = async (name) => {
    // One that left the queue while the system was asked who is alive isn't written back.
    const mine = (await asksOf(name, site)).filter((a) => a.key === key && fs.existsSync(path.join(queueDir(name), a.ticket)));
    for (const { ticket, ...content } of mine) writeTicket(queueDir(name), ticket, { ...content, first });
    if (name === LINE && mine.length) lineMoved();
    return mine.filter((a) => !a.check).length;
  };
  const lands = await move('land');
  // Under the queue's lock (turn-line.mjs lineLocked, host-eases.mjs), so an entry that leaves meanwhile isn't written back.
  const moveLocked = async (name) => (fs.existsSync(queueDir(name)) ? withFileLock(path.join(kickflipDir(), name), () => move(name)) : 0);
  await moveLocked(EASING);
  return lands + await moveLocked(LINE);
}

// The host's land queue in its order: the land holding the lock, running, then the asks waiting, each {card, running,
// first}, card as said outside every board (task-ref.mjs whose).
export async function landQueue() {
  const holder = await landLock();
  return [
    ...(holder ? [{ card: spoken(whose(holder)), running: true, first: 0 }] : []),
    ...(await queuedAsks('land')).map((ask) => ({ card: spoken(whose(ask)), running: false, first: ask.first })),
  ];
}

// The live land lock {card, pid, at}, or null.
export async function landLock() {
  let held = null;
  try { held = JSON.parse(fs.readFileSync(path.join(kickflipDir(), 'land.lock'), 'utf8')); } catch {}
  return await lockLives(held) ? held : null;
}
const lockLives = async (held) => Number.isInteger(held?.pid) && living(held, held.pid);

// After a stop: the queued land asks whose process was one of pids leave, so none reads as waiting.
export function clearStoppedAsks(pids) {
  let tickets = [];
  try { tickets = fs.readdirSync(queueDir('land')); } catch {}
  for (const t of tickets.filter((t) => pids.includes(ticketPid(t)))) fs.rmSync(path.join(queueDir('land'), t), { force: true });
}
