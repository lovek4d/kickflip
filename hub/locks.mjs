import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

// Emits 'wait' with the file each time a withFileLock or withFileLockSync in this process finds the file's lock held and
// waits for it, so a test knows a writer is waiting at the lock without timing it. A listener runs before the wait, so
// withFileLockSync's, which blocks the thread, can still release the holder.
export const lockWaits = new EventEmitter();

// The pause between a waiter's tries at a held lock: KICKFLIP_LOCK_RETRY_MS, else 100 ms. A test whose processes contend
// for a lock sets 0 (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
const retryMs = () => Number(process.env.KICKFLIP_LOCK_RETRY_MS ?? 100);

// A killed holder (SIGTERM from the hub or a test) never runs its finally, so the lock records the holder's pid
// and a waiter takes a lock whose holder is gone at once instead of waiting out staleAfter.
function holderGone(lock) {
  let pid;
  try { pid = Number(fs.readFileSync(path.join(lock, 'pid'), 'utf8')); } catch { return false; }
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}

// A directory lock shared by hub and CLI writers; staleAfter must outlast the holder's work, which heartbeat renews.
// slots is how many holders the lock takes at once, each in a directory of its own (<file>.lock, <file>.2.lock, …), so
// the first is the one a caller with no slots takes. A waiter tries again every retryMs(), by wait(ms), and gives up
// after timeout on now, the monotonic clock, so a wall clock that jumps back, or a test's frozen one, can't hold it
// waiting on a lock that never reads stale. timeout's default is KICKFLIP_LOCK_TIMEOUT_MS, else 10 s; a test of many processes contending for one lock sets it to Infinity,
// since there load, not a stuck holder, decides how long a waiter waits.
export async function withFileLock(file, fn, {
  staleAfter = 30_000, timeout = Number(process.env.KICKFLIP_LOCK_TIMEOUT_MS) || 10_000, heartbeat = false, slots = 1,
  now = () => performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const locks = Array.from({ length: slots }, (_, i) => (i ? `${file}.${i + 1}.lock` : `${file}.lock`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = now() + timeout;
  let lock;
  for (;;) {
    let freed = false;
    lock = locks.find((dir) => {
      try { fs.mkdirSync(dir); return true; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try { if (holderGone(dir) || Date.now() - fs.statSync(dir).mtimeMs > staleAfter) { fs.rmSync(dir, { recursive: true }); freed = true; } } catch {}
        return false;
      }
    });
    if (lock) break;
    if (freed) continue;
    if (now() > deadline) throw Object.assign(new Error(`${path.basename(file)} is locked by another kickflip; try again`), { code: 'ELOCKED' });
    lockWaits.emit('wait', file);
    await wait(retryMs());
  }
  try { fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); } catch {}
  // poll: lock-heartbeat
  const timer = heartbeat ? setInterval(() => { try { const now = new Date(); fs.utimesSync(lock, now, now); } catch {} }, 5000) : null;
  try { return await fn(); } finally { clearInterval(timer); fs.rmSync(lock, { recursive: true, force: true }); }
}

// withFileLock for a caller that can't await: the same lock directory and stale rules, so it excludes the async one,
// but it waits by blocking the thread, so keep fn short. staleAfter and timeout are as withFileLock's.
export function withFileLockSync(file, fn, {
  staleAfter = 30_000, timeout = Number(process.env.KICKFLIP_LOCK_TIMEOUT_MS) || 10_000,
} = {}) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = performance.now() + timeout;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (holderGone(lock) || Date.now() - fs.statSync(lock).mtimeMs > staleAfter) { fs.rmSync(lock, { recursive: true }); continue; } } catch {}
      if (performance.now() > deadline) throw Object.assign(new Error(`${path.basename(file)} is locked by another kickflip; try again`), { code: 'ELOCKED' });
      lockWaits.emit('wait', file);
      Atomics.wait(nap, 0, 0, retryMs());
    }
  }
  try { fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); } catch {}
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
