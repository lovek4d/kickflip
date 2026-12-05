# A busy host hold draws as the card's live status line

Status: accepted (owner, 12/04: "actually this (live status line) might be better than the other card that we talked
about putting this in the footer for. live status is the perfect place for busy wait")

Card #1423. A task whose build a busy host held read plain "ready", or "starting" In Progress, with nothing saying it
waited or why.

- **Where**: the card's live status line, under the title where a builder's line goes, in orange (held work). The phase
  word stays. The footer was the first pick, and the owner moved it here: the footer says when a card entered its lane,
  the status line what it is doing now.
- **Words**: "Held: this Mac is busy (<cause>). Starts when it's normal.", the cause load, memory, or load and memory
  (`machine-gate.mjs readMachineHold`), then the live lines' age and counter, from when the card's wait began or the
  host turned busy, whichever is later, so a task readied during a long busy spell doesn't claim the whole spell.
- **Which cards** (`domain.mjs busyHolds`): a ready task the pull would take, whether or not a build slot is free; In
  Progress, a build whose launch or relaunch waits (`runs.mjs unlaunched`), a paused build due to resume and one marked
  to rerun. The host's hold is read for the build's kind (`usage-gate.mjs onlyBusyHolds`): a usage pause or Pause board
  or hub that would still hold it once the host eases reads as that pause instead.
- **What wins**: a red fault on the line (a failed land, a logged-out Claude, a faulted lander) keeps it. A bumped card
  passes a busy host and a blocked one waits on its block, so neither reads the hold. Planners aren't held
  ([a busy host holds builds and landers, not planners](2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md)).
- **Landers** keep their grey "Landing held: host busy" line
  ([one land step decides a verified card's land](2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md)).
- **Derived, not recorded**: the line is read from the gate and the run-state files as the board is built, so it clears
  with the launch and leaves nothing to clean up.
