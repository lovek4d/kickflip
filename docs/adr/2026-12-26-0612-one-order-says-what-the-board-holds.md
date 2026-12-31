# One order says what the board holds, and the end of a search follows it

lovek4d/kickflip#2104. Amends [no room is added under the lanes](2026-12-24-1714-no-room-is-added-under-the-lanes.md), [the topmost card on screen stays put through any reorder or resize](2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md) and [the page follows a card the owner just acted on](2026-12-09-1340-the-page-follows-a-card-the-owner-just-acted-on.md).

Amended by [A tap moves its task at once and pulses until it's saved](2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md): a task the owner just acted on is no longer pinned, and the order passes over the tasks a tap moves. The task being tapped is held second, after the text box, in the repaint the tap makes and no other.

Its order is replaced by [the board holds the line at the top of the screen](2026-12-31-0705-the-board-holds-the-line-at-the-top-of-the-screen.md). The search bar's rules, the end of a search and the closing keyboard stand.

## Context

The owner: "Clearing a search should keep the topmost card on screen in the same position as well", and: "It should also follow other existing rules, like if hovering a task that stays on screen, if one was just opened and hasn't scrolled yet, if the modal was opened from it and interaction hasn't returned to the main pane yet. These should already exist, let's make a dry seam for it".

The order was written twice in `app-core.js`, for repaints and between them. A task just opened was held through a size change only, by a path of its own, so on a phone the next repaint held the topmost task instead. Ending a search went to the board's top, and the press or key that ended it dropped a pinned task first.

## Decision

- **One order.** `app-core.js` `holding` yields what the board holds, and repaints, size changes and the end of a search all read it. The first that shows is held:
  1. the text box being typed in on the board;
  2. the task being tapped, in the repaint its tap makes alone, while on screen;
  3. the task the open sheets were opened from;
  4. the pinned one: a box a repaint blurred, a task a link landed on, or the one put back as its sheets closed;
  5. what the mouse is over;
  6. the task, lane or fold whose title was just tapped;
  7. the task filling the screen;
  8. the topmost task on screen.
- **A task that changed lane** is followed by 1, 2 (but into Done), 3, 4 (but into Done) and 7. A title just tapped isn't followed, as a hovered or topmost task isn't.
- **When each ends** is one table, `ended`. A press ends the pin, the owner's scroll ends the tapped title, and a landing or a scroll the board makes ends all but the box and the mouse. A sheet's task ends as its last sheet closes.
- **The search bar isn't the board.** A press or a key in it ends nothing, and its field is never held. Esc ends nothing anywhere, since it only closes what is open, the search included. A wheel or a drag ends the pin wherever it starts.
- **A tapped title still anchors its own tap's change** whatever the mouse is over, since a key opens it too.
- **Ending a search holds.** The ×, Esc, the bar closing and erasing the last letter bring the hidden tasks back around what is held. A task that can't show any more, in a lane that folds back or an old Done task the search fetched, gives way to the next. With none the board goes to its top. Each change of the words still shows the results from the first.
- **A phone's keyboard closing** with the search resizes the page and can scroll it. What was held is pinned at its top, and put back there on each scroll, until the visual viewport is whole again or the owner presses.

## Considered

- Pinning a tapped title as a card acted on is pinned: the next press anywhere would drop it, and it would be followed into another lane.
- Undoing scrolls for a set time after the search ends: how long the keyboard takes is the phone's, and the visual viewport says when it is done.
