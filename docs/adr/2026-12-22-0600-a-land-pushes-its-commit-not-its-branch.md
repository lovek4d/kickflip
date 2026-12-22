# A land pushes its commit, not its branch

A land fast-forwards the board's branch to the tested commit, then pushes. The hub's pull resets a clone's branch to origin's ([a kickflip clone is reset to origin on every poll and refresh](2026-11-09-1620-a-kickflip-clone-is-reset-to-origin-on-every-poll-and-refresh.md)) and takes no lock a land holds. A reset between the two left a push of the branch with nothing to send: it succeeded, and the task closed with its work on no branch.

## Decision

- **The land pushes the landed commit by its id** (`finish.mjs pushBase`), so what the branch names by then doesn't matter. Origin having moved refuses the push, as it did.
- **A refused push stands when origin's base holds the commit already.** A later land's push can take a kept land's commit along, and pushing the older commit is then refused.
- **No lock is shared with the pull**, which would then wait through a land's push.
