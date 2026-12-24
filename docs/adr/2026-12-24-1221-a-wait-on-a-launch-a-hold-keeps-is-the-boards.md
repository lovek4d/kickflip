# A wait on a launch a hold keeps is the board's until the hold ends

Amended by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): a build sent back leaves its other waits the board's until it starts, hold or not, and the `unowned` wait can no longer wake before the hold is read.

Amended by [a due launch is the board's until it fails, and the failure is stored](2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md): such a wait is the board's while the launch is due, held or not, nothing is timed from the hold's end, and `resuming` opens only on a stored failure.

2026-12-24

Amends [a wait is timed from when the orchestrator owes it](2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md).

## Context

A builder resume asked during a usage pause opened a `resuming` wait after 5 minutes, and the wait reminded the orchestrator until the pause lifted: six times in 80 minutes for one task on 12/21. The board starts that build by itself once the pause ends, so there was nothing to do. Only a busy Mac put the wait in the board's hands.

## Decision

- **Every hold counts**: the usage pause, the hub's pause and the busy Mac. What holds a launch is read from the snapshot's `landHeld`, which is `heldFor`'s answer for each kind of launch, a bumped task's apart.
- **The launch must be one the board has due** (`launchesDue`): a marked resume (`rerun`), a tracked build's `relaunch` or a stuck task's `restart`. While a hold keeps it, that task's `resuming`, `stale`, `unblocked` and `unowned` waits are in the board's hands (`launch-holds.mjs`), and so is the `calls` or `checking` wait of a handed-back build the orchestrator sent back, which stays open until the launch reopens the build. A wait with no such launch to come is owed whatever holds: a resume marked on a task back in In Review, a build relaunched once already or one the orchestrator stopped.
- **A blocker that closed without landing still asks.** That `unblocked` wait is a decision about the task, which no launch answers.
- **The wait is owed from the hold's end, and wakes 5 minutes later** (`RESUME_GRACE`) if the launch still hasn't started. The stored waits list keeps when the hold ended (`heldUntil`). A hold that comes back starts the time over.

## Rejected

- Waking as the hold ends: the board's launch pass and its waits check start in the same minute, so the wake would name a resume that is about to start.
- Reading the hold's end from the task's `held-ended` line: the launch writes that line, so a launch that never comes leaves none.

## Known limits

- The task's own copy of the wait has no memory of the hold, so for those 5 minutes it reads as owed from its start. The waits list, the wakes and the Active waits sheet read the stored one.
- A stuck task's restart is due after 2 minutes, so its `unowned` wait can wake once before the hold is read.
