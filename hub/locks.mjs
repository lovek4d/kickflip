import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sureRead } from '../shared/sure-read.mjs';

// What takers of a lock in this process do, each with the lock's file, so a test makes two meet without timing them. A
// listener runs before the step it names, so one of withFileLockSync's, which blocks the thread, can still act.
// - 'wait': a taker found the lock held and waits for it.
// - 'takeover': a taker found the holder dead, or its lock stale, and takes the lock over.
export const lockWaits = new EventEmitter();

// The pause between a waiter's tries at a held lock: KICKFLIP_LOCK_RETRY_MS, else 100 ms. A test whose processes contend
// for a lock sets 0 (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
const retryMs = () => Number(process.env.KICKFLIP_LOCK_RETRY_MS ?? 100);

// [A lock names its holder, so only a dead holder's lock is taken over](../docs/adr/2026-12-22-1405-a-lock-names-its-holder-so-only-a-dead-holders-is-taken-over.md)
// file's lock is the directory <file>.lock holding one empty file named for its holder, <pid>-<uuid>, whose time is when
// the holder last said it is alive. A lock with no holder's file is free, whoever left it. The directory is made whole
// beside its place and renamed there, which fails while a holder's file is in it, so no lock is seen without its holder.

// A killed holder (SIGTERM from the hub or a test) never lets go, so a waiter takes a lock whose holder's process is
// gone at once instead of waiting out staleAfter. A name with no pid, an older kickflip's, goes by age alone.
function processGone(holder) {
  const pid = Number(/^(\d+)-/.exec(holder)?.[1]);
  if (!pid) return false;
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}
function holdersIn(lock) {
  try { return fs.readdirSync(lock); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}
// When the live holder of file's lock took it, in ms, or null with none. The holder's file goes into the lock's directory
// as it is made, and only renews its own time after that.
export const lockedSince = (file) => (holdersIn(`${file}.lock`).some((holder) => !processGone(holder))
  ? fs.statSync(`${file}.lock`, { throwIfNoEntry: false })?.mtimeMs ?? null : null);
// Takes a dead or stale holder out of the lock, by its own name, so a lock another has taken over meanwhile stands.
// → whether holder is out
function takenOut(file, holder, staleAfter) {
  const at = path.join(`${file}.lock`, holder);
  const since = fs.statSync(at, { throwIfNoEntry: false })?.mtimeMs;
  if (since === undefined) return true;
  if (!processGone(holder) && Date.now() - since <= staleAfter) return false;
  lockWaits.emit('takeover', file);
  fs.rmSync(at, { force: true });
  return true;
}
// One try at file's lock for holder. → whether holder has it
function take(file, holder, staleAfter) {
  const lock = `${file}.lock`;
  if (!holdersIn(lock).every((other) => takenOut(file, other, staleAfter))) return false;
  const made = path.join(path.dirname(file), `.${path.basename(lock)}.${holder}.tmp`);
  try {
    fs.mkdirSync(made);
    fs.writeFileSync(path.join(made, holder), '');
    fs.renameSync(made, lock);
    return true;
  } catch (e) {
    fs.rmSync(made, { recursive: true, force: true });
    if (e.code === 'ENOTEMPTY' || e.code === 'EEXIST') return false;
    throw e;
  }
}
// Lets go of holder's own lock; one another process has taken over stands.
function letGo(file, holder) {
  fs.rmSync(path.join(`${file}.lock`, holder), { force: true });
  try { fs.rmdirSync(`${file}.lock`); } catch (e) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e; }
}
const newHolder = () => `${process.pid}-${crypto.randomUUID()}`;
const lockedError = (file) => Object.assign(new Error(`${path.basename(file)} is locked by another kickflip; try again`), { code: 'ELOCKED' });
const heldCheck = (file, holder) => () => {
  if (!fs.existsSync(path.join(`${file}.lock`, holder))) throw Object.assign(new Error(`${path.basename(file)}'s lock was taken over by another kickflip; try again`), { code: 'ELOCKLOST' });
};

// What is read under a lock is read to be changed, so a lock's work runs in sureRead (shared/sure-read.mjs): a read that
// fails in it stops it, with these words unless the work gives its own.
const STOPPED = 'this change stopped there';

// A lock shared by hub and CLI writers; staleAfter must outlast the holder's work, which heartbeat renews.
// fn is given checkHeld, which throws ELOCKLOST once another process has taken the lock over, as one can from a holder
// that stood still past staleAfter: a save calls it just before it writes.
// A waiter tries again every retryMs(), by wait(ms), and gives up after timeout on now, the monotonic clock, so a wall
// clock that jumps back, or a test's frozen one, can't hold it waiting on a lock that never reads stale. timeout's
// default is KICKFLIP_LOCK_TIMEOUT_MS, else 10 s; a test of many processes contending for one lock sets it to Infinity,
// since there load, not a stuck holder, decides how long a waiter waits.
export async function withFileLock(file, fn, {
  staleAfter = 30_000, timeout = Number(process.env.KICKFLIP_LOCK_TIMEOUT_MS) || 10_000, heartbeat = false,
  now = () => performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const holder = newHolder();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = now() + timeout;
  while (!take(file, holder, staleAfter)) {
    if (now() > deadline) throw lockedError(file);
    lockWaits.emit('wait', file);
    await wait(retryMs());
  }
  // poll: lock-heartbeat
  const timer = heartbeat ? setInterval(() => { try { const at = new Date(); fs.utimesSync(path.join(`${file}.lock`, holder), at, at); } catch {} }, 5000) : null;
  try { return await sureRead(STOPPED, () => fn(heldCheck(file, holder))); } finally { clearInterval(timer); letGo(file, holder); }
}

// withFileLock for a caller that can't await: the same lock and stale rules, so it excludes the async one, but it waits
// by blocking the thread, so keep fn short. staleAfter, timeout and fn's checkHeld are as withFileLock's.
export function withFileLockSync(file, fn, {
  staleAfter = 30_000, timeout = Number(process.env.KICKFLIP_LOCK_TIMEOUT_MS) || 10_000,
} = {}) {
  const holder = newHolder();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = performance.now() + timeout;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  while (!take(file, holder, staleAfter)) {
    if (performance.now() > deadline) throw lockedError(file);
    lockWaits.emit('wait', file);
    Atomics.wait(nap, 0, 0, retryMs());
  }
  try { return sureRead(STOPPED, () => fn(heldCheck(file, holder))); } finally { letGo(file, holder); }
}
