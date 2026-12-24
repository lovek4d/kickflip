# The prototype selector is a pill you can drag

Status: accepted (lovek4d/kickflip#1989). Supersedes [on a phone the prototype viewer's bar is a full-width footer](2026-11-10-1000-phone-prototype-bar-is-a-footer.md) and [the prototype viewer's Picked button sends a note for the pick](2026-12-04-1423-the-prototype-viewers-picked-button-sends-a-note-for-the-pick.md). Supersedes in part [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md) (what a tap on the heart does), [prototypes have their own button and a full-bleed viewer](2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md) (the pager) and [a prototype shows the product, and picking is a layer on top](2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md) (what one take shows).

The selector was a solid dark strip across the bottom in both themes. It showed one name at a time between ‹ and ›, said nothing of how many takes there were, held an always-open note box and took the bottom of the page from the design. A tap on the heart left the design. The owner asked for "something more modern and sleek" and settled the design over three prototype rounds.

## Decision

- **A floating pill** over the design, which now has the whole page: the current take's name, whole, over a letter per take, with a highlight that slides to the current one. A tap on a letter, ←/→ or a swipe on the design switches. The pill follows the page's light or dark theme and is nearly opaque, so its letters read over any design.
- **The whole pill drags**, by any part of it, anywhere on the page, clear of the edges and the safe areas. A drag never counts as a tap on what it started on, and a tap never moves the pill. Its place is its centre's share of the width and its distance from the nearer of the top and bottom edges, so it survives a turn or a resize; it lasts until the page closes. In the top half the name goes under the letters, so they stay put when a long name wraps.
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
- A page framed in the reader sheet reads the keyboard from the outermost page's visual viewport, the only one that knows of it.

Considered: a filmstrip of small live pictures, a selector of dots that fades, and solid, compact and thumbnail pills. The owner chose the glass pill, without a ⋯ menu, words beside the heart or a Send on the pill.
