# A land pushes before it cleans up

A land fast-forwarded main, removed the worktree and branch, closed the card and its ticket on GitHub, and only then pushed main. A land process that died in between (#1305 and #1318, the second killed while its GitHub close failed as the Mac woke) left origin behind with no line saying so, and the card read "Its worktree is gone, so no lander can start" though its work had landed.

## Decision

- **The order is fast-forward, push, then the card's close, which removes the worktree and branch ([a land closes its task before it cleans up](2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md)), its ticket's close and comment, and a release's ship.** The push runs inside `worktree.mjs landPrepared`, under the land lock, through the `push` that finish.mjs hands it. With Push main after a land off there is no push and the close follows the fast-forward.
- **A push that fails refuses the finish** with git's reason and a `push-failed` thread line. main stays fast-forwarded, the card stays open, and the worktree, branch and `refs/kickflip/tested/<branch>` are kept. A tapped Merge says that one line and shows again.
- **The next finish takes the land up.** A branch whose head is its tested commit and already on main is not tested again: the finish pushes (a no-op when a later land's push took it along) and closes. This also covers a land killed after its push or with the push off, before the close.
- **A verified card whose tested commit is on main and not on origin reads the fault** "main didn't reach origin: <reason>" (`runs.mjs landable` unpushed, `domain.mjs landOf`), red with a stale wait, over every land step but a running one. Its lander still launches. origin's main is read as the clone last saw it, with no fetch.

## Consequences

- A repo whose origin refuses the push keeps its cards open until origin takes it, where they used to read done.
