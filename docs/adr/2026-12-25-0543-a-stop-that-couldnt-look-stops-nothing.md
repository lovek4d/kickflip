# A stop that couldn't look stops nothing

lovek4d/kickflip#2025, 2026-12-25. Amends [The orchestrator stops the board's own runs](2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md).

## Context

A stop asks `ps` which of a task's processes run, and a loaded Mac can give no answer. `launchedAgents` returned an empty list for that, the same as for "none runs". So a build's stop could mark its record stopped and say so while the builder ran on, and a second builder could then start beside it in the same worktree. A planner's stop already told the two apart ([Every agent is a row in one table, and one command stops any of them](2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)).

## Decision

- **`launchedAgents` and `launchedBuilds` return null when `ps` gives no answer**, so each caller says what it does then.
- **`agent stop`, `item stall` and `land stop` look before they change anything.** With no answer they change nothing and say "ps gave no answer, so nothing was stopped; run it again".
- **Once the first look found the process, the stop goes through.** A later look with no answer keeps what the first found. When the whole process table can't be read, each process's own group is stopped and the output says that was all.
- **A build past its 15 minutes to pause is marked paused only once `ps` answers.** The board's next check looks again.

## Considered

- Asking `ps` again inside the stop: a loaded Mac often fails twice, and the orchestrator can run the command again.
- Refusing at the later reads too: the record is marked by then, so a refusal would leave it saying stopped beside a running builder.
