# A sheet opened again in the stack moves to the top

Amends [a sheet opened from another stacks on it](2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md) and [a sheet stacks only from a tap inside another](2026-11-24-0300-a-sheet-stacks-only-from-a-tap-inside-another.md), where reopening a sheet that was lower in the stack closed the sheets above it. The owner: "opening a modal that is already open in the stack should just reorder it to the top of the stack".

- **From a tap inside the stack, a sheet already in it moves to the top.** Its layer and the pages it stacked leave their place and go on top in their order (`raise` in `ui.js`), its scroll and state kept. The sheets that were above it stay open beneath, in their order, as peek strips.
- **A tap on a strip still closes the sheets above it.** That is going back, not reopening.
- **A tap from outside the stack still replaces it**, as before.
