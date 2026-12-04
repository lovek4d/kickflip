# The owner adds and removes blockers by hand

An open card's Blocked by was text the orchestrator wrote with `item set --blocked-by` or `--blocked-until`. The owner
asked to edit it like Related to: chips with a ×, and one add field. They picked "One field takes everything" and
"Right away: adding it wakes Claude once".

- **Every task has a Blocked by row**, on every lane, Done included. `ui-cards.js blockedRow` draws it with the
  shared [SearchAddChip](2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md). Its chips are the card's
  blockers, then its condition. A PR or another board's task links out and wraps. The condition chip wraps over several
  lines with a smaller radius. Blocks, Parent and Children stay text.
- **One field takes everything.** `blockHits` groups its hits as Tasks, then Pull request or other board, then
  Condition last:
  - Enter takes a matching task first.
  - A typed `#12`, `owner/repo#12` or `route:file/T-5` is hot only when no task matches.
  - A lone number lists tasks, then PR #N.
  - Words become a condition. They are hot only when they are two or more words, match no task, and replace no
    condition.
  - A half-typed ref offers no condition.
  - The search leaves out the card itself, its blockers and the cards that already wait on it.

  To support this, `addHits` gained a hit Enter skips (hot -1) and a disabled hit.
- **An outside ref is checked as typed.** When typing rests for 300 ms the page asks `GET /api/blocker` once per open
  search. That calls `cards.mjs checkBlocker`, which runs over `blockerList` like
  [`--blocked-by`'s outside refs](2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md). Until the answer
  comes, the hit is a disabled "Checking…" row. A ref the board refuses shows the refusal as a red note. One that has
  already ended says so: it adds as a chip, is recorded in `deps_ended`, and blocks nothing.
- **A tap is a `card-block` tap**, `{key, dep|until, on}`. `cards.mjs blockItem` turns it into `item set`'s own steps
  through `changeItem`: stageBlocked, requestPause unless landing, the unblocked line, and blockEnded. The owner's line
  replaces the orchestrator's reply, so the tap skips replyFirst. Lines:
  - On the card: Blocked by / Removed blocker, or Blocked until / Cleared blocked until.
  - On a blocker on this board: Unblocks / No longer blocks.

  On a Done task the tap only changes the record.
- **A card keeps one condition**, so a new one replaces it, and the hit says so. Putting one on records a `card-block`
  event, which wakes the orchestrator once to check it. After that it checks the condition on its usual passes. Taking
  one off, and every blocker add or remove, wakes no one.
- **A chain is refused everywhere.** `refuseCircles` refuses a task as its own blocker, or a blocker that already waits on
  it through open cards' deps, naming the chain (`W2 → W3 → W1`). This applies to `item set --blocked-by` too. A Done
  blocker waits on nothing, so it never makes a circle.
- **Each × asks first.** The confirm says a paused build resumes when a slot is free if nothing else blocks it.

Builds on [the owner links and unlinks a card's Related to by hand](2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md).
