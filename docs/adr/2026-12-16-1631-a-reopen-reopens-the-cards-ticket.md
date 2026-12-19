# A Reopen reopens the card's ticket

Amended by [every lane move but into Done and out of Todo is the orchestrator's](2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md): the orchestrator's `item reopen` reopens the ticket the same way.

The owner's Reopen on a Done card left its GitHub or Linear ticket closed, so the hub's next poll read the board's own
close as one made upstream and posted "closed upstream; this task was already started" (2 of 3 reopens since 12/01).
Asked on lovek4d/kickflip#1688, the owner picked: the Reopen reopens the ticket in the same command.

Amends [a ticket moves when it is yours](2026-11-19-1430-a-ticket-moves-when-it-is-yours-and-says-so-in-its-thread.md),
whose "a reopened task leaves its issue closed" no longer holds.

## Decision

- **The owner's Reopen reopens the ticket** (`tickets/tickets.mjs` reopenTicket, from `board/task-ticket.mjs`): GitHub's
  `issue reopen`; on Linear the team's review state, matching the In Review lane the card goes to, else its started
  state, else its first unstarted one. A card's move still never reopens a closed ticket.
- **Someone else's ticket is left**, with the `ticket-left` line, unless kickflip made it or the card was pulled from it
  (a pulled card's won't-do closes its issue whoever holds it).
- **A failure leaves the card reopened**, with a `ticket-failed` line, and is kept as `ticket_retry: reopen` for the
  hub's poll, as [any failed ticket move is](2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md).
  A card back in Done drops it.
- **The PR poll leaves a reopened card's ticket open.** Its merged PRs no longer count as closing its ticket; it closes
  when the card is Done again.
- **The PR poll leaves a reopened card's lane to the owner too** (`hub/github.mjs` `recordOnCard`, from the card's
  stored `reopened_at`). It still records the PR's comments; its merged PRs no longer move the card back to Done.
