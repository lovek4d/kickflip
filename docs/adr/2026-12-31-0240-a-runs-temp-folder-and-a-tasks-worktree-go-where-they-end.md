# A run's temp folder and a task's worktree go where they end

Status: accepted, 2026-12-31 (lovek4d/kickflip#2221)

Amends:

- [every temp folder is a run folder the hub sweeps](2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md),
  where only the sweep removed an agent's folder;
- [a closed task's worktree goes, and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md),
  whose sweep kept the worktree of a task gone from the board for good.

## Context

An agent replaces the shell that made its temp folder, so nothing was left to remove the folder as the agent ended: on
12/26 the sweep had taken 196 in a day. A task closed while a run was alive kept its worktree until a sweep. A task that
was deleted, folded or moved left its worktree and build record, and the sweep takes only a Done task's, so those stayed
for good. Agents' briefs asked for files "outside the repo" and named no place, and some went straight into
`~/.claude/kickflip`, where nothing removes them.

## Decision

- **A run's temp folder goes as the board settles the run** (`board/run-figures.mjs` `settleRuns`), the first moment it
  sees the process gone. The folder is found by the run's pid, and stays while any process has that pid.
- **A Done task's worktrees go as its last run ends**, by the same rule as at its close (`board/card-trees.mjs`
  `endRuns`). Only the board's own passes do this. A start or a resume settles its own record's runs and removes no
  worktree, since it is about to work in one. The thread gets no second line: the close wrote why the worktree stayed.
- **A dropped task's clean worktrees go with it** (`board/drop-card.mjs`), whether it was deleted, folded or moved. A
  fold carries its thread's lines and a move the ask's words and files, so no task goes on using the worktree. One a run
  still works in goes as that run ends.
- **The sweep counts a task gone from the board as closed when its run ended.** Work that never landed stays 14 days from
  then, and its branch after that. A task is gone when it is in neither its item file nor the archive, read so that one
  moving between them is always seen. An item file that doesn't parse says nothing of its tasks, so their worktrees stay.
- **Every brief sends an agent's own files to `$TMPDIR`**, its run's temp folder. A resumed session is told that its
  folder is new, and where the board keeps its notes log.

## Considered

- **A wrapper that outlives the agent and removes its folder.** The board tracks and stops the agent by the pid it
  spawned, which the wrapper would take.
- **Keeping a run's folder until its task closes**, so a resume finds its files. A task can stay open for weeks, and what
  matters from a run is on the board or its branch.
- **Removing what agents already left in `~/.claude/kickflip`.** Nothing says whose those files are, so they stay.
