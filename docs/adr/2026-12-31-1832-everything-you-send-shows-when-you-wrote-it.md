# Everything you send shows when you wrote it, by one rule

lovek4d/kickflip#2296. A New task written with no signal showed when it reached the board, in New and on its card, while
its first message showed when it was written. The owner: "Can this just be a field we apply to any and all
messages/requests so this comes for free?"

The field was there: every event and owner's line a send writes keeps `made`
([A task's sends go in the order written, and each line shows when it was written](2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)).
Each reader chose between it and `ts` for itself, and what was made from an event dropped it.

## Decision

- **One function says when something was written:** `whenWritten` (`board/public/ui-icon-text.js`, which the page loads and
  `board/requests.mjs` runs for the board), `made` or else `ts`. Whatever shows a time for the owner's words, or orders
  them as written, asks it: threads, New's rows, cards, answers and requests on a question, a task's Original task note,
  `inbox read`, `item thread` and the thread a builder's brief holds.
- **What is made from an event carries its time.** An answer, a request and a thread line take its `made` (`madeOf`,
  `board/made.mjs`). A task filed from an ask is `created`, and in its lane since (`lane_at`), when the ask was written,
  set once as the task is made. An ask sent on to another board arrives there with the time it was written.
- **`ts` stays the arrival,** for what must miss nothing: what is new to the orchestrator, unread marks, waits and how long
  they took, and a repeat within 30 seconds. A New row's "waiting…" counts from it. Text for an agent names the arrival
  too where that was over a minute later.
- **A move shows when the board made it.** A Done or Reopen tapped offline has its thread line at the tap, and its card's
  time in the lane from when the board took it, since `closed_at` also says which messages the close answered.
- **The test goes by the page's table of taps** (`board/send-times.test.mjs`), which must describe every kind the page
  sends, so a new kind is tested without anyone adding it there.

No entry in `board/shapes/` is due: a copy saved before reads by its arrival, as it did.

## Considered

- **`ts` as the written time, the arrival beside it.** Every reader of what is new would have to change, and one missed
  would skip a late message in silence, where one missed here shows a wrong time.
