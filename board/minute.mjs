// [The hub's 15 second check never waits on a command](../docs/adr/2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md)
// When a board's minute checks run: on the wall clock's minute, so a 09:00 schedule fires at 09:00, plus an offset of
// the board's own, so the host's boards don't all run theirs in the same second.
import crypto from 'node:crypto';
import path from 'node:path';

const MINUTE = 60_000;
// The longest offset, which is the latest a schedule fires.
export const LONGEST_OFFSET = 10_000;

// The offset of the board at site, in ms: the same at every start, from its folder's name.
export const minuteOffset = (site) => crypto.createHash('sha256').update(path.basename(site)).digest().readUInt32BE() % LONGEST_OFFSET;

// Runs run once a minute at the offset of the board at site past the minute, for as long as the process lives, and holds
// no process open. Each wait is measured afresh from the clock, so a Mac that slept or a clock that was set is back on
// the minute after one run.
/** @param {() => void} run @param {string} site @param {{offset?: number, clock?: () => number, wait?: (step: () => void, ms: number) => {unref(): any}}} [options] */
export function everyMinute(run, site, { offset = minuteOffset(site), clock = Date.now, wait = setTimeout } = {}) {
  const next = () => {
    const now = clock();
    const due = (Math.floor((now - offset) / MINUTE) + 1) * MINUTE + offset;
    wait(() => {
      // A timer can end a moment early by the clock: the rest of its wait follows.
      if (clock() >= due) run();
      next();
    }, due - now).unref();
  };
  next();
}
