# A ticket line names its source and links its issue, and no status line ends in a period

The ticket lines a card's thread shows (Created ticket, Assigned, Moved, Left, Commented on, Closed and the Couldn't lines) report what happened to the card's ticket on GitHub or Linear. Their ticket was plain text, so the thread's ref linking made `#1243` a link to the kickflip card, and a GitHub ticket's own number read as a link back to the card it was on.

**A ticket line says where it happened.** Each ends with its source, "Closed #1243 on GitHub", "Moved ENG-12 to In Progress on Linear" (`board/hub-lines.mjs`), from the `source` its inputs carry.

**A ticket line links its ticket to its issue, and only these lines do.** `board/tickets.mjs` `ticketInputs` gives each line its ticket, source and issue url; `appendStatus` keeps the url on the line as `ticket {id, url}`, and the thread draws that id as a link to the issue. A GitHub board with no repo has no url, so its lines read as plain text with the ticket linking to the card as any ref does. Every other mention of a ref, in any thread, links to the kickflip card as before. A Created ticket line written before this keeps no url and still names its card.

**No status line ends in a period.** Every kind in `HUB_LINES` reads without one, and `hub-lines.test.mjs` refuses a trailing period at any kind's longest words. A line's inner sentences keep theirs.

## Considered

- **A flag marking a line upstream.** Rejected: every ticket line is upstream, so it would always be on; the source names the place.
- **Link a card's own ref upstream in every thread.** Rejected by the owner: across work items a ref always links to the kickflip card.
