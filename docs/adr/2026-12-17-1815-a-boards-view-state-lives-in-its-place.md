# A board's view state lives in its place

Amended by [the app makes no browser history](2026-12-30-1900-the-app-makes-no-browser-history.md): no Back or forward reaches a board inside the app, so only a switch and a reload return to one.

Switching to another board unmounts the one left, and whatever a part held in its own variables went with it: the search,
a tag's banner, a Linked chain, Done's extra rows and most open sheets. Only the parts that had registered with `B.keep`
came back, so each new piece of view state was lost until someone noticed.

**The rule: a board's view state lives in its place, and a switch never resets it.** View state is whatever the owner set
on the board that its server doesn't hold. A part that holds some registers it with `B.keep` and seeds it from `B.place`
(app.js); a sheet registers with `B.keepSheet` (app-core.js). Only the owner's own action or a reload ends it, the
reload not ending what it keeps. A new piece
of view state comes with a test that leaves the board and returns.

- **Search, tag and Linked chain** come back with their bar or banner, and the archive's matches with them. A search left
  before its first matches came asks for them again.
- **Open cards** come back open ([Open cards live only in the page](2026-12-21-0123-open-cards-live-only-in-the-page.md)).
- **Done** keeps its Show more taps and the archive pages loaded, and an open card stays shown past the cap. The right
  pane's Done today rows and the open Auto Review PRs are kept too.
- **Folds** are remembered page-wide (ui.js `openFolds`, [A fold opens and closes in one step](2026-12-30-2155-a-fold-opens-and-closes-in-one-step.md)), now by board, so one board's fold never opens another's. A lane
  is left out: its open state is the board's stored `lanes`, and a repaint reads it from the markup.
- **Every sheet** of the board's own markup reopens, in stack order, as in
  [A board keeps its open sheets while another shows](2026-11-19-1100-a-board-keeps-its-open-sheets-while-another-shows.md).
  One whose subject has gone stays shut: Block's card blocked, done or gone, or main up again.
  The image lightbox isn't in the sheet stack and isn't kept.
- **Back and forward** to a board the page kept return to it as it was left, even when its address names a card: they ask
  nothing about the filter and don't scroll to the card. A fresh link, from a tap or a notification, still opens and lands
  on its card, and asks to reset the filters when they hide it. The shell tells the two apart by how the view was reached.

A reload still starts fresh, but for what the board stores (lanes) and what
[A reload keeps the open cards and the place](2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md) and
[A reload closes Done tasks and keeps open sheets](2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md) name.

Storing the place in localStorage was rejected: a reload is the owner's way to start fresh, and a tab opened later would
inherit another's search.
