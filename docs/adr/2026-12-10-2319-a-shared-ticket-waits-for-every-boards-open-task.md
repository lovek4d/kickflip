# A shared ticket waits for every board's open task

Status: accepted

A ticket can be carried by tasks on more than one board: a Linear issue two boards' tasks both link, or a GitHub issue
two boards over one repo both name. A task's close moves its ticket to Done unless another open task carries it
(`board/cards.mjs` changeItem's keepsTicket). That check read only the closing task's own board, so the first board's
merge closed the ticket while the other board's task was still open. The hub's PR poll (`tickets/tickets.mjs`
followPRs) weighs every board's cards, but a merge closes its card, and with it the ticket, before the poll weighs it.

- `board/shared-ticket.mjs` sharedOpen reads the closing task's board and then every board the hub's manifest lists
  (`hub/boards.mjs` listBoards) for an open card on the same ticket. On its own board the same ticket string is the same
  ticket, as before. On another board it is the same issue when its badge url (`tickets/tickets.mjs` ticketBadge) is
  the same: one Linear workspace's issue, or one repo's issue. Another workspace's `ENG-60`, or another repo's `#60`,
  is another issue and holds nothing.
- A card is open as its board draws it (`board/snapshot.mjs` builtCards, not finished), on every board.
- Waves boards read the same item files, so the closing card is told from the rest by its item file and id, not its
  key.
- Each board is read only when the close has a ticket and the earlier holds (an owner step, a release, a PR closed
  unmerged) didn't keep it: a close with a ticket reads every board's cards once.
