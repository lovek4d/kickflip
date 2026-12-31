# A run's log is named by logName, and a test refuses one made by hand

Status: accepted (lovek4d/kickflip#2167)

Superseded by [every file in the logs folder goes past its days but the named ones](2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md): no name is taught to the prune, and the test is gone.

Amends [Every hub log keeps its days from one retention table](2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md).

## Context

The hub's sweep deletes only the logs whose names it knows. A Merge tap named its log by hand, with a word the sweep
didn't have, so those logs stayed for good.

## Decision

- A new run's log in `~/.claude/kickflip/logs` is named by `logName` (`shared/run-log.mjs`), and the sweep is taught its
  word. A Merge tap's log keeps 7 days, as an agent's does.
- `shared/log-names.test.mjs` reads the source and refuses a log name made by hand in a file that names that folder. It
  lists the ones that stay, each with what ends it.

## Consequences

- No check for a live merge: a log goes 7 days after its last write, and no merge runs that long.
- The test reads lines, not what runs: a file that is handed the folder and never names it isn't seen.
