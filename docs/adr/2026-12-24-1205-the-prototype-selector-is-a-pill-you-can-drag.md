# The prototype selector is a pill you can drag

Status: accepted (lovek4d/kickflip#1989). Supersedes [on a phone the prototype viewer's bar is a full-width footer](2026-11-10-1000-phone-prototype-bar-is-a-footer.md) and [the prototype viewer's Picked button sends a note for the pick](2026-12-04-1423-the-prototype-viewers-picked-button-sends-a-note-for-the-pick.md). Supersedes in part [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md) (what a tap on the heart does), [prototypes have their own button and a full-bleed viewer](2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md) (the pager) and [a prototype shows the product, and picking is a layer on top](2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md) (what one take shows).

Amended by [only the pill changes which prototype you see](2026-12-31-1531-only-the-pill-changes-which-prototype-you-see.md): only a tap on a letter switches; ←/→ and a swipe are the design's own.

The selector was a solid dark strip across the bottom in both themes. It showed one name at a time between ‹ and ›, said nothing of how many takes there were, held an always-open note box and took the bottom of the page from the design. A tap on the heart left the design. The owner asked for "something more modern and sleek" and settled the design over three prototype rounds.

## Decision

- **A floating pill** over the design, which now has the whole page: the current take's name, whole, over a letter per take, with a highlight that slides to the current one. A tap on a letter, ←/→ or a swipe on the design switches. The pill follows the page's light or dark theme and is nearly opaque, so its letters read over any design.
- **The whole pill drags**, by any part of it, anywhere the owner can see of the page, clear of the edges and the safe areas. A drag never counts as a tap on what it started on, and a tap never moves the pill. Its place is its centre's share of the width and its bottom edge's distance from the nearer of the page's top and bottom, so it survives a turn or a resize; it lasts until the page closes.
- **It is one card, always the same way up** (lovek4d/kickflip#2024): the name above, the letters below, wherever it sits. A name that wraps grows the pill upward, so the letters stay under the finger, and moves it down only where there is no room above. At first the name went under the letters in the page's top half, for the same reason; the owner: "it should always be the same orientation. Don't ever move the text to the bottom".
- **It is always whole in the visible screen** (lovek4d/kickflip#2024): on load, while dragged, and through a turn, a zoom, the browser's bar and the keyboard. What is visible is this page, cut by each frame and box around it and by the outermost page's visual viewport. A pill that no longer fits there moves in just far enough, and goes back to where it was put once there is room. The reader sheet's own slide, opening or swiped, doesn't count, so the pill rides with it.
- **The pill paints first, whole, then the design** (lovek4d/kickflip#2024). The question, its pick, note and lock, and the card's rounds come from the board's page around the viewer, live, through one object that page puts on the frame before its page loads (`BoardUI.pillBoard`). The draft is that page's one copy, so the pill and the questions sheet never hold two. The design's frame joins the page once the pill has painted. It gets none of this: the stage is a sandboxed document that reads nothing of the board's.
- **The heart only likes.** A tap fills it and a second clears it; nothing else opens, moves or changes. A small heart marks the liked take's letter while another shows.
- **The note opens only from the pencil**, on the side of the pill with room, and above a phone's keyboard. The pencil fills with the heart's blue while the note has words, and never for a like.
- **The check, right of the pencil, goes back to the question**, with the like and the note in it unsent; the question's Send sends them. It never fills or takes a colour, since it says nothing is chosen or sent. ⌘/Ctrl+Enter in the note, or Enter with a keyboard, does the same.
- **Both are saved as they change**, in the question's draft the questions sheet shares, and once more as the page hides or leaves, in a request that outlives it, so leaving by the ✕ loses nothing.
- **A sent question only shows** what was sent: its like and its note, read-only, and the check. The questions sheet already read a sent question so.
- **One take has no name or letters**, only the three tools. With no question either, a shown prototype, there is nothing to hold and no pill; the sheet's header names the page.

## Consequences

- The pill can cover a design's own bottom buttons, since a real design can't be padded to clear it: the owner drags it away.
- The design is a frame, so its taps reach the viewer only as focus leaving it. That is how a tap on the design closes the note.
- The frame also takes a mouse move that leaves the pill, even one the page captured with `setPointerCapture`: Chrome starts the capture only at the next move the page itself gets, so a drag whose first move was already past the pill was lost. While the mouse is on the pill or holds it, the pill's own full-page layer covers the design (lovek4d/kickflip#2008). A touch needs none of this: its moves stay with what it started on.
- A page framed in the reader sheet reads the keyboard from the outermost page's visual viewport, the only one that knows of it. An iPhone's rectangles already include the view's slide, so [where the view starts is read in client rects' measure](2026-12-25-1438-where-the-view-starts-is-read-in-client-rects-measure.md).
- A viewer with no board around it, such as one opened on a board server's own port, draws the pill at once with the heart and the note off, their places kept, and fetches the board for them.
- A resolved question is left out of the board's page, so its pick is fetched and fills in, in its place, after the first paint.
- Until the server has answered, the board's page holds its saved copy, which may be behind: a question it lacks is called gone only after that answer.

Considered, for the pill's data: the pill hidden until its own download of the whole board came, or 1.5 seconds passed, which was the first build and often let the design show first; and the board's server writing the question into the viewer's page, a second source for what the page around it already holds.

Considered, for the look: a filmstrip of small live pictures, a selector of dots that fades, and solid, compact and thumbnail pills. The owner chose the glass pill, without a ⋯ menu, words beside the heart or a Send on the pill.
