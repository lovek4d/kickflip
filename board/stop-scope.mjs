// [A stopping board takes no new work and has 15 seconds to finish](../docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md)
// The stop of the board server a command runs in, for one that waits minutes on something else: a wait isn't work the
// stop should wait for, so it ends as the stop begins. A command the CLI runs is in no server, so its waits never do.
import { AsyncLocalStorage } from 'node:async_hooks';
import { fail } from './checks.mjs';

/** @type {AsyncLocalStorage<AbortSignal>} */
const scope = new AsyncLocalStorage();
// Runs fn, whose waits end when signal aborts.
/** @template T @param {AbortSignal} signal @param {() => T} fn @returns {T} */
export const inStopScope = (signal, fn) => scope.run(signal, fn);

// Settles once ms have passed (→ false) or the server is stopping (→ true).
/** @param {number} ms @returns {Promise<boolean>} */
export function pauseOrStop(ms) {
  const signal = scope.getStore();
  if (signal?.aborted) return Promise.resolve(true);
  return new Promise((resolve) => {
    const stopped = () => { clearTimeout(timer); resolve(true); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stopped); resolve(false); }, ms);
    signal?.addEventListener('abort', stopped, { once: true });
  });
}

// The pause between two looks of a command that waits: it refuses once the server is stopping, so the caller waits again.
/** @param {number} ms */
export async function pollPause(ms) {
  if (await pauseOrStop(ms)) fail('the board is restarting, so this wait ended early; run it again in a few seconds to go on waiting');
}

// Resolves as the server begins to stop, and never outside one.
/** @returns {Promise<void>} */
export const serverStops = () => new Promise((resolve) => {
  const signal = scope.getStore();
  if (signal?.aborted) resolve();
  else signal?.addEventListener('abort', () => resolve(), { once: true });
});
