# A busy host hold draws as the card's live status line

Status: accepted (owner, 12/04: "actually this (live status line) might be better than the other card that we talked
about putting this in the footer for. live status is the perfect place for busy wait")

Superseded by [A busy host holds only heavy work](2026-12-31-2350-a-busy-host-holds-only-heavy-work.md): no task's start is held, so no card reads this line.

Amended by [a busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md): a bumped card is held too, so it reads this line.

Amended by [a paused task's footer says it](2026-12-31-1547-a-paused-tasks-footer-says-it-and-it-draws-no-live-status.md): a paused build reads "paused · host busy" in its footer instead of this line.

Card #1423. A task whose build a busy host held read plain "ready", or "starting" In Progress, with nothing saying it
waited or why.

- **Where**: the card's live status line, under the title where a builder's line goes, in orange (held work). The phase
  word stays. The footer was the first pick, and the owner moved it here: the footer says when a card entered its lane,
  the status line what it is doing now.
- **Words**: "Held: this Mac is busy (<cause>). Starts when it's normal.", the cause load, memory, or load and memory
  (`machine-gate.mjs readMachineHold`), then the live lines' age and counter, from when the card's wait began or the
  host turned busy, whichever is later, so a task readied during a long busy spell doesn't claim the whole spell.
- **Which cards**: since [one launches-due list feeds the launch passes and the hold line](2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md),
  each card with a launch due that only the busy host holds: one of a kind no pause would hold once the host eases
  (`usage-gate.mjs onlyBusyHolds`), not a bumped card's and not a planner's.
- **What wins**: a red fault on the line (a failed land, a logged-out Claude, a faulted lander) keeps it. A bumped card
  passes a busy host, so it reads no hold. Planners aren't held
  ([a busy host holds builds and landers, not planners](2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md)).
- **Landers** keep their grey "Landing held: host busy" line
  ([one land step decides a verified card's land](2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md)).
- **Derived, not recorded**: the line is read from the gate and the run-state files as the board is built, so it clears
  with the launch and leaves nothing to clean up.
