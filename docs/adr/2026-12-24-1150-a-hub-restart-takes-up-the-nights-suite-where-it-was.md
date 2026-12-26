# A hub restart takes up the night's suite where it was

Status: accepted (lovek4d/kickflip#1987)

Amends [the nightly full suite runs every board's main](2026-11-15-2300-the-nightly-full-suite-runs-every-boards-main-and-files-a-task-on-failure.md).

Amended by [a nightly run's result is saved before it gives its turn back](2026-12-26-1207-a-nightly-runs-result-is-saved-before-it-gives-its-turn-back.md).

## Context

The night was saved as done before anything ran, and the run lived only in the hub's memory. On 12/24 the suite was waiting in the host's line when the hub restarted for new code, and that night got no result.

## Decision

- **Each repo and ref's result is saved as it comes**, under the night in `suite-state.json`'s `tonight`. The night is done once every one due has a result, and only that stops it running again. A record with no `tonight`, the earlier shape included, is finished.
- **A run cut off by the hub is no result.** A stopping hub takes the run out of the line, or ends its tests, and records nothing. The next hub takes up what has no result at its next check, waiting in line again.
- **Three starts with no result is a failure**, filed as one, so a suite that takes the hub down can't repeat all night. A start counts once the run holds the turn: waiting in line starts nothing.
- **An unfinished night isn't run by day.** Once the night is over it stays unfinished, the Overnight work row says so, and the next night starts clean. What did finish has been told and filed.
- **Telling a board reads its events first.** `suite-passed` and the failure's ask both carry the night, and one already there isn't added again, so a hub that dies between telling a board and saving neither files twice nor skips a pass.

## Consequences

- A board whose files can't be read leaves the night unfinished while the others run, and the next check tries it again.
- A test run the hub couldn't end, after a crash, runs on to no effect.
