# An ask restarts an idle session that isn't listening at once

The owner asked that the hub's router restart a board that isn't listening instead of waiting on it for a response. A stopped session already woke as soon as an event landed ([a board's session wakes when an event arrives](2026-10-30-1601-a-boards-session-wakes-when-an-event-arrives.md)), but a running session that wasn't listening was restarted only after 2 minutes, whatever landed meanwhile ([the hub restarts a session not listening](2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md)).

## Decision

- When the hub first sees a session running and not listening, it records the watched line counts (`deaf_mark` in resume-state.json). An event landing past them restarts the idle session on that check, without the 2-minute wait (`RESTART_AFTER`). The wait still covers a board nothing lands on.
- A busy session still waits, as a turn may be running, and restarts on the first check that sees it idle. Whatever holds a restart still holds this one. It stays once per outage, with the same push when the board isn't back 5 minutes later.
- The change is in the hub's wake, so it covers any event on any board, not only the router's asks.
- The audit log says which of the two made the restart due. `auto-restarts.jsonl` keeps `not listening` for both.

## Consequences

- An event that lands before the hub first sees the session not listening is inside the recorded counts, so that board waits out the 2 minutes.
