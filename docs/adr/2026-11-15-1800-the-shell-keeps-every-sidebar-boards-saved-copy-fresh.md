# The shell keeps every sidebar board's saved copy fresh

Amended by [The board draws first, and the sync fills in the rest](2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md): on app open the other boards sync once the board on screen has all of its own, and a whole board takes two `GET /api/sync` answers.

Amended by [The device saves only what changed](2026-12-31-1640-the-device-saves-only-what-changed.md): a sync that finds the copy replaced while it fetched leaves it only where that copy is no older, checked as it saves.

A board's saved copy (docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md) was written only by that board's own page, so a board the owner hadn't opened lately painted old, and a copy saved under an earlier build read as none after a hub update. The shell already holds the hub's one stream, which signals every board's changes, so it keeps the copies (#817, part B of #705).

- **When.** On app open for each sidebar board, and on that board's `change` event from `/_hub/stream`, at most once a minute per board (`shell.js keepFresh`). A change inside the minute is dropped: the next change, or opening the board, catches up by `?since` anyway.
- **What.** `BoardUI.syncCopy` (`ui-snapshot.js`) asks `api/board?since=<copy's number>` and applies the patch with its threads and notes to the copy, as the board page does. With no copy, or one of another shape ([a saved copy is keyed on its shape's number](2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md)), it loads the whole board, every card's thread and `api/notes?all=1`. So an update that changes the shape refetches the copies in the background the next time the shell opens.
- **Not the board on screen.** A board the shell shows, or keeps mounted beside Waiting on you on a phone, saves its own copy. A sync that finds the copy replaced while it fetched, which only that page does, saves nothing.
- **`copyVersion`.** After a save the shell writes the board's `site:<route>:copyVersion`, since `app.html`'s boot asks `?since` that number and the page applies the patch to the copy it paints.
- A failed sync leaves the copy as it was.

## The hub page and its settings

The hub page and its settings paint from a saved copy too (`HubKit.live`), which an update that changes their shape turns into none, so after one they opened empty until the first answer. On app open, before the boards, the shell also fetches `/_hub/api/hub` and `/_hub/api/settings` and saves each as `{shape, data}` under its URL (`BoardUI.pageCopy.refill`, the shape `pageCopy.saveAnswer` makes for it and `HubKit.live` too).

- Only a copy that is missing or of another shape is refilled, once per app open, and not while the hub page is on screen, which saves its own.
- The copy is checked again at the save: a newer answer saved in this shape while this one was out stays.
- A failed fetch leaves the copy as it was.
- Opening the app straight onto the hub page after an update still waits for its first answer, since nothing has refilled yet.
