# A reopen saves what a close kept on a branch of its own

A close keeps the board's own worktree while it holds uncommitted edits or commits no push took. On a board that isn't local, the next pull resets that worktree to origin's branch, so a reopen wiped what the close kept. A reopen of a board whose kept worktree was gone from disk lost its commits too, by making the worktree again on the same branch.

Before either can happen, a reopen commits what nothing else holds to a branch in the board's copy of the repo, `kickflip/kept/<route>/<commit>-<tree>`: the unpushed commits, and on top of them the changed and new files, but for those git ignores and the board's permissions file. The worktree and its index stay as they are. The same work saved twice takes the same branch. A work that can't be saved refuses the reopen. The page's line after the reopen names the branch, and so does hub.log. A delete refuses while such a branch holds commits found nowhere else, as it does for a builder's, and removes it once it holds none.

A local board is left alone while its worktree is there: its pull keeps uncommitted edits and moves no branch off a commit.

Considered: holding the pull while the worktree holds what the close kept. That needs a mark saying which edits are the close's, since a pull resets any other edit by design, and it stops the board's updates until somebody acts. A `git stash` is shared by every worktree of the copy, so another could take it.

Amends [a close keeps a board's own worktree that holds uncommitted edits](2026-12-31-1207-a-close-keeps-a-boards-own-worktree-that-holds-uncommitted-edits.md) and [a closed board can be deleted](2026-11-18-2300-a-closed-board-can-be-deleted.md).
