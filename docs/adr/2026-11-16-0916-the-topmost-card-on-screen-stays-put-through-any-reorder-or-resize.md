# The topmost card on screen stays put through any reorder or resize

The owner (11/16): "Any time a ticket moves due to a lane change, filter change, etc. keep the page anchored on the topmost card visible … any time the page changes size or order it should keep that anchor." And: "If the card that moves is the only one visible, it should just follow."

`app-core.js` `steady` already held an anchor through each board repaint ([a card moving off screen leaves the visible cards where they were](2026-11-15-1030-a-card-moving-off-screen-leaves-the-visible-cards-where-they-were.md)), but an open card on screen outranked the topmost card, a repaint where every card on screen moved left the page wherever the reflow put it, and size changes outside a repaint moved the page freely.

- **The anchor.** The field being typed in, so typing never moves; else the topmost card on screen, meaning the first in page order with any part of its box in the viewport, so a tall open card whose top is above the screen still anchors. The open card no longer outranks it.
- **Through a repaint.** The first card on screen still in its lane after the paint holds still. When none kept its lane, the topmost one still shown holds still in its new place, so the page follows it. A card a filter hides or a lane shut has an empty box, so it counts as gone.
- **Between repaints.** `steady` keeps the anchor (a way to find it, and its top) after each paint. A `ResizeObserver` on the board's root and `#lanes` scrolls by however far the anchor moved on any size change: a card or lane opening or shutting, an image loading, fonts settling. A change `steady` or `holdBelow` already scrolled for finds the anchor where they left it, since both take it again after scrolling, so the watcher does nothing then.
- **The owner's scrolling** takes the anchor again on each scroll event that finds the page scrolled since the anchor was taken. Chrome can send a scroll event that scrolled nothing after a size change and before the watcher in the same frame (seen in `board/topmost-anchor.test.mjs`), and taking the anchor then would take the shifted layout.
- **A tap on a card's, lane's or Done fold's title** anchors that title for the change the tap makes. A lane title isn't a card, so opening a lane above the topmost card would otherwise push its title off screen.
- **A thread's folds** keep holding their reply form ([expanding in a thread grows it upward](2026-11-15-1600-expanding-in-a-thread-grows-it-upward.md)).

Amends [an open card moves at once and the page follows it](2026-10-30-1637-an-open-card-moves-at-once-and-the-page-follows-it.md): the open card's title row is no longer an anchor of its own.

Update (#1195): an open card whose thread's reply box has focus stays open through a lane change, the box keeping focus and its draft, and the page follows it; any other open card closes in its new lane as before.

Update (#1259): the page follows a moving card only when that card fills the whole screen. The owner, asked whether the only card on screen should follow into Done: "Always follow, as today · Maybe needs a tighter check for what makes a card the only one visible. I want it such that only if the entire screen is taken up by the task at hand at the moment of movement does it follow. It should look like nothing happened." So a card whose box spans the screen, its top at or above the screen's top and its bottom at or below its bottom, follows into any lane, Done included; otherwise the page keeps a card that stays in its lane or, with none, its scroll. The screen is the scrolling column below the header from 900px, the window below that, and "on screen" measures against the same area, so a card under the header is never an anchor. A focused field that leaves the page, as a card's reply box does when the card goes to a shut Done, gives way to the same cards, and the pinned field is dropped once it no longer shows.

Update (#1568): a card the owner just acted on is followed when it moves, unless they scroll first or it goes to Done; a focused text box keeps its card open into Done; a card filling the screen outranks the topmost card that kept its lane ([the page follows a card the owner just acted on](2026-12-09-1340-the-page-follows-a-card-the-owner-just-acted-on.md)).

Update (#1970): with a mouse, what the cursor is over holds its place. The owner: "Do you think that on desktop we could make it so that whatever the cursor is hovering over is where the scroll position is anchored if the board changes sizes?" It ranks after the box being typed in and the card just tapped or landed on, and before the card that fills the screen and the topmost one.

- **What holds.** The thread line under the cursor, so a long open card growing above it doesn't move it; else its card; else the lane's title. A thread line is found again by its `data-line`, a name `ui-threads.js` makes from its stored fields, and a card by its key.
- **When.** For a mouse (`pointerType`) over the board's scroll area, never over a sheet or a menu. What is under the cursor is read from its last position each time the anchor is taken, since the page moves under a still cursor; a move takes it again. It ends as the cursor leaves the window, or a touch takes over.
- **A hovered card that changes lane** isn't followed, as the topmost one isn't: the next in order holds.

Amended by [one order says what the board holds, and the end of a search follows it](2026-12-26-0612-one-order-says-what-the-board-holds.md): the whole order is there, and a tapped title is held through repaints too, until the owner scrolls.

Amended by [the board holds the line at the top of the screen](2026-12-31-0705-the-board-holds-the-line-at-the-top-of-the-screen.md): the line at the screen's top is held rather than the topmost card's own top, and neither the mouse (#1970) nor a tapped title holds anything.
