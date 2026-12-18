# One function writes a card's blockers and their lines

A blocker could leave a card with no thread line: `item set --blocked-by` replaced the whole list and wrote a line only
when the card went from blocked to unblocked, and dropping a blocking New card (a fold, a move to another board, a
delete) unblocked its waiters with no Unblocked line and no card-unblocked event, because the board ignores a dep whose
card is gone. The owner: "Yeah, this should totally be a dry seam."

## Decision

- **`setDeps` in `board/blockers.mjs` is the only writer of `item.deps`.** It sets the list and the ended ones and
  returns what changed, `{added, removed}`. `board/blocker-lines.test.mjs` fails any other write to `item.deps`.
- **`announceBlockers` writes one line per change**: Blocked by or Removed blocker on the card, and Unblocks or No
  longer blocks on a blocker that is a card on the board. The owner's pick passes `by`, which signs the card's own lines.
- **Every path comes through them**: `item set --blocked-by` (replacing B1,B2 with B2 writes Removed blocker B1),
  the owner's pick, `item add` and an ask's links, a split's close (`moveWaiters`, which keeps its Split moved line in
  place of a line per blocker), and `rewireWaiters` for a New card dropped.
- **A dropped New card's waiters are rewired before it goes** (`board/drop-card.mjs`). A fold (`item relate-ask`) moves
  each waiter's dep to the card it folded into, unless that card is the waiter or waits on it, when the dep is removed.
  A move to another board (`ask move`, a pass) and a delete remove it, since the card has no key there yet. A waiter
  nothing else blocks gets its Unblocked line and card-unblocked.
