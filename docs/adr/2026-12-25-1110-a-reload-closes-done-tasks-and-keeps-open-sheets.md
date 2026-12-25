# A reload closes Done tasks and keeps open sheets

"tasks in the done lane should still collapse on reload. only active tasks stay open. also sheets should stay open
through reload as well" (owner, 12/24, lovek4d/kickflip#2052). Amends
[A reload keeps the open cards and the place](2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md), which kept
every open card and left the sheets out. Where the place is kept, and which loads read it, stay as they are there.

- **Done closes.** Of the open cards a reload brings back, one in Done closes: as the saved copy paints, and again as the
  first load lands, so one that reached Done meanwhile closes too. A Done card opened between the two stays open. One the
  board no longer holds stays closed, so nothing is fetched back from the archive.
- **The place still holds on a closed Done card.** Read so far down that closing it leaves none of it on screen, it goes
  to the screen's top.
- **Sheets come back** through the way a switch of boards uses
  ([A board keeps its open sheets while another shows](2026-11-19-1100-a-board-keeps-its-open-sheets-while-another-shows.md)):
  in stack order, one whose subject has gone staying shut, one that opened by itself still giving way to the next. What a
  sheet saves is therefore JSON.
- **A reader page comes back where it was read**, on a switch of boards too: following its end, else at its scroll, with its
  view, Source and Activity lane, which decide its length. A visual runs in an opaque origin
  ([Previews run in a sandboxed opaque origin](2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md)), so it sends
  its scroll by message, and the reader sends it back there once it has loaded. A prototype's take scrolls in a stage
  framed inside its viewer, and starts at its top.
- **Board Settings stays on top.** Its address opens it before the board loads, so the kept sheets open beneath it.
- **New task's draft** may be newer on the server than in the saved copy the box first drew from, so the first load
  corrects a box that has the focus but hasn't been typed in.

A switch of boards still keeps open Done cards as they were, as does coming back to a page that was only hidden: neither
is a reload.
