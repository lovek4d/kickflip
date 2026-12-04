# The test limits are tested on a clock the test moves

Status: accepted (#1300, owner 12/04: "Inject a clock into the run"). Supersedes the real-time test of [test limits count from the last finished test](2026-12-01-1240-test-limits-count-from-the-last-finished-test.md) (#1290). Amends [cutoffs are decided from numbers and fired by a trigger](2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md): a test of a limit that counts from progress moves a clock, since a trigger replaces the timer and so shows nothing about its restarts.

## Context

The test of a file and a run outlasting both limits slept three 3-second steps under 7-second limits. The run's limit counts from the spawn of the test runner, so a slow node start and the first step had to fit in 7 seconds, and #1294's land at load 20 did not: the run was cut off with no test finished. Longer limits would only have moved the line and made every run slower. The owner: "im still not super comfortable with having 12s limits in tests, it will take forever to run the tests".

## Decision

- **The run's limit takes a clock.** `nodeTests` and the test script run take `clock`, whose `setTimeout` and `clearTimeout` the limit's timer uses; the global ones unless a test gives its own. Shipped callers give none.
- **A test file's process takes one through a preload.** The per-file limit runs in the file's own process, which the caller's clock can't reach. board/manual-clock.mjs, loaded ahead of exit-with-run.mjs with `KICKFLIP_TEST_MANUAL_TIMERS` set, makes the file's `setTimeout` a manual clock the file moves with `advanceTimers`. Only tests load it; exit-with-run.mjs is unchanged.
- **Not node's mock timers.** On Node 26 a mocked timer's `refresh()` leaves it due when it was, so the restart a finished test makes would not show.
- **The limit tests on those two timers wait on no limit.** In board/suite-run.test.mjs the steady file's steps move their file's clock and finish only once the test has moved the run's; the stuck files and the slow-`ps` file move their own clocks past the limit. board/repo-tests.test.mjs moves the test script's limit once the script has started its child. Node's own per-test timeout is its flag, not a timer of ours, and its test stays on real time. The slow-`ps` test keeps the real cut of `ps`, an eighth of the file limit.

## Consequences

- A slow node start can't cut these tests off, and they no longer sleep out their limits.
- A run limit that stopped restarting on a finished test leaves the steady test waiting until the suite's own limits end it, rather than failing at once. A file limit that stopped restarting fails it at once.

## Timings

The tests this moves, `node --test --test-name-pattern` over both files, provisional: the host was busy (load about 9 on 10 cores).

| test | on main | on the clock |
|---|---|---|
| a file and a run still finishing tests past their limits | 9.8 s | 0.7 s |
| stuck files fail at the per-file limit | 5.2 s | 1.2 s |
| a file whose ps never answers | 4.7 s | 0.8 s |
| a test script still running at the limit | 2.5 s | 0.9 s |
