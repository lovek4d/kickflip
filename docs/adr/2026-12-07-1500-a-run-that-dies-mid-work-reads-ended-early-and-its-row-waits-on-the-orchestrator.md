# A run that dies mid-work reads "ended after" and its row waits on the orchestrator

A research run crashed after 3 m 26 s and the board posted "Couldn't start the research: its process ended before it finished", though the run had worked. Its red line sat apart from the run's row, which read finished.

## Decision

- **Two kinds of failure.** A launch that never ran keeps `planner-failed`, "Couldn't start the <kind>". A run that started and then died (`closeGonePlanners`) posts `planner-ended`, "<Kind> ended after 3 m: its process crashed", with how long it ran (`ranFor`). A log with no result event reads "its process crashed".
- **The failed line is the run's.** The `planner-ended` line carries the run's `run` (its record's started time), so it folds into its run's row ([every agent run is one row](2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md)).
- **The row.** Red "failed · waiting on the orchestrator…", counted from the run's end, while the run wait is open (the board's own line answers nothing); once answered, red "failed". Red outranks the wait's orange by the colour order.

## Consequences

- A log with no result event reads "its process crashed" only when its launch recorded a fatal signal on it ([a command's result is read from its exit code and JSON](2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md)), else "its process ended without a result".
- The split covers grill, prototype, research, artifact and reviewer runs (`closeGonePlanners`) and a builder handed back after exiting twice, which posts `planner-ended` beside its `exited-twice` line. A builder's record stays open, so the row's wait is read from the failed line: open until the orchestrator answers it.
- Landers and rebase runs keep their own lines (`exited-twice`).
