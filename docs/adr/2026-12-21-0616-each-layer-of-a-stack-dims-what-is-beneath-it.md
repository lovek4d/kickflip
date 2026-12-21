# Each layer of a stack dims what is beneath it

Amends [a sheet stacks only from a tap inside another](2026-11-24-0300-a-sheet-stacks-only-from-a-tap-inside-another.md), where only the bottom sheet's backdrop dimmed the board, and [a sheet over a centred modal stacks](2026-12-17-1230-a-sheet-over-a-centred-modal-stacks.md), where the sheet over the modal had no backdrop of its own.

With one dim at the bottom of the stack, the sign-in PIN over hub settings left the modal beneath it undimmed. The owner: "Currently feels janky and doesn’t dim the parent modal".

- **Every modal layer keeps its own backdrop**, a sheet over a sheet or over a centred modal alike. The board and the layers deeper in the stack grow darker with each layer over them.
- **Settings modals fade their backdrop in and out** as sheets do.
- **A non-modal sheet has no backdrop.** The sheets stacked in the desktop pane (from 900px, pane showing) sit beside a live board and read by their strips alone.

An Escape or a tap on the dim closes only the top layer, and a tap on a strip closes the sheets above it.
