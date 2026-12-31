# The board holds the line at the top of the screen

lovek4d/kickflip#2230. Replaces the order in [one order says what the board holds, and the end of a search follows it](2026-12-26-0612-one-order-says-what-the-board-holds.md). Amends [the topmost card on screen stays put through any reorder or resize](2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md), its hover update included, and [the card a sheet was opened from stays in place behind it](2026-12-26-0300-the-card-a-sheet-was-opened-from-stays-in-place-behind-it.md).

## Context

The owner: "scroll hold may need a revisit, perhaps instead of anchoring the topmost task it just anchors the top of the viewport. might be simpler, and probably more comfortable to use". Asked what should stay still when something on the board moves or grows, they chose "The line at the top of the screen".

The board picked what to hold from a long order: the box typed in, the tapped task, the task behind a sheet, a pinned one, what the mouse was over, a title just tapped, a task filling the screen, the topmost task. Each had a reason, and together they made the page hard to predict. A task was held by its own top, so in a long open task read part way down, a line added above the one being read pushed it down. At the board's very top a new task landed above the screen.

## Decision

`app-core.js` `holding` yields what the board holds, and every repaint, size change and end of a search tries each in turn. The first that still shows is held:

1. **The text box being typed in,** or one a repaint blurred, until the owner presses something.
2. **The task being tapped,** in the repaint its own tap makes, into any lane but Done ([a tap moves its task at once](2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)).
3. **The board's very top,** when the page is there, so a new task shows.
4. **The line at the top of the screen,** then each next one down: a lane's title, a task or a New task's row whose top is on screen, by that top; one that starts above it, by the first word on screen in it (`BoardUI.readingLine`), then by its thread's messages.

- **The next line down** takes over when the first leaves its lane, folds away or reads something else.
- **A task filling the whole screen** is followed into any lane, so the screen looks as if nothing happened. One its move folds comes to the top of the screen.
- **Nothing else is held.** The mouse holds nothing. A tapped title needs no rule: what it opens is below it.

**Landings and returns** put the page somewhere once:

- A link lands its task at the top, and it rises as the page grows below until the owner scrolls or presses.
- The last sheet to close puts back the task it was opened from, at the line being read in it. Behind the sheet the page holds the top of the screen as ever, so that task can move there meanwhile.
- A turn of the phone goes back to the place recorded before it, which behind a sheet is the task the sheet was opened from ([a turned phone keeps the line being read](2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md)).
- The end of a search holds the first task on screen, at the top of its results too, since that top isn't the board's and a lane's title would leave the task found behind. While a phone's keyboard closes with it, that task is put back on each scroll.
- Show more in a thread keeps the reply box where it is ([expanding in a thread grows it upward](2026-11-15-1600-expanding-in-a-thread-grows-it-upward.md)).

## Consequences

- With a mouse, what the cursor is over can shift when something between it and the top of the screen changes.
- The browser scrolls by whole pixels, so each hold ends up to half a pixel off. The next one counts that in (`owed`), else a page left open would creep as changes arrive above.
- A repaint can come between a size change and the `ResizeObserver` that hears of it. `steady` holds that change first, else it would hold the shifted layout.

## Considered

- The page never scrolling by itself: each line an agent adds above would push down what is being read.
- Keeping the hold behind a sheet: a rule of its own for a page the sheet covers, when the close puts the task back anyway.
