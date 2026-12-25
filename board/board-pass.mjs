// The board server's own checks (server.mjs), which read the board and write, send or launch from what they read.
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';
import { inCause } from './cause.mjs';

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
// fn as a check: → () => a promise of its run. One runs at a time, and one asked for meanwhile runs after it. A file that
// can't be read stops the run where it is, the board's log saying so under name, and the check's stopped() answers true
// until a later run gets through, for the minute's check to run it again
// ([A check a failed read stopped runs again at the next minute](../docs/adr/2026-12-23-1815-a-check-a-failed-read-stopped-runs-again-at-the-next-minute.md)).
// A run that fails any other way is logged too, so the promise never rejects.
/** @param {string} name @param {() => any} fn @returns {(() => Promise<void>) & {stopped: () => boolean}} */
export function boardPass(name, fn) {
  let running = null;
  let again = false;
  let stopped = false;
  const run = async () => {
    do {
      again = false;
      try {
        await inCause(name, () => sureRead('this check waits for its next try', fn));
        stopped = false;
      } catch (err) {
        stopped = isFailedRead(err);
        console.error(`${name} failed:`, err.message);
      }
    } while (again);
  };
  const check = () => {
    if (running) again = true;
    else running = run().finally(() => { running = null; });
    return running;
  };
  return Object.assign(check, { stopped: () => stopped });
}
