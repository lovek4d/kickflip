# Every task name on a page goes through the link seam

A card is written about by its id before it has a ticket, and keeps that id in the stored words for good. `linkText` in `board/public/ui-links.js` reads such a word as the card's number now, with its lane ring, but many places drew stored text through `esc` and so showed the old id: the choices of an open question stood under a subtitle that read right. Extends [Every task reference links and shows its lane ring](2026-11-13-1120-every-task-reference-links-and-shows-its-lane-ring.md).

- **One reader, three forms.** `ui-links.js` reads text once, into parts (`partsOf`), and draws them three ways:
  - `linkText`: each name a link, for text that stands on its own;
  - `refText`: the same number and ring with no link, for text inside a button, a label, a summary or another link. The span carries the card's key (`data-task`), so `ringKeys` watches it as it does a link and the ring follows the card;
  - `refWords`: plain words, for a tooltip, an aria label or a confirm.
- **A control keeps its shape.** A question's option, a card's title and a Resolved row are each one tap, so a name in them takes `refText` rather than a link that would take the tap.
- **A live status line links its names.** The board recounts a line's words in place, as text. `countedText` draws the words up to the last name once, as `linkText` does, and gives the recount only what follows. A line that is itself one link, as a failed release's is to its run, takes `refText`'s form instead.
- **The server sends the archived cards' numbers.** The page holds no archived card, so it could not read one's id. `snapshot.mjs` `offBoardRefs`, which did this for an open question's own words, now reads every text of the cards, their threads, the questions and the asks, and the board carries the result as `offBoard`. `linkContext` adds each by its id, with the done ring. Only cards some text names are sent, never the archive. Superseded: [the board sends every archived task's name](2026-12-24-2328-the-board-sends-every-archived-tasks-name.md), and searches no text.
- **A whole key reads too.** `w/T-12` reads as that card's number from any board file, where a bare id reads only from its own.
- **The search matches what is shown.** The board search, and the Related to and Blocked by searches, match a title or a New ask on its words as drawn and as stored (`searchText`), so the number a title shows finds it and is marked, and an old id still finds it. `done-archive.mjs` does the same for the archive's titles.
- **What stays as written.** A fault's output, a script, a tool's command and its arguments, the words a recommended reply would send, and git's own errors: each is a copy of something else.

`board/task-names.test.mjs` draws each place from a fixture whose every text names live and archived cards with numbers, and reads the page's files for a stored prose field passed to `esc`, so a place added past the seam fails there until it takes one of the three forms or is listed with why its words name no task. `board/task-names-page.test.mjs` does the same on the real page in Chrome.

Considered:
- rewriting the stored words when a card takes its ticket: the thread and the questions are records of what was said, and a later change of ticket would need it again;
- swapping the ids in the server's answer: the page would have the number and no card to ring or open;
- replacing ids over the finished page: it would reach into scripts, outputs and boxes being typed in.
