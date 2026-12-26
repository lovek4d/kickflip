// [The hub's 15 second check never waits on a command](../docs/adr/2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md)
// How the jobs of the hub's 15 second check (hub.mjs tick) share one ps answer, and never run beside themselves.
import { ps as runPs, psOnce } from './live.mjs';

// How long after a check began its jobs, and the pages they redraw, still share its ps answer.
const SHARED_FOR = 5000;

// → {begin(), ps(argv)}: ps answers as live.mjs ps does, from one table of every process (psOnce) for each check that
// begin() starts, or that a question finds over.
/** @param {{clock?: () => number, ps?: any}} [options] */
export function sharedPs({ clock = Date.now, ps = runPs } = {}) {
  let table = null;
  let begunAt = 0;
  const begin = () => { table = psOnce(ps); begunAt = clock(); };
  return {
    begin,
    /** @param {string[]} argv @returns {Promise<string | null>} */
    ps(argv) {
      if (!table || clock() - begunAt >= SHARED_FOR) begin();
      return table(argv);
    },
  };
}

// run, but a call while its last run still goes starts nothing and gets that run's promise, so a slow command never has
// a second one started beside it or queued behind it.
/** @template {any[]} A @template R @param {(...args: A) => Promise<R>} run @returns {(...args: A) => Promise<R>} */
export function oneAtATime(run) {
  let going = null;
  return (...args) => (going ||= run(...args).finally(() => { going = null; }));
}
