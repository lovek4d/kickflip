# A land closes its task before it cleans up

A land pushed main, removed its worktree, branch and `refs/kickflip/tested/<branch>`, and only then closed its card. A land killed between the two left the card open with nothing tying it to its landed commit, so it read "Its worktree is gone, so no lander can start" though its work had landed. A land killed inside the ticket's close on GitHub (which can take minutes, and a builder's `builder done` can be stopped at 10) left the card Done with its ticket open and no retry, as the retry was written only once the close had failed.

A push and a GitHub call can't be one step with a file write. The order can be safe without that: each half of a land already has something that resumes it, and the two meet at the item write.

## Decision

- **The order is test, fast-forward, push, the card's item write, then the cleanup.** `worktree.mjs landPrepared` ends after the push. Killed before the item write, a land leaves the worktree, branch and tested ref, and the card's next finish takes it up ([a land pushes before it cleans up](2026-12-02-1100-a-land-pushes-before-it-cleans-up.md)). Killed after it, the card is Done and the hub's daily sweep removes the worktree.
- **One remover.** `removeClosedWorktree` removes a landed worktree as it does any closed card's, and deletes the tested ref with it. The card's close (`runs.mjs removeCardWorktrees`) takes the worktree that landed (`landedTree`) even while the card's launched run lives, since a builder that runs its own `builder done` is that run; the card's other worktrees still stay for it. A land with no site, or with `--dir`, removes its worktree itself after its close. A land works in its worktree only until its tests end, before the fast-forward.
- **A worktree that can't be removed leaves a Done card** with a `worktree-kept` line, where it used to refuse the finish.
- **A close's item write names the ticket move it owes** (`ticket_retry`), and a move that went through, or needed nothing, clears it. The move itself goes last in `cards.mjs changeItem`, after the builder records, the worktrees and the dependents, so a process killed inside it leaves only the ticket, which the hub's poll closes ([a failed ticket move is retried on the hub's poll](2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md)).
- **An unpushed land has no words of its own for a gone worktree, and `landable` reads worktree-gone, then asking, then running**, since a land never leaves an open card without its worktree.

A durable record of the land in progress, read by one finisher, would also cover the ticket's comment and the release's ship. It is the most code, and adds another place that holds land state beside the item, the tested ref, landers.json, the landing marker and `ticket_retry`.

Amends [a closed task's worktree goes, and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md): the worktree whose land closes the card doesn't wait for the card's launched run.

## Consequences

- Not covered: a kill between the item write and the end of the close's local steps can lose the closing line or the lines and wakes of the tasks the close frees; one before the ticket's comment loses the comment; one before a release ships leaves the card reading publishing with no tag.
- While a ticket's close is under way the hub's poll may make the same move. Closing a closed ticket does nothing; when both read it open at once the thread gets two closed lines.
- A removal killed between git's worktree and branch steps leaves the branch and tested ref, which the sweep doesn't look for.
