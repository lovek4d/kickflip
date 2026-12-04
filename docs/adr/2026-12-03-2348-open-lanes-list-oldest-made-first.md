---
status: accepted
---

# Open lanes list oldest made first

Amends [lanes list oldest first by arrival](2026-11-24-2330-lanes-list-oldest-first-by-arrival.md) and [each lane has one fixed order](2026-11-03-0223-each-lane-has-one-fixed-order.md): In Progress and In Review sort by when the card was made, as Todo does.

The owner (#1370): "change in progress and in review back to being oldest at the top, same as todo". Arrival in the lane was not that. In Progress read it from the latest build agent's start, so a relaunch or a fix round sent an old card below newer ones.

Every lane but Done now takes `sortAt` from the card's `created` (`board/domain.mjs`), and `laneOrder` (`board/public/ui-order.js`) is unchanged: bumped cards on top by earliest bump, the rest oldest first. Done still lists newest closed first.

The owner asked about order alone, so an In Progress or In Review card's time line reads as before, from `laneSince`: `progressSince` (its reopening, else its latest build start), else its latest activity, or `reviewSince` (when it came into review). Those two lanes therefore don't read in order of the times on their cards. This amends "the time line shows `sortAt`" in [each lane has one fixed order](2026-11-03-0223-each-lane-has-one-fixed-order.md).

Considered:
- `lane_at`, the recorded move into the stored lane: a relaunch would no longer move a card, but a trip to In Review and back, or a send-back, still would;
- the time line showing `sortAt`, the card's age, so a lane reads in order of its times: it changes what the owner sees, which they didn't ask for.

Amended by [a task row's time is when it entered its lane](2026-12-04-2100-a-task-rows-time-is-when-it-entered-its-lane.md): every row draws `laneSince`.
