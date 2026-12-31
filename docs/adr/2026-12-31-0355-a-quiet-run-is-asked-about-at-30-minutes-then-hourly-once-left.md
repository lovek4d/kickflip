# A quiet run is asked about at 30 minutes, then hourly once left

lovek4d/kickflip#2188, 2026-12-31.

Amends [a run with no activity for 10 minutes is stale, its process alive or not](2026-12-24-1323-a-run-with-no-activity-for-10-minutes-is-stale-its-process-alive-or-not.md): its time, and what the orchestrator can answer. What counts as activity, and what keeps a run from reading quiet, stand.

## Context

The wait on a quiet run told the orchestrator to read its log and leave it when it still works, but no command said so. A run that was only waiting on something stayed listed and was reminded of every 10 minutes.

The owner, with Start: "Make it 30 minutes for first check, then 1hr for second check".

## Decision

- **A run is quiet after 30 minutes with no activity**, of every kind. The task's stale mark, the wait and its words go by it. The time is `silence.mjs`'s own. `REMIND_AFTER` stays 10 for everything else.
- **`agent leave <key> --agent <name>` answers the wait.** The run's record keeps when it was last active and when it was left. The run reads quiet again **an hour** later while it shows nothing newer, and can be left again. Once it shows activity and goes quiet anew, it is 30 minutes. The command is refused for a run that isn't quiet, whose process is gone or that isn't running. It writes no thread line: it is a note between the orchestrator and the board.
- **A process that is gone raises the wait at once**, left or not. A build the board is yet to launch again still has the 10 minutes a step has.
- **A look passes by a run quiet for 10 minutes** ([the orchestrator looks at each long run every 30 minutes](2026-12-24-1440-the-orchestrator-looks-at-each-long-run-every-30-minutes.md)). At the same 30 minutes, a look and the quiet wait would both wake for one run. Leaving a run counts as its look, so the next comes 30 minutes later.

## Rejected

- Leaving a run for good. An agent stuck for good would then never be named again.
- Marking the wait answered when the orchestrator writes on the task. The orchestrator writes there for many reasons, and a line says nothing about which run it looked at.
- A block on the task. It holds its launch and says so to the owner.

## Known limits

- The builder line is one for a build and its helpers, so leaving the build leaves them all until any of them shows activity.
