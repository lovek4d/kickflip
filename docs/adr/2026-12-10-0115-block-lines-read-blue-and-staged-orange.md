# Block lines read blue and staged orange

#1581. The owner: "Unblocked and blocked status lines should also be blue to match the footer. Marked as staged however should be orange to match the implement button, and actually let’s return stated footer to orange as well". It revises [blocked and staged read blue](2026-12-09-2135-blocked-and-staged-read-blue.md): its blocked half stands, its staged half is reversed.

## Decision

- **A thread's block and unblock lines are blue**, matching the blue blocked footer. In `board/hub-lines.mjs`: `unblocked`, `unblocked-done`, `unblocked-closed`, `unblocked-merged`, `unblocked-pr-closed`, `hold-ended`, `blocked-pausing`, `blocked-stays` and `merge-blocked`. In `board/domain.mjs` `COMMAND_TONES`: `blocked-by`, `unblocks`, `blocked-until`, `blocker-removed`, `until-cleared` and `blocks-removed`.
- **Staged is orange again**, matching the Implement button that stages a card: the "Marked as staged" line (`COMMAND_TONES.staged`) and the staged phase word in a card's footer (`ui-cards.js` `PHASE_LOOK` staging takes `notice`).
- AGENTS.md's colour priority lists staged under orange and a card's block and unblock lines under blue; CONTEXT.md's Colour rule says the same.

## Unchanged

A hold, a pause or a builder's wait keeps its tone: held, paused, `land-waiting`, `test-waiting`, `land-held-on-base` and `split-moved`.

## Consequences

Everything about a block, the footer and the thread lines alike, reads blue; staged reads orange wherever it shows, like Implement.
