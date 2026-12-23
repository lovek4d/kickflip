# A build nobody wants any more leaves the test gate at once

Status: accepted, 2026-12-23 (lovek4d/kickflip#1923). Amends [one test gate decides whether a build may move on](2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md): the gate asked the task only after the tests.

## Context

A task closed, sent back or stopped while its build waited for the host's one test turn still had its whole set of tests run before the build stopped. That held the turn for minutes while other builds waited behind it. These are the board's own runs, often with no agent left to tell, so the stop belongs in the gate.

## Decision

- **The gate watches the task's item file from start to end** and asks the task on each change (`test-gate.mjs` `watchWanted`), with an ask every 10 seconds behind it for a change it didn't hear.
- **A build its task no longer wants ends where it is.** Waiting for a turn or a busy host, it leaves at once with its branch as it was. With its tests running, on the branch or on the base, they are stopped the way a run past its time limit is (`test-watch.mjs`), and the turn passes on.
- **A run stopped this way has no result.** It throws the gate's refusal: no result line, no log, no kept length, no failed try, no builder resumed.
- **The gate asks once more before the branch is readied**, for every purpose, in place of the hand-back's own ask.
- **Nothing ends the next step.** The stop reaches only the waits and the tests, so a land past them finishes or is refused by its own ask under the land lock.
- **A read of the file that fails while watching ends nothing.** The ask after the tests is as before.
- **A rebase or CI fix run's hand-back is watched too**, and ends once its task closes. Before, nothing ended it.

## Consequences

- A stopped test run stays on the task with its start and no end, which already reads as stopped.
- The branch may be left rebased when the task changes its mind after it was readied, as before.

## Considered

- Asking once more just before the tests start: a build already testing would still hold the turn to its end.
- The board server telling the land process of the change: the land would need an address of its own, and the file says it already.
