# A filed task waits in Backlog until the owner writes on it

Status: accepted, 2026-12-21 (#1805)

Amends [Every new ticket starts discussing](2026-11-15-1000-every-new-ticket-starts-discussing.md): a new ticket starts
in Backlog. Decided from stored fields, by
[Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md).

## Context

Every task filed or sorted for a conversation read discussing, so the tasks the owner was talking about sat among the
ones only filed: follow-ups, a split's parts, pulled issues, their own asks once answered. Nothing on the board told the
two apart.

## Decision

**Todo has a Backlog phase between triaging and discussing.** A task waits there from when it is filed until the owner
writes on it.

- **One stored fact decides.** `talked_at` is when the task was first talked about: the owner's first message or answer
  after it was filed, or a planner's finished round. A task in conversation reads discussing with it and backlog without
  it (`board/lane-of.mjs conversation`). Nothing clears it, so a task never goes back to Backlog by itself.
- **The owner's words move it, as they are recorded.** Every path their words take, the page, Slack, Linear
  and GitHub, appends its events through `board/talked.mjs recordEvents`, which reads the author from the event's stored
  fields. What waits on the owner on that task, and what it was triaged into, move with it, so an Implement ask isn't
  dropped by the move.
- **Only a message or an answer counts.** Opening, reading, bumping, blocking and a bare tap don't. The ask a task was
  made from doesn't either: the owner's own asks wait in Backlog, once answered, until they write again.
- **The orchestrator never picks between the two.** `--phase discussing` stays the one word it passes, for
  `item add`, `item set` and `item triage`, and the board files the task in whichever phase it is in.
- **Every step works from Backlog as from Discussing**: grill, prototype, research, visual and Implement. A finished
  round returns to Discussing. A cancelled Implement returns the task to the phase it had.
- **Its word is grey**, as discussing is, and its Implement, Done, questions and unread mark show as they do there. The
  Todo header counts it beside discussing.
- **Existing tasks move once**, by the same rule, in the `backlog` migration. The board keeps its events for 30 days, so
  a task older than the oldest one kept stays in Discussing: whether the owner wrote on it can't be told.

## Considered

- **A `--phase backlog` for the orchestrator to pass.** It would have to judge whether a task has been talked about,
  which the board already knows.
- **Working the phase out on every read, storing nothing.** The events it would read are dropped after 30 days, so a task
  talked about would slip back into Backlog.
- **Refusing a tap drawn just before the move.** The task's version counts the two phases as one, so an Implement tapped
  as the owner's own message moves the task still goes through.
