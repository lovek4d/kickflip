# A pick-up time ending on a Todo task opens a wait

Superseded by [a block with text asks when it ends, and one without just unblocks](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md): a time with no text ends without asking anybody, in Todo too.

Issue #1302. A block's end opened the orchestrator's `unblocked` wait only past Todo (or when a blocker closed without
landing). A pick-up time (`--pick-up-at`, or the owner's timed Block) set on a Todo card that wasn't staged ran out with
only its "Unblocked: its block until … ended" line: nothing moves such a card on its own, and nothing woke the
orchestrator, so the time it was waiting for passed unnoticed.

## Decision

- **The block-ended step marks a timed end.** `blockEnded` (board/cards.mjs) keeps `unblock_timed: true` when it runs
  from `pickUp`, a pick-up time running out, and drops the mark on any other end.
- **In Todo, a timed end opens the `unblocked` wait** (domain.mjs `orchestratorWaitsOf`), "Its pick-up time ended: act
  on what it waited for, or set its Next; a thread line ends the wait", unless the card is staged, whose staging wait
  already brings it back. Like the other `unblocked` waits it is owed from `unblocked_at` and ends at the session's next
  write on the card. Past Todo, the `unblocked` wait a timed end opens reads "Its pick-up time ended" in the same way.
- An untimed end in Todo (a blocker landing, a condition or blockers cleared, the owner's Unblock tap) still opens no
  wait, as before.

It amends [a block holds every transition, and its end moves the card or opens a wait](2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md).
