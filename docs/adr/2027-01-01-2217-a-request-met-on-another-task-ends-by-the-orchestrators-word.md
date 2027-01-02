# A request met on another task ends by the orchestrator's word

lovek4d/kickflip#2344, 2027-01-01.

## Context

The owner asked for a prototype on one task, and it was drawn on another. Words end no Prototype, Grill or Visual request, so the wait on the first task stayed open with nothing but a second drawing to end it.

## Decision

**`thread` and `reply` take `--covered-by <task>`.** It ends every Grill, Prototype and Visual request open on the task and links the two tasks. The Next of each such wait names it.

- It is the orchestrator's own act and is stored: the task keeps `covered {by, at}`, which ends each request made up to `at`. Nothing is read from the words. A request made since is open as any is.
- A brief the owner's tap owed goes too. A question it was tapped on reads open again, as [wherever a brief is dropped](2026-12-26-2255-a-request-ends-on-its-question-wherever-its-brief-is-dropped.md).
- A brief already written, and a planner already running, go on.
- It is checked before the message is posted, and refused on a task with no such request, for more than one task, and from anyone but the orchestrator.

## Rejected

- Ending the request at any answer in the thread. The owner asked to be shown something, and words alone are how a request is forgotten.
