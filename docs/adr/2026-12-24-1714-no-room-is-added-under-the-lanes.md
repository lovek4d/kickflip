# No room is added under the lanes

The owner: "there should never be empty space, if the task can't be scrolled to the top of the page just get it as high as possible without adding space." [A task link always lands its task at the top](2026-12-24-0326-a-task-link-always-lands-its-task-at-the-top.md) gave `#lanes` about a screen of bottom padding so the last tasks could reach the top. It was always there, so a search from down the board, which shortens the lanes, left the page in the empty screen at its end.

- **No added space.** The padding is gone, and nothing adds room for a landing. `main`'s own bottom padding, which clears the phone's bar and the + button, stays.
- **A link lands as high as the page goes.** A task near the end stops short of the top. Until the owner scrolls or presses, the landing is aligned again after a repaint or a size change (app-core.js `hold`), so it rises to the top as the page grows below it, such as by its own thread arriving after the landing.
- **A search shows its results from the first.** Each change of its words puts the board's scroll at its top: the page's on a phone, the column's on a desktop.

Amended by [a send still trying after 15 seconds is named in a banner over the board](2026-12-26-1300-a-send-still-trying-after-15-seconds-is-named-in-a-banner.md): a board too short to scroll takes room below while that banner's room lasts.

Amended by [one order says what the board holds, and the end of a search follows it](2026-12-26-0612-one-order-says-what-the-board-holds.md): ending a search went to the top too, and now keeps the task the board holds where it is.
