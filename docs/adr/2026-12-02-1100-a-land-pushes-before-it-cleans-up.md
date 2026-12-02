# A land pushes before it cleans up

A land fast-forwarded main, removed the worktree and branch, closed the card and its ticket on GitHub, and only then pushed main. A land process that died in between (#1305 and #1318, the second killed while its GitHub close failed as the Mac woke) left origin behind with no line saying so, and the card read "Its worktree is gone, so no lander can start" though its work had landed.

## Decision

- **The order is fast-forward, push, worktree and branch removal, then the card's close, its ticket's close and comment, and a release's ship.** The push runs inside `worktree.mjs landPrepared`, under the land lock, through the `push` that finish.mjs hands it. With Push main after a land off there is no push and cleanup follows the fast-forward.
- **A push that fails refuses the finish** with git's reason and a `push-failed` thread line. main stays fast-forwarded, the card stays open, and the worktree, branch and `refs/kickflip/tested/<branch>` are kept. A tapped Merge says that one line and shows again.
- **The next finish takes the land up.** A branch whose head is its tested commit and already on main is not tested again: the finish pushes (a no-op when a later land's push took it along), cleans up and closes. This also covers a land killed after its push or with the push off, before the cleanup.
- **A verified card whose tested commit is on main and not on origin reads the fault** "main didn't reach origin: <reason>" (`runs.mjs landable` unpushed, `domain.mjs landOf`), red with a stale wait, over every land step but a running one, whether its worktree is kept or gone. Its lander still launches. With no worktree the wait says to push by hand and close the card. origin's main is read as the clone last saw it, with no fetch.
- **A card whose land is running reads running even with its worktree already removed**, as the close after the cleanup can take a while.

Amends [a land step reads landable's skips](2026-11-14-0031-a-land-step-reads-landables-skips.md): the skip for a running land goes ahead of worktree-gone.

## Consequences

- A land killed between the cleanup and the card's close leaves main pushed and the card open, reading worktree-gone; that close is by hand.
- A repo whose origin refuses the push keeps its cards open until origin takes it, where they used to read done.
