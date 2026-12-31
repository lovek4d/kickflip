# A delete stops the board's builds before its folder goes

lovek4d/kickflip#2226. Amends [A delete waits for the board's server to end](2026-12-26-1340-a-delete-waits-for-the-boards-server-to-end.md) and [A closed board can be deleted](2026-11-18-2300-a-closed-board-can-be-deleted.md).

Amended by [a delete or rename first ends everything of the board's builds](2026-12-31-1025-a-delete-or-rename-first-ends-everything-of-the-boards-builds.md), which replaces the stop it shared with a rename, and by [a failed write of a build's output is logged, and the build goes on](2026-12-31-1024-a-failed-write-of-a-builds-output-is-logged-and-the-build-goes-on.md), which takes up the dropped write considered below, beside the stop.

A close leaves the board's builds, Main included, for the hub's next check to stop. A delete tapped before then removed the folder while a build was still printing. The hub's next write of that output to the build's log threw, uncaught, and the hub exited, restarting every board's server.

## Decision

- **A delete stops the board's builds and waits for them to end before it removes anything** (`hub/hub.mjs` `stopTries`, which a rename already uses). That is before the first worktree goes, since a task's build runs in one.
- **It comes after the refusals**, so a delete refused for unsaved work stops nothing early.
- **A close alone stays as it is**: the folder remains, so a build that prints until the next check has its log to write to.

## What it costs

- A delete right after a close waits for the hub to run its check of every board, as a rename does, and for each build to end.

## Considered

- **Dropping a log write that fails**: the build would run on in a deleted board's worktrees, and whatever it saved would make the folder again.
