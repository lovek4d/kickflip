# What blocks a bumped task gets a soft bump

Status: accepted (lovek4d/kickflip#2219, owner 12/26: "maybe a soft bump separate from normal bump? Could just be another bucket", "A post bump bucket for tasks that block bumps")

Amends:

- [A bump says whether a task goes first, never where among the bumped](2026-12-22-1213-a-bump-says-whether-a-task-goes-first-never-where.md):
  a bump was a yes or no to every sort, and now the tasks that block a bumped one come between the two.
- [Force run is a group of its own, one step above a bump](2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md):
  a task's rank has one more step.
- [A bumped card shows an orange up arrow](2026-12-14-1240-a-bumped-card-shows-an-orange-double-chevron.md): a soft-bumped
  card shows the same arrow in grey.

Amended by [a soft bump is the bump's arrow in grey](2026-12-31-1956-a-soft-bump-is-the-bumps-arrow-in-grey.md): the mark
was the arrow as an outline.

## Context

A bump on a blocked task did nothing until its block ended, and what blocked it waited its normal turn.

## Decision

- **An open task is soft-bumped while an open bumped task is blocked by it,** through any number of tasks, all the way
  down. One with a bump of its own is bumped, not soft-bumped.
- **Every queue goes by forced, bumped, soft-bumped, then the rest,** each group in the order the queue has without the
  marks. It is one more step of `rankOf` (`board/public/ui-order.js`), so every queue that reads the rank follows.
- **It is worked out on each read and never stored** on a task. `softBumpsOf`, beside `rankOf`, does it for the board and
  for the page's drawing of a tap. It ends by itself with the unbump, the block, or either task closing.
- **Work already waiting in the host's line moves with it.** An entry there keeps its rank, so on each board change the
  board's server moves the ones whose task's rank changed (`settleRanks`, `board/owner-marks.mjs`).
- **It only orders.** It starts nothing: a blocker in backlog or discussing goes ahead there and still waits for its
  Start. It passes no pause, busy Mac or slot.
- **Force run passes nothing on.** What blocks a forced task is soft-bumped only when that task is bumped too.
- **The mark** is the bump's arrow in grey, naming the bumped tasks it blocks. A tap on it gives the task a bump of
  its own.
- **A blocker on another board isn't moved,** since a board orders its own tasks. A pull request or a condition has
  nothing to move. A task that can't be bumped, waiting only on its Done, isn't soft-bumped either.

## Consequences

- A soft bump's rank is 0.5. The host's line keeps ranks on disk, where 1 already means bumped, so entries and
  processes from before this read right.
- A card's rank is read from the board as built, not from its own events, since what it blocks decides it.
- A board's entry for the build slots names each task's rank and when it was readied apart. It held only the second, and
  only for a bumped task.

## Considered

- Counting a blocker as bumped. A task the owner bumped would then wait behind one they didn't.
