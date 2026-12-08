# A task's next build re-attaches its worktree that holds work

#1285: a rework on a task In Review ran `builder start --dispatch` with no `--kind`. A start that is not a build keeps no worktree, so the dispatched record was written without the one the last build left. The agent's own `builder start --kind claude` then took that record up, found no worktree on it and made one: the task's path still held the build's worktree, one commit beyond main, and [a build remakes a leftover worktree that holds no work](2026-11-03-1653-a-build-remakes-a-leftover-worktree-that-holds-no-work.md) refused it. The open record still let progress, calls and done through, so verification said the worktree was gone though it was on disk, and the land's worktree-gone wait never cleared.

- **Every main-record write keeps the worktree.** Any start over a task's main record, a build or not (a `--dispatch` with no `--kind` included), keeps the worktree the record left while it is on disk, so the record never loses it in the first place.
- **A task's next build re-attaches.** When a main build's start has to make the worktree, and one of the task's builds started before (its main record exists), a worktree at the task's path, on the task's branch, holding commits or changes is kept as it stands instead of refused. The start prints "Re-attached the worktree <path> on <branch>: it holds 1 commit beyond main." after its `worktree:` line, and the record keeps it.
- **Everything else is as before.** A leftover holding no work is remade from the current base; another open record's worktree still refuses; a task's first build still refuses a leftover holding work, since no build of this task made it.
- **The wait clears by itself.** `landable` reads worktree-gone from the newest build record's worktree, so once the re-attaching start writes it, the next verification lands.

Both stay: keeping the worktree on every write stops the loss at its cause, and re-attaching in the worktree maker covers every start that would make one (the tap, the pull's restart, a session's `--worktree`) and repairs a record an earlier start already left without one.

Considered:
- having `--dispatch` require `--kind`: it breaks the dispatch of agents that aren't builds, and leaves other non-build writes of the main record free to drop the worktree.
