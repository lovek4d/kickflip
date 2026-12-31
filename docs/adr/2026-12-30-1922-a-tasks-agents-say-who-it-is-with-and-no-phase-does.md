# A task's agents say who it is with, and no phase does

Status: accepted (lovek4d/kickflip#2184)

## Context

A Todo task being questioned, drawn or read into was stored in a phase of its own: grilling, prototyping or reading.
Since [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md) all three read
"discussing", and the live status says what an agent does. The stored phase was a second copy of what the task's briefs,
its agents' records and its questions already say, and it drifted: a task whose round was long over stayed in grilling,
and an agent's own brief and the move to its phase could each owe a brief for the one round.

The owner was asked whether to drop them fully, and picked "Yes, drop them fully".

## Decision

- **A Todo task is stored as triaging, backlog, discussing, staging or ready**, New being none. `item set`, `item add` and
  `item triage` refuse the three old phases and say to write a brief instead.
- **Which agent has a task is read, not stored.** `planner-turn.mjs` `plannerOn` says which planner a task in
  conversation is with: one whose brief is owed or waits to launch, one that runs or is to resume, or the one whose
  question is open. While it is with one the owner isn't offered its Start, and a tap drawn before that is refused as
  before.
- **Only the owner's request owes a brief.** No move does. A grill or prototype asked for or briefed, and a question put on
  a staged or ready task, has the task talked over (`todo-phase.mjs` `talkOver`): it reads discussing from then on, one in
  Backlog too. A reader's brief moves only a staged or ready task the owner asked it for. The owner taking their request
  back undoes it.
- **A planner's end moves nothing.** One that handed back its question or report ends an ask for Start or Done made while
  it ran. One that handed back nothing waits on the orchestrator (`unasked`) until a question, another run or the
  orchestrator's own words answer it.
- **A reader runs beside the task's work**, unless the task was filed for one (the reader request, `/research`). That
  task's briefs entry is marked `own`, and its reader is the task's work. A task whose work is a report still ends on
  `--close`.
- **A yes to a prototype question owes the prototype's brief** once no question is open, where it used to move the task.

## Migration

`agent-phases` stores each task in one of the three as discussing, the word it read, and as talked about, so it stays so. A
triage into the phase the task was in still owes its investigation. An earlier triage's phase stays as it was written.
Owed and written readers of a task in reading are marked `own`. In Progress has a reading phase too, a build's first step,
which stays.

## Consequences

- The `unplanned` wait goes. It caught a task in a planner's phase that no planner, brief or question carried, which can't
  be stored any more. A triaged task waits as `investigate`, and one left with no next step is held at the turn's end
  ([a turn never ends on a task left owing nobody](2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md)).
- The thread no longer gains "Marked as discussing" when a round ends, since nothing is marked. Old lines stay.
- A second reader on a task filed for one runs beside it, as on any other task.

## Considered

- **Keeping the phases as a cache of the agents' state.** Every start, end, stop, resume and undo would have to keep it
  right, which is the drift this removes.
- **Backlog for a task nobody but an agent wrote on.** The task would change its word as the board updated, and the owner
  who asked for its grill has talked about it.

## What it changes

Amends:

- [A builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md): discussing is
  stored as well as shown.
- [Every lane has phases](2026-11-11-1200-every-lane-has-phases.md): Todo's phases, and what `--phase` takes.
- [Research is a Todo phase its planner reports in](2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md):
  it is no phase, and its report moves nothing.
- [Research and review are one reader agent](2026-12-23-0100-research-and-review-are-one-reader-agent.md): a reader is the
  task's work only on a task filed for one.
- [One module moves a Todo task between its phases](2026-12-23-0158-one-module-moves-a-todo-task-between-its-phases.md): no
  move owes a brief.
- [A planner that ends without its question waits on the
  orchestrator](2026-11-11-1300-a-planner-that-ends-without-its-question-waits-on-the-orchestrator.md): the wait ends on
  the orchestrator's words too, where it ended on a new phase.
