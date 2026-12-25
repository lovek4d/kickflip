# Loading a task for a change is named for it

Amends [A read finds an archived task where it lies](2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md).

## Context

The function that loaded a task also brought an archived one back onto the board, and its name, `loadItem`, said only
that it loaded. New code that only reads could pick it and bring finished tasks back again.

## Decision

- **`loadItem` is `loadToChange`** (`board/cards.mjs`), with no alias under the old name. ADRs written before this one
  keep the old name.
- **A helper that only answers from a task takes `readItem`** (`board/done-archive.mjs`), even one asked just before a
  change: the change brings the task back itself.
- **What still takes `loadToChange` without changing that task**: `shownCard`, since the board draws only the tasks in
  its item files; the check that a linked task or blocker exists, which brings it back for the open task's row; and the
  first load or check inside a command that goes on to write.
