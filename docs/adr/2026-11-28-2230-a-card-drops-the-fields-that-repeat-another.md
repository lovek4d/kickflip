# A card drops the fields that repeat another

The owner asked which of a card's waiting fields are needed (#1257). Four of them only repeated another field, and
three are now computed where they are read, or not at all.

- **resolvedBy** is `resolvedByOf(action)` in `board/public/ui-enums.js`, a lookup on the action's kind, which the
  server (`domain.mjs` re-exports it) and the page both load. The card no longer carries it, so the page's
  optimistic clear (`ui-snapshot.js`) clears the action alone and the colour follows.
- **actionButton** was `openQuestions` whenever the card had questions, and the page added it to every Todo work card.
  `app-cards.js` `questionsButton` now draws it on that rule alone: a card with questions, else a disabled one on a Todo
  work card.
- **turn** was read by no page or hook, only by tests. A discussing card's turn is the orchestrator's wait
  (`orchestrator.kind`), which the tests read.
- **ownerWait** stays on the built card: `tapPlan` reads it to clear the owner's mark when a message arrives
  (`clearOwnerWait`), so it is not only an input to `actionOf`.

No action kind changes, so `bell-stages.json` and `action-pushes.json` need no migration. The write-time checks
(`owesImplement`, `OWES_IMPLEMENT`, `owesNext`, `implementAsk`) and the stored `next` are untouched.
