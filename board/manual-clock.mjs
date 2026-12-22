// docs/adr/2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md
// A test's clock for time limits: its setTimeout and clearTimeout run on a time that moves only as the test calls
// advance(ms), firing what falls due; now() is that time, and timerSet() resolves once the next timer is set.
// Loaded by `node --import` ahead of exit-with-run.mjs with KICKFLIP_TEST_MANUAL_TIMERS set, a test file's process
// takes such a clock as its setTimeout, so its per-file limit fires only as the file calls advanceTimers(ms). Node's
// mock timers can't stand in: their refresh() leaves the timer due when it was.
export function manualClock() {
  let now = 0;
  const timers = new Set();
  let isSet = () => {};
  return {
    setTimeout(fire, ms) {
      const timer = {
        due: now + ms,
        fire,
        refresh() {
          timer.due = now + ms;
          return timer;
        },
        unref: () => timer,
      };
      timers.add(timer);
      isSet();
      return timer;
    },
    /** @returns {Promise<void>} */
    timerSet: () => new Promise((resolve) => { isSet = resolve; }),
    clearTimeout(timer) { timers.delete(timer); },
    now: () => now,
    advance(ms) {
      now += ms;
      for (const timer of timers) {
        if (timer.due > now) continue;
        timers.delete(timer);
        timer.fire();
      }
    },
  };
}

if (process.env.KICKFLIP_TEST_MANUAL_TIMERS && process.env.NODE_TEST_CONTEXT && process.argv[1]?.endsWith('.test.mjs')) {
  const clock = manualClock();
  globalThis.setTimeout = clock.setTimeout;
  globalThis.clearTimeout = clock.clearTimeout;
  globalThis.advanceTimers = clock.advance;
}
