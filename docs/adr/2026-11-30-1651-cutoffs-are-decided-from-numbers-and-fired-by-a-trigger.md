# Cutoffs are decided from numbers and fired by a trigger

Status: accepted (#1274). Superseded in part by [test limits count from the last finished test](2026-12-01-1240-test-limits-count-from-the-last-finished-test.md) (#1290): a test file has no run end to decide against, and its error is test-cut-off.mjs stalledMessage. Amended by [the test limits are tested on a clock the test moves](2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md) (#1300).

## Context

Lands failed again and again under host load (load average 30 to 260 on 10 cores) on the land suite's own tests of its
cutoffs, which waited on real time: a run cut off at an 8-second `limit`, a child given a 10-second head start before
its run's end, a Run card script given 300 ms before it was killed. On a busy host the quick file was still running
at the 8 s cutoff and was named as hung, the child missed its head start, and `sh` lost its race against the timer.
#1273 fixed two of them at the cause. The owner: "We shouldn't need to test timing so much".

## Decision

- **A test file's cutoff is a pure decision.** `decide({began, ends, limit, runLimit})` in board/test-cut-off.mjs says
  whether a test file's process is not started, or when it ends (the per-file limit or the run's end, whichever comes
  first), with what exit, and its error's words from the elapsed time the caller read. exit-with-run.mjs only reads the
  clocks (Date.now for `began`, performance.now for the elapsed time, so a mocked Date can't move it), runs ps and
  exits. Tests call `decide` with numbers.
- **A run's cutoff can be a trigger.** nodeTests (through inGroup) and runScript take `cutoff`, a function given
  `{heard}` that returns a promise; the run is cut off once it resolves, in place of the `limit` or `timeoutMs` timer.
  `heard(pattern)` (board/heard.mjs) resolves once the run's stdout matches. Shipped callers pass none, so the timer
  stays what they run on. Tests pull the trigger at the state they mean: the hung file's child has started and the
  quick file's result is in; the script has said start.
- **A real-time test keeps one process and asserts no seconds.** The mocked-Date and slow-ps checks are one real
  exit-with-run.mjs process, asserting its exit and the words, with the elapsed figure only shaped like seconds.
- **The timer-free guard sees time limits by more names.** board/timer-free.test.mjs counts, beside what it counted, a
  deadline (`Date.now() +`, unless inside `new Date(`), a `timeout`/`*Timeout`/`timeoutMs` key set to a number, and a
  `limit`, `*Limit` or `*Ms` key set to 100 or more. The counts it lists rise for files whose existing lines it now
  sees; those lines are recounted, not new waits.

## Consequences

- suite-run's hang test no longer takes 8 s and can't name the quick file as hung; script-offer's Run timeout can't
  lose to `sh`'s start.
- The per-file limit and near-the-run's-cutoff tests in suite-run still run real limits (4 s, 16 s): the limit is in
  the test file's own process, which a trigger in the runner can't reach without a signal between processes.
- The guard counts some lines that set no wait, such as an expected `idleMs` value or a limit passed to a pure
  function; each is counted in its file's number like any other line.
