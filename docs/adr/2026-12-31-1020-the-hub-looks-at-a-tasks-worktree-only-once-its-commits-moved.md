# The hub looks at a task's worktree only once its commits moved

lovek4d/kickflip#2216, 2026-12-31.

## Context

A task's Build button goes by its worktree's newest commit and how many commits it has past the base branch. A commit there is made by git, which tells the hub nothing, so the hub looks on its 15 second clock. For each open task that look read and parsed the board's whole item file twice and listed its agents folder, whether the task had a worktree or not, then ran git twice for one that had. On this Mac that was 182 tasks, 208 MB and about 2 seconds a tick, for a handful of worktrees.

The owner asked: "Shouldn't it be only in progress or in review anyway? And can't we trigger a git hook instead? What if agents commit through the board mcp instead and that manages it without a poll?"

## Decision

**A tick looks only at tasks with a worktree.** `hub/try-worktree.mjs` `worktreesOf` takes them from the records of a board's open tasks, by one listing of its agents folder that is kept until the folder moves (`board/recorded-worktrees.mjs`), else from the item the tick already holds. A task with none costs no read.

**Git runs for one only when a file its answer comes from moved.** `worktreeCommits` marks three (`shared/file-mark.mjs`): the worktree's own `logs/HEAD`, to which git adds a line on every commit, amend, rebase and reset, and the base branch's ref, loose and in `packed-refs`, since a base branch that takes the task's commits leaves it with no changes. A repo set to keep no such log is asked each tick, as before.

**The 15 seconds stays.** A tick with nothing new is a few `stat`s, and going slower would only show commits later.

**A record that can't be read stops no build.** The board's worktrees aren't known on that tick, so it logs why and leaves each build up ([A failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)). Before, an unreadable record could read as a task with no worktree, which stops its build.

## Considered

- **Watching `logs/HEAD`** with `fs.watch`. [The board server dropped its file watch](2026-11-16-0328-the-board-server-drops-its-file-watch.md) because macOS loses events under load, which is when this matters, so it would need the look on the clock behind it anyway.
- **A git hook.** Hooks are the repo's, shared by its main checkout and every worktree, and many repos point git at a hooks folder of their own that kickflip would have to add to.
- **A commit command for agents.** An agent also amends, rebases and resolves conflicts, one plain `git commit` would be missed, and it is one more rule to follow.
- **Only tasks In Progress or In Review.** A task sent back to Todo keeps its worktree and its commits, and one In Progress may have no worktree yet.
