---
status: accepted
---

# A task row's time is when it entered its lane

Amends [open lanes list oldest made first](2026-12-03-2348-open-lanes-list-oldest-made-first.md) and [each lane has one fixed order](2026-11-03-0223-each-lane-has-one-fixed-order.md): the time a task row draws is no longer the time its lane sorts by.

The owner (#1395): "Timestamp on each ticket row should be when the row entered that lane". Only In Progress and In Review had such a time; Todo drew when the card was made, and Done fell back to its latest activity.

Every card now carries `laneSince` (`board/domain.mjs` `laneSinceOf`), and the row's time line draws it alone. `sortAt` orders lanes and the time line never draws it. The move into a lane is the item's `lane_at` (`board/cards.mjs` `placeIn`), read only where the stored lane is the one the card shows in.

- Todo: the later of its making and its move into Todo. A phase change within Todo, such as a task going back to staging, is no entry.
- In Progress: its reopening or latest build start, else its move there.
- In Review: since it came into review, as before.
- Done: its close, else its move there.

A card with none of these draws no time rather than its latest activity. So no lane need read in order of the times on its rows.
