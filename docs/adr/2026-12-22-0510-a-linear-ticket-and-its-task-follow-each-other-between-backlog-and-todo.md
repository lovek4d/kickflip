# A Linear ticket and its task follow each other between Backlog and Todo

Status: accepted (lovek4d/kickflip#1824)

Amends:

- [A filed task waits in Backlog until the owner writes on it](2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md):
  a ticket's move in Linear moves its task too, and is the one thing that clears `talked_at`.
- [One ticket layer arbitrates every ticket action](2026-11-19-1700-one-ticket-layer-arbitrates-every-ticket-action.md):
  a move to Todo takes an unassigned ticket without assigning it.
- [A Linear board pulls in open issues of its project](2026-11-28-0330-a-linear-board-pulls-in-open-issues-of-its-project.md):
  a pulled issue in Todo lands in Discussing.

## Context

The board's Backlog holds the tasks only filed, which is what the owner keeps Linear's Backlog for. The board moved a
ticket from In Progress on, so a ticket stayed in Backlog while its task was discussed, and a ticket someone planned in
Linear left its task in Backlog here.

## Decision

**A ticket is in Backlog while its task is, and in Todo through every later Todo phase.** A task not sorted yet, or past
Todo, stands for neither (`board/lane-of.mjs ticketPlace`).

- **The hub's Linear comment poll settles the two** (`tickets/ticket-phase.mjs`), with one read for every ticket a
  Linear board's Todo tasks hold.
- **A person's placement in Linear wins.** A ticket in Todo takes its Backlog task to Discussing. A ticket moved from Todo
  back to Backlog takes its Discussing task to Backlog, where the owner's next words move both on again; a task further
  along stays, and so does the ticket. The board never moves a ticket to Backlog.
- **The task remembers both places as the poll last left them**, in `ticket_placed`. That tells a ticket a person moved
  back from one still waiting on the task's own move, and keeps the board's own move from reading as a person's.
- **Only these two states move, told apart by Linear's state type**, backlog and unstarted, never by name. The board
  picks the first unstarted state in the team's order. A ticket in triage or any later state is left alone.
- **The ticket layer's assignee rule decides whether the ticket moves.** Someone else's is left, said once in the thread.
  An unassigned one moves and stays unassigned, since Todo claims no work.
- **A ticket kickflip makes starts in its task's place**, not in the team's default state, which would otherwise read as
  a person's placement.
- **A failed move is kept as the task's ticket retry**, as every other ticket move is.

A GitHub board has neither state, so nothing changes on it.

## Consequences

- A team with no Backlog state has every open ticket in Todo, so its tasks with tickets never wait in Backlog.
- The first poll after this lands moves the tickets of tasks already being discussed from Backlog to Todo.
- An Implement cancelled on a Backlog task, once its ticket has reached Todo, leaves the task in Discussing.

## Considered

- **Moving the ticket as the owner's words are recorded.** Their message would wait on Linear, and the poll would still be
  needed for the other direction.
- **Reading who moved the ticket from its Linear history.** The two remembered places answer it without another query.
