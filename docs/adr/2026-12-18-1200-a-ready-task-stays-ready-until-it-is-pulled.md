# A ready task stays ready until it is pulled

Card #1723, from #1706's open point: a block no longer sends a ready card back to staging, but the one-day expiry still
did, so a block longer than a day ended with the card in staging. The owner (12/18) asked that the expiry count from the
last ready, "the point of this feature is to make sure a brief is fresh", then chose to drop it: "we should just
simplify and never unmark as ready, just trust the orchestrator to go back and update related tasks if needed".

It supersedes [a ready task unpulled for a day re-stages when main has moved since its ready](2026-11-14-1700-a-ready-task-unpulled-a-day-re-stages-when-main-has-moved.md).

## Decision

- **Nothing re-stages a ready task on a timer.** It stays ready until the pull takes it, or it is Cancelled or closed.
  `restageStaleReady`, `READY_EXPIRES_MS`, the server's minute check, the stored `ready_main` and the "Ready expired"
  line (kept only so old threads still read) are gone. The `drop-ready-main` board migration drops `ready_main` from
  every item file.
- **Keeping a brief fresh is the orchestrator's step.** A close (a land's, or any other) prints a `related ready: <key>`
  line for each open Todo task, ready or staged, that the closed task relates to, blocks or is blocked by, read from the
  stored relations, so the orchestrator updates their notes when what landed changes them.
