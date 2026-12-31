# The sweep's log names come from the agent kinds

Amended by [every file in the logs folder goes past its days but the named ones](2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md): the prune reads no log names, and a live run still keeps its log.

#2142. `AGENT_LOG` (shared/run-log.mjs) listed by hand the first words of the agent logs, and had no `reader`, so the hub's daily sweep never deleted a reader's log.

## Decision

- **The names come from the rows.** `AGENT_LOG` is built from `LOG_WORDS` (board/agent-kinds.mjs): each kind's `log`, then the words past agents wrote and no row writes now. A new kind's log is swept by having its row.
- **Every open run keeps its log.** `liveLogs` spares the log of each run in `data/open-runs.json` whose process lives, besides the tracked builders, landers and rebase runs, since a planner, reader or helper is tracked only there. It lives in board/run-figures.mjs, which owns that file, and the sweep reads it with `sureRead`.

Extends [run logs and land taps keep 7 days, and a live run keeps its log](2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md).
