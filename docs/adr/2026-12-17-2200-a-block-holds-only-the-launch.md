# A block holds only the launch

Amended by [a block with text asks when it ends, and one without just unblocks](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md): past Todo a block's end opens no `unblocked` wait, but for a blocker closed without landing.

Amended by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): a condition set while a wait was open takes that wait off the orchestrator's list until it ends.

Card #1706 (T-1411), from the T-1138 audit of which card moves happen in one write. A block on a ready card sent it
back to staging, and its end reopened the staging wait for the orchestrator to ready it again: of 32 such unblocks, 25
were readied again within 13–66 s with no message in between. The owner (12/16): "So does this mean briefs should be
written even for blocked tasks? I would want one rule for that", and picked (12/17) "A block stops only the launch",
with everything before it done.

It supersedes [a block holds every transition, and its end moves the card or opens a wait](2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md),
keeping its holds past Todo.

## Decision

- **Before the launch, a block holds nothing.** A blocked card is triaged, grilled, prototyped, researched, briefed,
  asked and answered, staged and set ready as any other: `item set --phase ready` takes a blocked card, and a block
  added to a ready card (by `--blocked-by`, `--blocked-until`, `--blocked`, `item add --blocks`, the owner's Block tap
  or a blocker picked by hand) leaves it ready. A staged card's staging wait stays open while it is blocked and is owed
  from its staging, not its block's end.
- **The pull is the hold.** `pullableCard` (board/domain.mjs) skips a blocked card, and the card's blocked mark reads
  the same `it.blocked` (`blockWordsOf`): a card on this board, another board's task or a PR not yet ended, a
  condition or time, or the owner's block. When the block ends the pull takes the card with no wait for the
  orchestrator. A pick-up time ending on a ready card opens no `unblocked` wait.
- **Past Todo, as before.** One block check holds a build's start, its restart on a card In Progress, the board's restart
  in place and relaunch of an exited builder, `builder resume`, the PR's opening and leaving draft, review links, the
  Merge and the land; a running build takes a task pause. A block holds the `limbo`, `unblocked`, `calls` and `checking`
  waits (`HELD_BY_BLOCK`), each owed from the block's end. `blockEnded` (board/cards.mjs) runs every way a block ends,
  records `unblocked_at` and raises `card-unblocked`; a paused build resumes, a verified build lands, and otherwise past
  Todo the `unblocked` wait opens. A blocker closed without landing opens the `unblocked` check wait in any lane, a ready
  card's included. A blocked card never reads stale. The owner's block past Todo stands through a hand-back, `--pr`, `--pushed` and
  `--merge-ready`; a close clears it.
- **Removed.** The ready refusal on a blocked card (`blockedNow` in `changeItem`), `stageBlocked` and the owner's Block
  tap's staging, and the staging wait's hold by a block.

The combined `item set --blocked-by X --phase ready`, which the ready refusal threw before its write so the block was
never stored (GitHub issue #1690), now stores both.

- **No expiry.** A ready card stays ready through a block of any length, until the pull takes it
  ([a ready task stays ready until it is pulled](2026-12-18-1200-a-ready-task-stays-ready-until-it-is-pulled.md)).
