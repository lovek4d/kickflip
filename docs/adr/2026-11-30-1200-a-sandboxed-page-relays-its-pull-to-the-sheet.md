---
status: accepted
---

# A sandboxed page relays its pull to the sheet

[A sheet's swipe also listens inside its frames](2026-11-17-2359-a-sheets-swipe-also-listens-inside-its-frames.md) put the sheet's touch listeners in a frame's own document. The next day [previews run in a sandboxed opaque origin](2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md) made a visual's frame an opaque origin, so `frame.contentDocument` is null and the sheet could no longer listen there. That change did not mention it, and a visual's sheet has dragged by its head only since. Notes and questions have no frame and kept the pull.

The page in the frame now does the work. `pull-relay.js`, inlined ahead of `preview-frame.js` in every served preview page and loaded by the prototype stage, cancels a touchmove down that starts with the page and every scroller under the finger at their top, and posts `{kickflip: 'pull', type, x, y}` for the start, moves and end, with screen coordinates. Cancelling there is what keeps iOS from handing the pan to the frame ([a sheet's drag claims the touch on its first move down](2026-11-22-1400-a-sheets-drag-claims-the-touch-on-its-first-move-down.md)). A page scrolled down, or a move up or sideways, keeps its own scroll and taps.

`swipeToDismiss` takes a posted pull only when `event.source` is the window of an iframe inside the sheet, and feeds it through the same start, move and end as a touch on the sheet, so the verdict and the spring-back are one.

A prototype take's stage frame posts to the viewer (`prototype.html`), which passes the message on to its own parent, the sheet. A served round's page is another origin and sends nothing, so it stays head-only.
