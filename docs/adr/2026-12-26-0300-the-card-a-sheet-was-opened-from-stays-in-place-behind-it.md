# The card a sheet was opened from stays in place behind it

lovek4d/kickflip#2101. Amends [the topmost card on screen stays put through any reorder or resize](2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md) and [a reload keeps the open cards and the place](2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md).

Amended by [the board holds the line at the top of the screen](2026-12-31-0705-the-board-holds-the-line-at-the-top-of-the-screen.md): the card is no longer held behind the sheets, nor pinned after them. It goes back to its place, at the line being read in it, as the last one closes.

## Context

The owner: "When opening a sheet on mobile, the card that it was opened from should remain anchored behind it until it is closed, so the user doesn't need to scroll back to it".

Behind a sheet the board held the topmost card on screen, not the one the sheet was opened from, so a change between the two moved that card, and closing the sheet put nothing back.

## Decision

- **The source.** As the first modal sheet opens from a tap in a card, `app-core.js` notes the card and its top on screen. A scroll or a press between the tap and the sheet voids the tap. A sheet opened from anywhere else has no source, but for [the task a link lands on](2026-12-31-2203-the-task-a-link-lands-on-is-the-one-its-sheet-goes-back-to.md).
- **Behind the sheets it is the anchor,** after a field being typed in on the board and before every other. Presses and scrolls inside a sheet, which drop a pin, leave it.
- **As the last modal sheet closes** the card goes back to the top it was noted at and is pinned there until the owner scrolls or presses. That also undoes a scroll of the page behind the sheet, such as an iPhone's keyboard makes. It waits one microtask, since a build's sheet can close itself in the middle of a repaint, whose own hold comes after.
- **A source that changed lane is followed** wherever it is drawn, Done included, unlike the topmost card. It arrives folded, as any moved card does; one read so far down that the folded card would lie above the screen goes to the screen's top. In a shut lane, or gone from the board, the page stays where it was, and no lane is opened.
- **A landing wins.** A link in the sheet that lands another task, and any scroll the board makes itself, forgets the source.
- **At every width** where the sheet is modal. A sheet in the pane from 900px isn't, and the board beside it is the owner's to scroll.
- **A reload or a switch of boards** keeps the source with the board's place, and the sheets it brings back have it. A source in Done, which [starts shut on each load](2026-12-25-1742-done-starts-shut-on-each-load.md), leaves the place to the cards on screen.

`BoardUI.onStack` (`ui-sheet.js`) tells the board after each change of the stack whether a modal sheet covers the page. A sheet playing its close out counts as gone.

## Considered

- Only putting the card back at the close: the card would still move behind the sheet, where its edge shows, and the page would jump as the sheet leaves.
- Pinning the source as a tapped card is pinned: every press and scroll drops that pin, those inside the sheet too.
