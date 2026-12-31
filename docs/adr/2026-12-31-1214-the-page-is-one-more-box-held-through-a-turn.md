# The page is one more box held through a turn

lovek4d/kickflip#2265. Amends [a turned phone keeps the line being read](2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md).

## Context

The owner: "Rotating to landscape and back should retain the scroll position the same way as the board changing or reload".

The hub page, with Hub settings over it, scrolls the page itself. The board's lanes, an open sheet's body and the sidebar's list held their lines through a turn, and nothing held the page's. The hub page draws itself anew at each answer, every 15 s and after a save, so the words a place was recorded by are soon gone from the document.

## Decision

- **The page is one of the scrolled boxes** (`ui-turn.js`) wherever no board is shown. While one is, the page's scroll is `app-core.js`'s, and `ui-turn.js` keeps no place for it.
- **Its view starts below the header where that is stuck to the top,** as on a wide screen. On a phone upright the header is the bar at the foot, and the view starts at the screen's top, as the board's does.
- **A page at its top stays at its top.** A page with no place recorded is at its top.
- **A sheet over the page is not the page.** A touch or a text box in one leaves the page's place as it is.
- **A box drawn anew has its place read again** (`MutationObserver`), once the page is still. A box a turn holds is left alone, and one a turn has put back is read again only once its line is gone.

## Consequences

- A turn within 400 ms of a redraw that moved the line goes by the place recorded before it, and holds nothing if that line's words are gone.
- A box redrawn over and over, such as a ticking count, is read again each time it has been still for 400 ms.

## Considered

- Naming the hub page's rows, as a thread's messages are named, to find a line again after a redraw: each new row would need a name, and a row's words change too.
- A holder of its own for the page: the same record, the same put-back and the same touches as a box's, written twice.
