# A prototype pick is the design, and the final visual goes

Superseded in part by [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md): a pick is no longer the design and writes no "Picked take" section, and a note with no take starts no round. The final visual stays gone.

Supersedes [a final visual ends on the card's Implement](2026-11-17-1600-a-final-visual-ends-on-the-cards-implement.md), [a take pick owes a final-visual brief](2026-11-17-1800-a-take-pick-owes-a-final-visual-brief.md) and [a take pick owes a final visual, and its confirm is Implement](2026-11-19-0300-a-take-pick-owes-a-final-visual-and-its-confirm-is-implement.md).

The owner picked a take in a prototype round and tapped Implement a moment later. The pick had moved the card from prototyping to discussing, so the Implement button the page had drawn carried the card's old version, and the board refused it as stale ("… is discussing now, so nothing changed."); the second tap staged it. The board then refused the final visual's brief on the staged card. The owner (12/04): "maybe lets just drop the final visual and fix the prototyping instead".

## Decision

- **An Implement stands while the card has had none.** A tap drawn from a version of the card it has moved from is still refused ([stale taps are refused](2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md)), except an Implement on a card still in Todo and not staged or ready: whatever phase the move left it in, the owner's Implement is what it would have done on the card as it is now (`domain.mjs` `tapPlan`). An Implement on a card staged, ready or past Todo is refused as before.
- **There is no final visual.** `item brief --final`, `visual add --implement`, the visual brief's final branch, the owed visual's `final` and `question add`'s refusal of a confirm question under a final visual are gone. A visual is a plain report and marks nothing.
- **A pick owes nothing.** A take pick leaves a card not staged or ready discussing, as any answered prototype round does, and owes no brief; the orchestrator folds the pick and ends with `thread --implement`. A note with no take prototypes again, as before.
- **The picked take is the design.** On a pick the board appends a "Picked take" section to the card's notes naming the take's file (`public/prototypes/<topic>/<take>.js`, or a served round's page and `?variant=` in the base prototype worktree), so the builder builds from it (`questions.mjs` `notePickedTake`).
- **Takes are drawn to build from.** The prototype planner's brief asks each take to show the real components at their natural size, in light and dark, at desktop and phone width, its content scrolling to its end.

## Consequences

- An old thread line with `implement: true` from a final visual reads as a plain visual line.
- The prototype template's own scrolling is unchanged here; making every visual and prototype page scroll is its own task.
