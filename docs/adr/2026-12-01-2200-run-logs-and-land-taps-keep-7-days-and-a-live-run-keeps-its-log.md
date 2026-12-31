# Run logs and land taps keep 7 days, and a live run keeps its log

Amended by [What kickflip leaves is checked as the hub starts, with no daily run](2026-12-31-0250-what-kickflip-leaves-is-checked-as-the-hub-starts-with-no-daily-run.md): the hub's sweep runs only as it starts.

Amended by [every file in the logs folder goes past its days but the named ones](2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md): they are pruned as an agent launches too, and by no list of names.

Extends [a closed task's worktree goes and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md), which kept agent logs and land logs for 14 days.

The hub's daily sweep (hub/leftovers.mjs) now deletes agent logs (`AGENT_LOG`) and land logs and taps (`LAND_LOG`) in `~/.claude/kickflip/logs` that were last written more than 7 days ago. The logs grew about 2 GB a week, so 14 days kept about 4 GB; worktrees keep their own 14 days (`KEEP_DAYS`), which the host-load days share.

A log a board's tracked live run writes (board/runs.mjs `liveLogs`: a builder, lander or rebase run whose pid lives) is never deleted, however old its last write.

Not changed: host-load lines still list every process each tick. A CPU floor on the rows would shrink them, but the audit they exist for (what loaded the host) reads the small rows too; left for the owner to ask for.
