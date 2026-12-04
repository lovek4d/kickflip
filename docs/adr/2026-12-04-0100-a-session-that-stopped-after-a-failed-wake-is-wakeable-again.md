# A session that stopped after a failed wake is wakeable again

The hub wakes a board once per outage, and its record in `resume-state.json` lasts until the board listens. A restart of a running, deaf session failed and pushed; the host then went down. The record outlived the reboot, so the session, now stopped, was never resumed: not by the morning wake, an ask or a tap, and the board read deaf, which also skipped the not-listening push.

## Decision

- A session the record saw running without listening, now seen stopped, starts a fresh record once the earlier wake **failed or pushed**. The board reads asleep, and the next landed event, tap or 3-minute fallback resumes it.
- A wake still waiting to come back keeps its record when its session stops, so it still pushes after 5 minutes; the fresh record starts on the check after. Without this, a resumed session that comes up deaf and dies would be resumed again and again with no push.
- A wake of a session that never ran keeps blocking until the board listens, as before.
- Nothing resumes sessions at hub start: an asleep board stays stopped until an event or a tap ([a board's session wakes when an event arrives](2026-10-30-1601-a-boards-session-wakes-when-an-event-arrives.md)).
- A `claude` command the hub kills at its time limit reports the limit (`claude stop timed out after 8 s`), since a killed command prints nothing.

## Consequences

- A restart that failed and whose session is stopped by the next check pushes nothing for that failure: the board is wakeable, and a wake that then fails pushes.
- A session that keeps coming up deaf and stopping is woken again after each push, so it pushes once per cycle rather than once.
