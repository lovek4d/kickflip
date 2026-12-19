# A link to a New task opens its shut group, and a card link never ends silently

Amended by [a task nobody asked for by hand arrives in Todo as Triaging](2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md): New has no Orchestrator group, so the link opens New alone.

The owner: "clicking a ticket sometimes updates the url but doesn't actually scroll to the target, noticed on an instance where the external ticket id had been applied to a work item".

A card's key never changes when a ticket is applied: the ticket becomes the card's ref, and links resolve the ref to the key the card has. The fault was elsewhere. A task the orchestrator files (often with its ticket made at once) reads New until it is sorted, and its row sits in the New strip's Orchestrator group, a `<details>` shut by default. `show` in app.js scrolled to that row inside the shut group, where it has no box, so the address changed and the page stayed. A New row the search filtered out ended the same way, and a card that drew nowhere returned with no word.

- **The row's groups open first.** `showNew` opens each shut `<details>` holding the row (the New lane, the Orchestrator group) through the stored lane state that draws them, repaints, then scrolls to the row and tints it.
- **A row the search hides asks, as a card does.** The owner's yes to resetting the filters ends the search and lands on the row; a no drops the card from the address.
- **Nothing ends silently.** A card or row still not drawn after that gets a notice that it couldn't be shown, and the address drops it, as for a key nothing holds ([A card link lands through one focusCard, and the scroll anchor holds the card](2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md)).
