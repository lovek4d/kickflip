# Test limits count from the last finished test

Status: accepted (#1290). The run's limit is superseded by [each repo's test time limit adjusts itself](2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md) (lovek4d/kickflip#1840); a file's stands. Its real-time test is superseded by [the test limits are tested on a clock the test moves](2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md) (#1300). Supersedes [a test file still running near the run's cutoff ends by name](2026-11-22-1400-a-test-file-still-running-near-the-runs-cutoff-ends-by-name.md) and [a test file cut off by the run's limit reruns on its own](2026-11-24-2240-a-test-file-cut-off-by-the-runs-limit-reruns-on-its-own.md), and the "decided from numbers" half of [cutoffs are decided from numbers and fired by a trigger](2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md). Amends [a test file still running past its limit fails by name](2026-11-19-2330-a-test-file-still-running-past-its-limit-fails-by-name.md).

## Context

On 12/01, with the host's load at 25 to 190, most lands failed (#1264, #1266, #1267, #1270 and others): board/board-builder-done.test.mjs and board/board-land.test.mjs each ran into the 10-minute per-file limit with "still running after 10 minutes, held open by PipeWrap", and the rest of the run then met its 15-minute cutoff. Nothing hung and no child leaked: the last test to pass differed on every failing land. Each file was still passing tests, slowly, on a host that busy; "held open by PipeWrap" was the file's own pipe to the runner, sampled between spawns. The night's full suite on main failed the same way at scale: 213 of 1294 tests, most of them files cut off near, or never started before, the run's 15 minutes.

Both limits counted from a start, the file's or the run's, so neither could tell a file or a run still passing tests from a stuck one.

## Decision

- **A test file's limit counts from its last finished test.** exit-with-run.mjs, in a test file's process, adds a root `beforeEach` and `afterEach` (node:test), which every test of the file runs, nested ones too. Each finished test restarts the file's timer (`refresh`); until one finishes it counts from the start. A file that goes `fileLimit` (10 minutes) with no test finishing fails by name as before, now naming the tests it is in: `still running 10 minutes after its last finished test, in "<test>"`, or `still running after 10 minutes` when none finished. The words are test-cut-off.mjs `stalledMessage`, from numbers and names.
- **The run's limit counts from the last finished test of any file.** inGroup takes `progress`, a pattern; nodeTests passes the TAP line of a finished test (`ok N` or `not ok N`), and each new one restarts the run's timer. A run cut off after `limit` (15 minutes) with nothing finishing is reported as hung, as before. A repo's own test script (scriptTests) keeps a fixed limit: its output has no shape to read.
- **No file is cut off at a fixed run end any more.** The runner streams the tests of the file it reports first as each finishes and holds the others' until that file ends. That file either finishes a test or is ended by its own limit within 10 minutes, under the run's 15, so a run whose files each keep to their limit never goes quiet for 15 minutes. With no fixed end, `KICKFLIP_TEST_RUN_ENDS`, the near-cutoff exit (`CUT_OFF_EXIT`), "not started", nodeTests' `cutOff` and passTests' rerun of cut-off files had nothing left to handle, and are gone; so is the nightly's listing of cut-off files. A file's ps is cut off at an eighth of its own limit, no longer of the run's.
- **The two longest files split.** board-builder-done.test.mjs keeps the finish, verify and Merge tap; board-builder-done-pr.test.mjs takes GitHub boards, a task's own PR base, PR bodies and the hub board's modes. board-land.test.mjs keeps the land itself; board-land-merge-release.test.mjs takes merge of a card's GitHub PRs and release lands. The affected set (affected.mjs) reaches the new files through their imports, as it did the old.

## Timings

Each file run alone with `node --test`, CPU time as user plus sys from `/usr/bin/time -l`. All provisional: the host was busy with other builds and lands (load average as given).

| file | where | wall | CPU | tests | load |
|---|---|---|---|---|---|
| board-builder-done.test.mjs | main (6a92e288), whole | 88 s | 60 s | 32 | about 19 |
| board-land.test.mjs | main (6a92e288), whole | 63 s | 41 s | 32 | 19 to 23 |
| board-builder-done.test.mjs | this change | 32 s | 30 s | 15 | 6 to 12 |
| board-builder-done-pr.test.mjs | this change | 44 s | 36 s | 17 | 6 to 11 |
| board-land.test.mjs | this change | 37 s | 29 s | 24 | 7 to 11 |
| board-land-merge-release.test.mjs | this change | 22 s | 20 s | 8 | 9 to 11 |

The halves together take more CPU than the whole did (67 s against 60 s, 49 s against 41 s): each file builds its own
scratch repo and fixture once. A half takes a third to a half of its old wall time, so each fits its limit with room on
a host several times busier.

## Consequences

- A run on a busy host takes as long as it takes. A land or the nightly suite no longer fails for being slow, only for a test that fails or a file or run that stops finishing tests.
- A file stuck after some tests now gets its full 10 minutes from its last finished test, not from its start, so a stuck file can hold its run longer than before; the error names the test it is stuck in.
- One test in board/suite-run.test.mjs runs on real time to show a file and a run still finishing tests outlast both limits: three 3-second tests under 7-second limits, about 9 seconds of sleep and little CPU.
