# Force run is a group of its own, one step above a bump

Amended by [only lands, benchmarks and Builds take turns](2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md): in the host's line it goes ahead of the owner's taps on Build and of the entries placed by hand.

Amended by [what blocks a bumped task gets a soft bump](2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md): soft-bumped is one more rank, between bumped and none.

Status: accepted (lovek4d/kickflip#2195, owner 12/29: "force run should be another Q bucket. They shouldn't interrupt each other", "Maybe a new bucket is sensible, like bumped but one step higher")

Amends:

- [Force run runs one task past every hold but the limit itself](2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md):
  its heavy work went beside the bumped tasks', and its lane and the orchestrator's waits didn't move for it.
- [A bump says whether a task goes first, never where among the bumped](2026-12-22-1213-a-bump-says-whether-a-task-goes-first-never-where.md):
  the forced go ahead of the bumped.

## Context

The board's launches already took forced tasks before bumped ones. The host's line of heavy work knew only whether a
task goes first, so a forced task could wait there behind several bumped ones that had asked earlier.

## Decision

- **A task has one rank: on Force run, bumped, or neither.** `rankOf` (`board/public/ui-order.js`) gives it, 2, 1 or 0,
  to the page and the server alike. A task on both ranks as forced.
- **Every queue a bump orders goes by it**, through `byRank` (`shared/turns.mjs`): the host's line of heavy work, the
  land queue, the board's launches, the pull, each open lane, and the orchestrator's waits. The owner's words on any task
  still come ahead of a forced task's other waits.
- **Within a rank, nothing changes.** Forced tasks go among themselves in the order each queue has without the mark: in
  the host's line, by when each was asked for, whichever board it is on.
- **Force run on or off, or a bump, moves the task's waiting heavy work at once,** to its rank as it then stands. A bump
  of a forced task leaves it forced, and turning Force run off leaves a bumped one bumped.
- **It stops nothing that runs,** forced or not.
- **What goes ahead of a bump still goes ahead of Force run** in the host's line: the owner's taps on Build and the
  entries an orchestrator placed by hand.
- **It still takes no slot** of Maximum tasks in progress. The owner, asked whether it should: "Yes, it builds beside
  the others".

## Consequences

- An entry of the host's line keeps its rank in `first`, where an older kickflip wrote true or the bump's time. Both read
  as bumped. A process of an older kickflip still waiting there reads a rank as going first, so it takes a forced entry
  for a bumped one until it ends.

## Considered

- A second flag beside `first`. Each reader would have to know which of the two wins.
- Stopping the running job for a forced one. It throws away that job's minutes, and the owner wants neither to interrupt
  the other.
