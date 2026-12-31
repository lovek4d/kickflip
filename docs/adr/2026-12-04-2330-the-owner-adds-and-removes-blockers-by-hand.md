# The owner adds and removes blockers by hand

An open card's Blocked by was text the orchestrator wrote with `item set --blocked-by` or `--blocked-until`. The owner
asked to edit it like Related to: chips with a ×, and one add field. They picked "One field takes everything" and
"Right away: adding it wakes Claude once".

Amended: Blocks is edited too ([below](#blocks-is-the-same-link-edited-from-the-blocker)), and the chip rows live in
`ui-card-links.js`.

- **Every task has a Blocked by row**, on every lane, Done included. `ui-card-links.js blockedRow` draws it with the
  shared [SearchAddChip](2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md). Its chips are the card's
  blockers, then its condition. A PR or another board's task links out and wraps. The condition chip wraps over several
  lines with a smaller radius.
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
- **Each × can be undone.** [A removed chip turns red with an undo, and is sent as it goes](2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md),
  so nothing asks first.

## Blocks is the same link, edited from the blocker

The owner: "Blocks and blocked by should both delete and add bidirectionally." Blocks has a × on each chip and + Add
task, shown always, as Blocked by is.

- **Nothing new is stored.** "T-1 blocks T-9" is T-9's blocker T-1, and Blocks is derived from the blockers. A pick or ×
  on T-1's Blocks sends the `card-block` tap for T-9, `{key: T-9, dep: T-1, on}`, so the server's refusals, pauses and
  resumes are the ones a tap on T-9 has. A tap from either side redraws both rows at once. A send that fails reads not
  sent on the blocked task, whose tap it is.
- **The search offers this board's open tasks**, leaving out the task, the ones it blocks already and every one it waits
  on through any chain, which would make a circle. A task blocks no PR, other board or condition.

Builds on [the owner links and unlinks a card's Related to by hand](2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md).

Amended by [a block says what ends it](2026-12-24-1115-a-block-says-what-ends-it.md): the Block sheet's Forever words set the condition too, and a condition has an Unblock beside its chip's ×.

Amended by [a block with text asks when it ends, and one without just unblocks](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md): a condition put on records no event and wakes nobody then. The orchestrator is asked to check it 4 hours on, or once the tasks it waits on end.
