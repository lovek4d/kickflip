---
status: accepted
---

# The board stays still behind an open sheet at every width

This supersedes [the page scrolls behind a modal from 900px](2026-11-01-1842-the-page-scrolls-behind-a-modal-from-900px.md).

[The page scrolls behind a modal from 900px](2026-11-01-1842-the-page-scrolls-behind-a-modal-from-900px.md) let the page scroll behind a modal from 900px. On a board that stopped being true: from 900px the board scrolls inside its own column, the dialog sits outside it, and a wheel over the dimmed area reaches a window with nothing to scroll. The owner settled it: the board stays still behind a sheet, at every width.

- `html:has(dialog:modal) { overflow: hidden; }` holds at every width (`board/public/sheets.css`), so a view whose window scrolls, such as the Hub page, stays still behind a sheet too (`board/sheet-scroll-stays.test.mjs`).
- The Hub page scrolls with the window, so hiding a classic scrollbar widened it by the scrollbar's width as a sheet opened (measured: 1265px to 1280px). `html:has(.view-hub)` keeps its scrollbar gutter reserved, so the page stays where it was.
- A wheel on a modal's own scroll area stays inside it through `overscroll-behavior: contain` on `.sheet` and the sheets' scrollers, so a scroll that starts there never reaches the page.
- An iPhone keeps the page scrollable while its keyboard is up, whatever `overflow` or `overscroll-behavior` say (WebKit bug 240860), so New task's text box passed a finger's drag to the board. No style rule fixes it, and `overscroll-behavior` on the text box didn't. The shared sheet's touch handler (`move` in `board/public/ui-sheet.js`) cancels, on a modal sheet, every one-finger move that nothing in the sheet can scroll: no scroller between the finger and the sheet has room in the move's direction. A long text, a sheet taller than the screen and a sideways scroller keep the moves they can scroll; a pinch and a sheet in the desktop pane are left alone. The swipe down to close works as before. `board/sheet-touch-stays.test.mjs` drags real touches with the html lock and `overscroll-behavior` turned off, as the iPhone has them with the keyboard up.
- The phone lock covers the sidebar drawer too: below 900px, `html:has(.sidebar.open)` holds the page still and the drawer's cover takes no touch pan (`board/public/sidebar.css`, `board/sidebar-holds-board.test.mjs`). From 900px the sidebar is a rail beside the board and nothing locks.
- A card opened in the right pane from 900px is not modal, so the board beside it keeps scrolling.
- `fitSheet` no longer remembers or restores a scroll position; the page scroll is never moved while a sheet is open.
- `interactive-widget=resizes-content` (WebKit 318324@main, not yet in Safari) is the fix to revisit for the phone keyboard.
