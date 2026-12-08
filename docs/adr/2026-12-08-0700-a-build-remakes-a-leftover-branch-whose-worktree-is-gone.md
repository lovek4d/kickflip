# A build remakes a leftover branch whose worktree is gone instead of refusing

A build was refused with "branch T-N already exists" because a worktree made under a scratch HOME had leaked its branch into the real repo, and its worktree folder was gone. [A build remakes a leftover worktree that holds no work](2026-11-03-1653-a-build-remakes-a-leftover-worktree-that-holds-no-work.md) covered a worktree at the path, not a branch left alone.

- **Prune first.** `makeWorktree` runs `git worktree prune`, so a worktree whose folder is gone no longer holds its branch.
- **No commits, no worktree: remade.** A branch with no commits past the base the build branches from and no worktree is deleted and made again from the current base.
- **In use or holding commits: refused, named.** A branch still checked out in a worktree refuses with that worktree's path; one holding commits refuses with their count.
- **Nesting stays refused.** A branch whose name is a prefix of the new one, or the reverse, is a different branch and still refuses.

Considered:
- remaking whatever the branch holds: it would lose commits no land has taken.
