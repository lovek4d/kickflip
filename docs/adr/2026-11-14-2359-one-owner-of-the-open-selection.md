# One owner of the open selection

#713. The owner: "sometimes clicking questions on a different item than the one previously opened, the left pane scrolls back to the previous topic, which is mismatched to the topic selected on the right pane". Then, on the phone: "expanding any given task would also have it preselected on the questions page on mobile? That would be neat".

The board's open selection is the card the lanes open, `selectedCard` in the fragment. A Questions link used to move only the pane's topic, leaving the fragment naming another card, so any replay of the fragment (a hashchange, a remount, the first paint) scrolled the lanes back to it. Two writers set the two halves.

- **One step.** `focusCard` (app.js) opens a card, lands the page on it and writes its key to the fragment, in place ([A card link lands through one focusCard, and the scroll anchor holds the card](2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md)).
- **Every way in goes through it.** The shell's questions URL (app-pane.js `focusQuestion`), a glance row, the search's top match, a card link and the fragment on load. A question opens its card too, so the board follows the pane.
- **An opened card is the selection.** Opening a card by its title writes it to the fragment, the lanes left as they are.
- **A pick adds no history entry.** The fragment is written in place.

Supersedes the shell's "the URL, history and an open card stay as they are" for a questions URL on its own board: the selection now changes the URL's card too.
