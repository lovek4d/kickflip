# Notes, prototypes and visuals open only in the board's sheet

A task's notes had two homes: the reader sheet over the board, and a Notes page of their own, which a link from a push, another page or a cold load opened. A prototype, a visual and a joined site's page each carried an "Open alone ↗" link, which loaded the page with no app around it (`?alone=1`). The owner: "Prototypes too, just drop the concept for now and simplify".

- **A notes link opens the sheet.** `shell.js go` takes a `notes.html?item=<key>` URL as it takes a question's or a card page's: it shows the board at the board's URL and asks it to open the notes (`app-reader.js focusNotes`). `plan.html?item=` still redirects there. The task's card opens under its notes, so closing the sheet leaves the card, and on its own board the link adds no history entry. A notes link that names no task shows the board.
- **No page opens alone.** The link is gone from the reader sheet's header and the frame view's. The hub (`hub/shell.mjs pageOf`) and its worker (`hub/sw.js`) no longer read `?alone=1`, so an old link with it opens in the app like any other. A joined site's page still opens in its frame.
- **Out of reach.** The sheet draws a task's notes from the board's saved copy. For a task that copy lacks, such as an older Done card, it shows the notes' last answer on this device under the copy line, or with none the landing for why, and keeps asking for a while. These were the Notes page's. It saves each answer under the same URL, so copies the page saved still show.
- **Looks.** The sheet's notes took over the page's indent of a nested list and the padding and rules of a table, which the sheet had lacked.

Like a question's link, a notes link asks the board for its sheet for about five seconds while the board loads. A board that takes longer still opens the card, whose Notes link is one tap away.

Amends [one app for the whole hub](2026-10-29-2005-one-app-for-the-whole-hub.md), [prototypes and visuals open in the reader sheet](2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md), [a builder's log and a card's notes open in a sheet over the board](2026-11-04-2345-a-builders-log-and-notes-open-in-a-sheet.md), [notes ride the board's sync](2026-11-15-1200-notes-ride-the-boards-sync.md), [served pages open from the worker's copy](2026-11-17-1900-served-pages-open-from-the-workers-copy.md) and [back follows the page tree](2026-10-30-1125-back-follows-the-page-tree.md).

Considered: keeping Open alone for prototypes only; the owner dropped it with the rest.
