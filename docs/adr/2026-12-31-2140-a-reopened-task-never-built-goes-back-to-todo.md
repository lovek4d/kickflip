# A reopened task never built goes back to Todo

Status: accepted, 2026-12-31

Amends [a started card never returns to Todo](2026-10-29-1639-a-started-card-never-returns-to-todo.md) and
[a Done card stays Done when commented, and only Reopen moves it back](2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md).

## Context

A reopen put every task In Review. One closed unbuilt could then never be built: In Review owes no Start, `item set
--phase` takes only a Todo task and `builder resume` refuses one that had no Start. A batch of reopened tasks sat there.

## Decision

- **Never built** is a stored fact: no build's record, branch, PR (open or closed), push, land or merge (domain.mjs
  `neverBuilt`).
- The owner's Reopen and `item reopen` move such a task to **Todo**, discussing, its Start owed again, with the line
  "Moved to Todo: …". Its questions, notes, links and blocks stay. A task that was built still goes to In Review.
- The board server's lane settle moves a task an earlier reopen left In Review the same way.
- The task keeps `reopened_at`, so the Close switch leaves it to the owner, and once built it closes as a reopened task
  does. In Todo it reads as any Todo task.
- It delivered nothing, so `reopened_unbuilt` keeps the tasks waiting on it blocked until it closes, building or not.

## Considered

- Letting In Review take a Start. In Review means Claude or the owner has something to look at, and here there is nothing.
- Dropping `reopened_at`, so a merged PR closes the rebuilt task. The owner's Done would no longer stand between a
  reopened task and its close.
