# A ready card the pull passes over waits on the orchestrator

Status: accepted

A ready Todo card sat seven hours with slots free and nothing waiting on anyone for it (lovek4d/kickflip#1377). Its
start was refused, the refusal was cleared before the next pull pass, and the pull's pulled marker then counted it as
started-but-waiting on every pass, so each pass took the next card instead. The `refused` wait had ended with the
refusal, and no other wait read the pull.

Whatever keeps the pull off a card it should take, the orchestrator should hear of it. So every wait check
(`board/server.mjs` stepWaits) asks the pull's own rule which cards it would take now, and a card it would take that
no pull has taken for `PASSED_OVER_AFTER` (10 minutes) is a `passed-over` wait (`board/passed-over.mjs`):

- The cards it would take are `domain.mjs` pullOf's pulls (ready, not blocked or refused, held by no overnight triage,
  within the free slots of the board's cap, `build-turns.mjs` boardCap), less those the usage gate holds
  (`shared/usage-gate.mjs` heldFor: a pause, or a busy host for an unbumped card).
- Each such card's first sight is kept in `data/passed-over.json` `{key: ISO}`; a card the pull takes, or that stops
  being one it would, drops out of the file and its wait ends.
- The wait names what the pull read for it (not blocked, held by no triage or pause, the free and held slots), so the
  orchestrator sees why it should have gone, and points it at the card's pull audit lines.
- It sits in the waits list after the cards' own waits, before an unanswered triage, as a board-level wait like an
  event's: it is not on the card, and its `picked` is always null, so it re-wakes until the card is taken or leaves
  ready.
- The waits sheet reads it as "find out why the pull skips it" (`board/public/ui-waits.js` WAIT_WORDS).

Ten minutes leaves room for a pull still on its way: a hub turn not yet granted, a start mid-launch, a pass waiting on
another.
