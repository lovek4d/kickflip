# What kickflip leaves is checked as the hub starts, with no daily run

Status: accepted, 2026-12-31 (lovek4d/kickflip#2222)

Amends:

- [a closed task's worktree goes, and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md)
  and [every temp folder is a run folder the hub sweeps](2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md),
  whose sweep also ran once a day;
- [every hub log keeps its days from one retention table](2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md)
  and [run logs and land taps keep 7 days, and a live run keeps its log](2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md),
  whose logs the daily run deleted and trimmed.

## Context

The sweep ran as the hub started and once a day. A temp folder and a task's worktree now go where they end
([A run's temp folder and a task's worktree go where they end](2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)),
and old run logs as an agent launches
([Every file in the logs folder goes past its days but the named ones](2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md)).
What the sweep still covers is what a crash, kill or restart leaves, and the small logs. A hub that builds kickflip
restarts many times a day, so the daily run had almost never fired.

## Decision

- **One check, as the hub starts.** `sweepLeftovers` (`hub/leftovers.mjs`) has no job on the hub's clock. It trims
  `hub.log`, the board servers' logs and the day files of the line logs there too.
- **A file that can't be read keeps only the worktrees.** When a file that says whose a worktree is can't be read, no
  folder under the worktrees folder goes and `hub.log` says why. Logs and temp folders are cleared all the same.
- **`hub.log` names what was removed**, each worktree, log and temp folder by its path.
- **The one-time cleanups are gone**: of kickflip's old folders in the user temp folder, and of the outbox of asks
  between hubs.

## Consequences

- A hub that runs for weeks without a restart keeps what a crash or kill left, and its small logs' old days, until it
  next starts. A worktree holding unlanded work goes at the first start 14 days past its task's close.
- An install that updates from before 0.31.0, the first release with run folders, straight past this one keeps the old
  folders kickflip left in the user temp folder.
