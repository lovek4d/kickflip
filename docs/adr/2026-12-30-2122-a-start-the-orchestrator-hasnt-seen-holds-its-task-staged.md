# A Start the orchestrator hasn't seen holds its task staged

Amends [A message never moves a staged or ready task](2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md) (the orchestrator's question can be refused once) and [A phase change within Todo writes no thread line; only requests do](2026-11-16-1800-a-phase-change-within-todo-writes-no-thread-line.md) (a move out of staged or ready writes one).

Amended by [one check stops the orchestrator acting over what the owner did unseen](2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md): an unseen Start is one of the task's `owner_acts`, not `start_unread`, and refuses every command that changes the task.

Superseded in part by [only a cancel ends a task's Start](2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md): a question is no longer refused for an unseen Start, which it keeps, and the orchestrator's move out of staging writes "Cancelled Start" with why.

lovek4d/kickflip#2196. The owner tapped Start while the orchestrator was reading a task's code, and its next `item set --phase discussing`, decided before the tap, took the task out of staging six seconds later, with no line. Only the owner could put it back.

## Decision

- **The board stores that a Start is unread.** An owner's Start sets `item.start_unread` to its time. The orchestrator is handed it when a staging wait it opened is printed to it (a wake, or `waits`), when it reads the Start's words with `inbox read`, or when it sorts or readies the task itself. Any other cause of a go-ahead is one the orchestrator made or filed, so none is unread.
- **Its own move out of staging is refused while unread.** `item set --phase discussing`, `question add`, and a message's `--questions` refuse, naming the Start and its time and printing the staging step. The refusal hands it the Start, so a rerun goes through, as in [Sorting an ask refuses an edit the orchestrator hasn't read](2026-11-12-1300-sorting-an-ask-refuses-an-edit-the-orchestrator-hasnt-read.md): sending a staged task to a reader or another round is its call.
- **Only the orchestrator is refused, and handed.** The owner's Grill, Prototype, Visual and Cancel taps move the task as before. An agent's `waits` hands the orchestrator nothing.
- **A move out of staging writes a "Marked as discussing" line**, whether `item set` or a question made it, so a Start is never taken off in silence.

## Considered

- **Comparing the Start with the last time the waits were printed.** The watcher keeps one time per session, for its last wake, and a blocked task has no staging wait to print.
- **Refusing until the wait is printed, the refusal handing nothing over.** A blocked staged task has no staging wait, so it could never be moved.
