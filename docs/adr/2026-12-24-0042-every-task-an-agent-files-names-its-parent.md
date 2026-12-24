# Every task an agent files names its parent

`item add` took `--relate` or `--parent` as the answer to where a task came from. The wrong one passed, and with only
`--relate` the new task's notes still read "From" the first related task, so it looked filed right while its links said
Related to.

A task comes from somewhere unless it is new by nature, so:

- The orchestrator's `item add` on a board requires `--parent <key>`. There is no "none" and no flag to skip it.
- `--relate` is for tasks worth reading together. It is never required and never read as an origin, and a task given as
  both is kept as the parent only.
- New by nature, and so without a parent: the owner's New task and any other ask (`--from-ask`), an imported ticket, a
  handoff from another session, and what the board files by code.
- A task filed because of something the board itself reported names that event instead, with `--from-event <id>`. The
  board refuses an id that isn't a stored event of a board-sourced kind (`suite-passed`, for a release task), and keeps
  it on the task (`from_event`), so "no parent" is a stored fact and never a way round the rule.

This replaces the choice between `--relate` and `--parent` in
[A filed task links where it came from and the tasks it names](2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md)
and [item add writes the lead sections and names the source task](2026-12-04-2300-item-add-writes-the-lead-sections-and-names-the-source-task.md).
