# Nothing we open puts a fixed box at the top edge of a phone

lovek4d/kickflip#2075. Amends [each layer of a stack dims what is beneath it](2026-12-21-0616-each-layer-of-a-stack-dims-what-is-beneath-it.md): each layer still dims, but no longer by its own backdrop.

Amended by [the hub stays at the sidebar's top, over Pages, the boards and New](2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md): the sidebar's top stays put as a plain box over its own scrolling list, which keeps to this rule.

## Context

iPhone Safari blurs the page under the clock. While the board menu, a sheet, a confirm or the drawer was open, it drew a flat strip there instead. The owner: "Always blur, as long as it's consistent".

Safari hit-tests one point, 4px under the middle of the screen's top edge (WebKit's [`LocalFrameView::fixedContainerEdges`](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/LocalFrameView.cpp)). When it finds a fixed or sticky box there, or an element with a drawn `::backdrop`, even a transparent one ([bug 300965](https://bugs.webkit.org/show_bug.cgi?id=300965)), it takes that for a fixed header and swaps the blur for a flat colour. Everything we opened put one there: a popover's and a dialog's `::backdrop`, the drawer's scrim, the drawer itself and the image viewer.

## Decision

On a phone, nothing we open has a fixed or sticky box, or a drawn `::backdrop`, at the top edge.

- **A popup draws no `::backdrop`.** `popup.js` hears a tap outside on the document.
- **The page's dim is part of the page.** `html::after` covers the whole page and scrolls with it, at every width. `dimPage` (`board/public/ui-sheet.js`) sets how dark from the `--dim` of each open modal and how far it is pulled down, so a new kind of modal needs only its `--dim`. The modals beneath the top one are above that cover, in the browser's top layer, so each is darkened by a brightness filter of the same strength.
- **The page's own ground darkens too.** At the top of a page Safari fills the strip under the clock with the body's background colour, past where any cover reaches, so that colour follows the dim. A plain gradient over it paints the body itself in its usual colour, or it would darken twice.
- **A dialog's `::backdrop` stays, transparent, from 8px down.** It takes the taps and drags outside the dialog, as before. A click in the 8px above it is passed to the top modal.
- **The drawer and the image viewer are placed in the page** where it is scrolled to, not fixed. The page is locked while either is open. A shadow carries the drawer's colour up under the clock.

A sheet itself stays fixed: it starts at least 12px down, below the point Safari tests.

## Rejected

- **A filter on `html`** dims the page and keeps the blur, but the drawer is part of the page and would darken with it.
- **A sheet's own huge shadow as the dim** makes a layer several screens large, repainted on every frame of a fade.
- **A fixed cover taller than the screen**, which WebKit's code skips as too large, rests on a size limit that could change.

## Consequences

- `board/page-dim.test.mjs` opens each kind and fails if a fixed box or a drawn `::backdrop` covers that point.
- This follows WebKit's present rule, read in its source and seen in the iOS 26.0 simulator and in WebKit 26.4 on a Mac. A later Safari may test the edge another way.
- The image viewer's dark ground now fades in and lightens as the image is pulled down, as a sheet's dim does.
