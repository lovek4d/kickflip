// [A busy host holds only heavy work](../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
// The wait of every heavy job for a busy host (shared/machine-gate.mjs readMachineState, the rule the sidebar's Hub row
// shows), just before it starts. Jobs that waited start one at a time, APART_MS between two, in the order of the host's
// line (land-queue.mjs queuedAsks): Force run, the owner's taps, the bumped, the lands, then the rest. So each start
// shows in the 1-minute load before the next one's, and the host can turn busy again with the others still waiting.
// Each waiting job is a ticket in ~/.claude/kickflip/busy.queue, and busy-started.json holds when the last one started.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { withFileLock } from '../hub/locks.mjs';
import { audit, hubAudit } from '../shared/audit.mjs';
import { withHold } from '../shared/hold.mjs';
import { readMachineState } from '../shared/machine-gate.mjs';
import { EASING, kickflipDir, queueDir, queuedAsks, ticketName, writeJSON, writeTicket } from './land-queue.mjs';

export const HOST_BUSY = 'waiting: the host is busy';
// What a job reads that comes once the host eased, with others still waiting.
export const HOST_EASING = 'waiting: jobs the busy host held start one at a time';
const RECHECK_MS = 30_000;
const APART_MS = 60_000;

const startedFile = () => path.join(kickflipDir(), 'busy-started.json');
const lastStart = () => { try { return Date.parse(JSON.parse(fs.readFileSync(startedFile(), 'utf8')).at); } catch { return -Infinity; } };
const isBusy = () => readMachineState().state === 'busy';
/** @template T @param {() => Promise<T>} fn */
const queueLocked = (fn) => withFileLock(path.join(kickflipDir(), EASING), fn, { timeout: Infinity });

// Whether the job of ticket starts now, which takes it out of the queue.
const starts = (ticket) => queueLocked(async () => {
  if (isBusy() || (await queuedAsks(EASING))[0].ticket !== ticket) return false;
  const since = Date.now() - lastStart();
  // A start dated ahead of now was before the clock was set back.
  if (since >= 0 && since < APART_MS) return false;
  writeJSON(startedFile(), { at: new Date().toISOString() });
  fs.rmSync(path.join(queueDir(EASING), ticket));
  return true;
});

// Resolves once job may start: at once on a host that isn't busy with no job waiting, else when its turn comes. It says
// why it waits once, to say and to report's live line. A task's job on Force run waits for nothing (forced(), asked again
// at each look, so one turned on meanwhile ends the wait). wait(ms) is the pause between looks, which ends as signal
// aborts: the wait then throws the signal's reason. job is what the queue orders it by and the hub's audit log names it
// by, where each wait is recorded (`turn --report`): kind is one of turn-line.mjs WORK's.
// → whether it had to wait
/** @typedef {{card: string, kind: string, site?: any, key?: any, first?: any, tap?: boolean, blocked?: boolean}} Job */
/** @param {{job: Job, say?: any, report?: any, wait?: any, forced?: () => any, signal?: AbortSignal}} opts @returns {Promise<boolean>} */
export async function untilHostEases({ job, say = console.log, report, wait = sleep, forced = async () => false, signal }) {
  const busy = isBusy();
  if ((!busy && !(await queuedAsks(EASING)).length) || await forced()) return false;
  return withHold(async (hold) => {
    const from = new Date();
    const ticket = ticketName(from.getTime());
    const { card, kind, site = null, key = null, first = 0, tap = false, blocked = false } = job;
    fs.mkdirSync(queueDir(EASING), { recursive: true });
    writeTicket(queueDir(EASING), ticket, { card, kind, site, key, first, tap, blocked, check: kind !== 'land', hold: hold.name });
    let result = 'left';
    try {
      const words = busy ? HOST_BUSY : HOST_EASING;
      say(words);
      await report?.update(words, { busy: true, hostBusy: true });
      do {
        try { await wait(RECHECK_MS, undefined, { signal }); } finally { signal?.throwIfAborted(); }
      } while (!await forced() && !await starts(ticket));
      result = 'started';
      return true;
    } finally {
      // Under the lock, as a bump writes the ticket it read there, which would bring this one back.
      await queueLocked(async () => fs.rmSync(path.join(queueDir(EASING), ticket), { force: true }));
      audit(hubAudit(), { call: 'busy-wait', result, reason: `${card}'s ${kind} waited for a busy host.`, inputs: { card, kind, site, task: key, from: from.toISOString(), ended: new Date().toISOString() } });
    }
  });
}
