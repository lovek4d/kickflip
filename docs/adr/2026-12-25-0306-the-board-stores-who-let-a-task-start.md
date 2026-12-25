# The board stores who let a task start

Status: accepted, 2026-12-25 (lovek4d/kickflip#2023). Amends [One module moves a Todo task between its
phases](2026-12-23-0158-one-module-moves-a-todo-task-between-its-phases.md), [Auto implement stages any task the
orchestrator judges ready](2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md), [With Auto
start off, only the owner's tap starts a task](2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md)
and [A new ask has a Start while it waits](2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md).

## Context

Only the owner's tap, or a switch they turned on, lets a task go ahead. Each path to staging, a build or a land worked
out for itself whether that had happened: from the phase, from the event log, from quoted words, or not at all. Some
paths missed it:

- a builder started on a task that reached In Review with a PR of its own, or was sent back to work there;
- Auto merge landed a build whatever had let it start;
- an ask's words could be edited after its Start by a process with no sign-in;
- an ask written into the log of a board whose server was down brought its own Start;
- a message posted under the owner's name lifted their Cancel under Auto start.

## Decision

- **A task stores its go-ahead**, `go_ahead {by, at}`. `by` is the owner's `tap`; a `switch` they turned on (Auto start,
  or the hub's auto update for an upstream merge); a `split`, for each part it stages with Auto start on; a
  `schedule`; a standing `rule` they approved; or `earlier`, for a task already past its conversation when the record came in.
- **`board/go-ahead.mjs` writes it and refuses without it.** `moveTodo` asks for it on every move to staging or ready,
  and takes it off a task that goes to any other Todo phase. Every builder start but the owner's own tap asks for it, in
  any lane, as does `builder resume` on a task In Review or Done.
- **It stays on a task past Todo.** A rework goes on the first Start, and no Done tap or reopening drops it.
- **An ask's Start is stored on its card**, as the ask is filed or as its Start is tapped. An ask the board reads from
  its log, rather than takes from its own signed-in post, has its Start checked against the hub's queue or the board it
  came from.
- **After a Cancel only the owner's own Start stages the task.** The Cancel is stored, `start_cancelled`, and Auto start
  leaves the task to them. A message no longer lifts it.
- **Auto merge lands only a task with a go-ahead**, whether the board lands its branch or merges its approved PR. Any
  other waits for the owner's Merge, their word on the finished work.
- **An edit to an ask's words needs the owner's sign-in**, as its Start does.
- **What builds nothing new passes**: planners, readers, landers, and the board's own rebase and CI fix runs on an open
  PR.
- **A migration gives every task already past its conversation the cause `earlier`**, the archive's too, so none that is
  ready, building or landing stops. A New ask that came with its Start keeps it, and a cancelled one stores the Cancel.

## Consequences

- Nothing writes `rule` yet. A standing rule such as the release's asks for the Start tap while Auto start is off, until
  the owner can approve a rule once.
- A new way to start a task needs a cause, and one that names none is refused.
