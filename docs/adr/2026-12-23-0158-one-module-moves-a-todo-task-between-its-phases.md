# One module moves a Todo task between its phases

Status: accepted, 2026-12-23 (#1914). Applies [A card stores its lane and facts replace
statuses](2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md) to the phases inside Todo, on the
pattern of [A card holds one land state](2026-12-18-1230-a-card-holds-one-land-state.md). Amended by [The board stores who
let a task start](2026-12-25-0306-the-board-stores-who-let-a-task-start.md): a move to staging or ready needs the task's
go-ahead, which any other phase takes off. Amended by [a task's agents say who it is with, and no phase
does](2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md): no move owes a brief.

## Context

A lane move was one function (`cards.mjs` `placeIn`), but a phase change inside Todo was written by hand wherever one
happened: staging, a planner's end, the owner's request, a brief, a question on a ready task, Cancel, an answer to an
ask, a held start, `item set` and each way a task is filed. Each cleared its own part of what goes with a phase, so a
grilling task could keep `ready_at`, and a readied one `staged_at`. Nothing read those leftovers, but what ready, staged
or leaving Todo means was corrected in one place at a time, again and again.

## Decision

- **`board/todo-phase.mjs` `moveTodo(item, to, how)` is the one way a Todo task changes phase**, a new task's first phase
  included. Its callers name the phase and never the fields.
- **`TODO_PHASES` says what a task carries in each phase**: the field that holds when it entered it (`staged_at`,
  `ready_at`), and whose unwritten briefs stay. A move takes off everything the phase doesn't carry, whatever phase the
  task came from, and always the marks of a newly filed task (`unfiled`, `filed_held`). A task already in the phase
  keeps the time it entered it.
- **A task back in its conversation owes only the owner's own requests.** `item set --phase discussing`, the
  orchestrator's own send-back, drops those too.
- **Whether a task may move stays with the callers**: who may stage, ready or cancel, and the refusals' words. The table
  names no allowed moves, since the owner's Start, a held start and `item set` between them reach most phases from most
  others. A phase the table lacks is a hard error.
- **Two writers stay outside it.** `placeIn` writes a phase with its lane, and a task that returns to Todo takes back the
  phase it left with that phase's time. `lane-of.mjs` `talk` and `untalk` swap backlog and discussing on the owner's
  words. Done's clear (`blockers.mjs` `clearReady`) stays with the blockers it takes off.
- A test refuses a phase, its times or the newly filed marks set by hand in any other board file.

## Consequences

- A new phase is a row, and what leaving ready clears has one answer.
- No migration: the leftovers on stored tasks are read by nothing, and each goes with the task's next move.
