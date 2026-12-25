# With Auto start off, only the owner's tap starts a task

Status: accepted, 2026-12-25 (lovek4d/kickflip#2035). Supersedes [the owner's build words stage a task](2026-12-12-0219-the-owners-build-words-stage-a-task.md).
Amends [Auto implement stages any task the orchestrator judges ready](2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md)
and, for `item implement`, [an agent names the owner's message by its event id](2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md).
Amended by [The board stores who let a task start](2026-12-25-0306-the-board-stores-who-let-a-task-start.md): after a
Cancel only the owner's own Start stages the task, whatever they wrote since.

## Context

With Auto start off, `item implement --quote <event id>` staged a task on a message of the owner's that asked for a
build. The board checked that the owner wrote it on that task; whether it asked for a build was the orchestrator's
judgment. The owner: "I'm thinking maybe we just drop that rule entirely. If the auto start setting is off, the
orchestrator should never start anything, just mark it as the next action and inform the user to tap start."

## Decision

- **Off, `item implement` refuses**, however plainly the owner's message asks for a build, and names the command to use
  instead: a thread line with `--implement`, which marks Start as the task's next step and tells them to tap it.
- **On, it stages what the orchestrator judges ready**, as before. It still refuses an open question, and a Start the
  owner cancelled with nothing written since.
- **`--quote` and its check are gone.** Nothing writes "Start on your words" any more; threads that have the line still
  draw it.
- **The owner's own taps are untouched**, Implement in New task among them.
- **A board rule is no exception.** The nightly release that a rule files waits for the owner's Start while the switch
  is off, as it did before.

## Considered

- **A reason in place of the quote**, kept in the thread and the record. It would let the orchestrator start any task
  with the switch off, which is what the switch is for.
- **One list of what waits for Start**, `OWES_IMPLEMENT` worked out from `HAD_IMPLEMENT`. They answer different
  questions. A task on a planner's round, or one being sorted, has had no Start and waits on none yet; read as waiting,
  a grilling task asked for Start would show Start in place of its questions. Both stay, and a test puts every phase and
  lane in one group: waits on a Start, has had one, or waits on triage or a planner first.
