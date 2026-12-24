# The skill menu moves nothing and follows its box

This amends [Typing / and a letter lists the skills, best match next to the box](2026-12-24-0150-typing-a-slash-and-a-letter-lists-the-skills.md). There, the page scrolled the box down to give the menu its full height, and on a phone the request row and the send buttons were hidden while it was open. The owner (12/24): "Skill selector is very janky on mobile, shouldn’t scroll the view when it appears, and should be close above the text box."

## Decision

- **The menu moves nothing.** It never scrolls the page, the thread or a sheet, on a phone or a desktop, and the request row and the send buttons stay while it is open.
- **It takes the room there is.** It is as tall as the room between the box and the top of the visible screen, up to 340px, and scrolls inside. With less than two rows of room above, it opens under the box.
- **It follows its box every frame while it is open.** A sheet sliding in, the padding a sheet takes for a keyboard, or a box sliding on its own moves the box with no resize, no scroll and no change of the page's elements, which is all [the popup seam](2026-11-18-0300-every-popup-opens-through-one-seam.md) places again on. That left the menu away from its box. A ResizeObserver sees no move, so the menu compares the box's and the visible screen's rectangles each frame and opens again when they differ.

## Consequences

- Where little is above the box, the menu is short until the owner scrolls the page by hand.
- Leaving the box still closes the menu.
