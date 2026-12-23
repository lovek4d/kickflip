// The board server's own checks (server.mjs), which read the board and write, send or launch from what they read.
import { sureRead } from '../shared/sure-read.mjs';

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
// fn as a check: → () => a promise of its run. One runs at a time, and one asked for meanwhile runs after it. A file that
// can't be read stops the run where it is, the board's log saying so under name, and the next check tries again. A run
// that fails any other way is logged too, so the promise never rejects.
/** @param {string} name @param {() => any} fn @returns {() => Promise<void>} */
export function boardPass(name, fn) {
  let running = null;
  let again = false;
  const run = async () => {
    do {
      again = false;
      try { await sureRead('this check waits for its next try', fn); } catch (err) { console.error(`${name} failed:`, err.message); }
    } while (again);
  };
  return () => {
    if (running) again = true;
    else running = run().finally(() => { running = null; });
    return running;
  };
}
