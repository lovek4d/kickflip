# Making a worktree never holds the board

Amends [A worktree clones its checkout's node_modules](2026-12-22-1740-a-worktree-clones-its-checkouts-node-modules.md) and [A worktree is built aside and moved into place whole](2026-11-28-0359-a-worktree-is-built-aside-and-moved-into-place-whole.md).

A task's worktree was made with synchronous calls, so the board server answered nothing until it was done. On a project with 39,300 package files that was about 6 s for each build started. The longest pause while one is made is now about 12 ms (three runs each way, on a busy host at a load of 12 to 15, so provisional). Making it takes as long as before.

- **Nothing waits synchronously.** In `board/worktree.mjs`, `makeWorktree`, `prWorktree`, `mergeHelper` and what they call await git (`git.mjs gitApart`), the copy and the removal of leftovers. Git still runs in its own process group. The copy doesn't, so the hub's stop ends it with the server.

Other work now runs while a worktree is made, so the start keeps itself right:

- **One start per task at a time.** `runs.mjs startBuilder` takes a lock on the task's builder record (`start-turn.mjs inStartTurn`) from reading the record to writing it. The lock lives in `~/.claude/kickflip/starts`, named by the record's path. Every process of the user's finds it there, whatever its `TMPDIR`: an agent the board launches has its run folder as `TMPDIR`, so a lock in the temp folder would differ between an agent's start and the server's. A start refused before it writes anything leaves the board's folders as they were. Without it, a second start reads no record, finds the first's new worktree holding no work, and removes it from under the first's builder. A start by the board that waited its turn takes the build the other one started.
- **One worktree per repo at a time.** The steps from clearing leftovers to the move hold a lock in the repo's `.git`, `kickflip-worktrees`. Two starts' prunes, branches and config writes would otherwise meet midway, and both would clear the same leftover. The fetch comes before the lock, so a slow network holds up only its own start.
- **A start checks its task again once the worktree is made.** Until then no builder record names the start, so an owner's Done or Block finds no build to stop. A task closed, blocked or moved back to Todo meanwhile gets no builder, and its worktree and branch go (`start-turn.mjs unlessEnded`). A closed or moved task stays where it was put. A blocked one goes back to Todo, ready.
- **The task reads starting meanwhile.** While the start's lock is held by a live process, the board draws the record that start is about to write (`start-turn.mjs startingRecord`, read by `snapshot.mjs`). Otherwise the task would show as In Progress with nothing building it and wake the orchestrator. The lock of a server that was killed counts for nothing, so its task is restarted as before.
- **A PR's worktree is built aside too.** `prWorktree` made it at its real path, where a kill during the copy left half a worktree that every later run refused. A branch that was already there is kept when its build is cleared.

Considered:
- opening the builder record before the worktree is made, so that a stop finds it: a server killed in between leaves a record that the next one launches a builder from, with no worktree.
- moving the task to In Progress only once the worktree is made: the hub's count of builds would miss the start for those seconds, and another board could take its slot.
- one lock for the whole host: a big project's copy would hold up every other project's starts.
