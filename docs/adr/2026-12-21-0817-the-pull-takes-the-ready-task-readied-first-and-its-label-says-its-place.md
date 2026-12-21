# The pull takes the ready task readied first, and its label says its place

Status: accepted (#1793)

The pull took the oldest made ready task, so one filed weeks ago and readied just now went ahead of one readied
yesterday. The owner (12/20): "Should tasks be pulled in order of oldest ready? I think that would make sense to queue
against", then "just prioritize all bumped tasks over non bumped" and "priority within the queue becomes bumped >
normal > blocked, all are counted in the denominator, but the numerator changes to reflect actual order at the time".

## Decision

- **The queue is every ready task in Todo, in three groups: bumped, normal, blocked.** Each group goes by when its
  tasks were readied (the stored `ready_at`), the earliest first. When a task was bumped no longer matters, only
  whether it is. `board/pull-queue.mjs pullQueue` is the one order, which the pull and the label both read.
- **A blocked task is in the last group, bumped or not,** since the pull can't take it. So is one whose start was
  refused, until the refusal clears. Unblocked, it goes back to its place by its ready time.
- **The label reads "ready N/M"**, M every ready task and N the task's place now, and just "ready" when it is the only
  one. The server sets it on each build of the board (`queuePlace`), so it moves as tasks are bumped, blocked,
  unblocked, readied or pulled.
- **A task blocking one In Progress goes by its ready time like any other.** The three groups leave it no place of its
  own, and one ahead of its number would make the number wrong. Bump it to put it first.
- **Marking a ready task ready again keeps its ready time**, so a changed size doesn't cost it its place.
- **Across boards**, bumped tasks take the hub's free build slots by ready time too; the rest still take turns.
- **Todo keeps its order**, bumped first and then the oldest made. The owner: "No leave them where they are".

It supersedes the pull's order in [Hub settings get a Priority section, and the pull takes the oldest first](2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md),
"Ready blockers pull first" in [a blocked In Progress card takes no slot](2026-11-16-0300-a-blocked-in-progress-card-takes-no-slot.md),
and, for the pull alone, the earliest bump first in [a bump goes first in every queue](2026-11-19-0242-a-bump-goes-first-in-every-queue.md).

## Considered

- A migration to fill `ready_at` from the thread's ready line: every write that makes a task ready already stores it,
  and no ready task on the owner's boards lacks it, so it would change nothing.
- Leaving blocked tasks out of the count: the owner wants every ready task counted.
