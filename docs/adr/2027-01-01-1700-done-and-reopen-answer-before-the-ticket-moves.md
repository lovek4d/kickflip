# Done and Reopen answer before the ticket moves

A Done's request closed the task's ticket on GitHub or Linear before it answered and before its event was recorded, so
the tap read sending… and the orchestrator heard of it seconds after the board had moved the task (a median of 2.4 s and
up to 9.2 s over 120 taps). The owner said yes to the simpler plan on 2026-12-31: save that the move is owed, and answer.

Amends [a failed ticket move is retried on the hub's poll](2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md)
and [a land closes its task before it cleans up](2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md).

## Decision

- **The write that moves the task stores the move as owed** (`ticket_retry`), for a Done and for every reopen: the
  owner's and the orchestrator's Reopen, a restart of a Done task and an undone Done. `ticket_unsaid` goes with it.
- **One mechanism makes it**, `retryTicketMove` (`board/task-ticket.mjs`), right after the write and again on the hub's
  check. There is no separate first try and no second queue.
- **A board server's request doesn't wait for it** (`board/ticket-behind.mjs`, set up by `server-work.mjs`), and a
  stopping server waits for it as it does for other work. A command's own process and the hub do wait, since the process
  mustn't end before the try.
- **One try at a time for a task**, by a claim (`shared/launch-claim.mjs`) that the board's server and the hub both
  respect. Whoever holds it goes on to a move stored while it tried, and clears only the move it tried, so a Reopen
  tapped while a close is in flight leaves the ticket open.
- **A start's or handover's move leaves an owed reopen**, since such a move never reopens a ticket.
- **An owed reopen isn't dropped for a task stored in Done**, as an undone Done can leave it there. A later close stores
  its own move over it, and a close made upstream drops it.
- **A failure writes one red line**, the first time. The next success writes its usual line.
- **A task whose ticket's move is owed isn't archived**, as the retry walks only the tasks on the board.

## Considered

- **A mark on the card while a ticket is still open**, with its reason and a count of tries. The owner took the simpler
  plan instead.
- **A separate first try inside the tap, with the hub's as a fallback.** Two paths to the same move.
- **A file lock that a second try waits on.** The hub's check would stand behind a slow close; a claim lets it pass.

## Consequences

- A tap's thread shows the ticket's line after the tap's own, once the tracker answers.
- A restart that is refused after its move was written may already have reopened the ticket, if the hub's check ran in
  between.
