# Each question records who asked it and who resolved it

Each question in owner.json carries `asked_by` and `resolved_by`, in the actor shape of [Each thread line names who acted](2026-12-07-2300-each-thread-line-names-who-acted.md): a role, plus which run for an agent the board launched.

- The code sets both from the actor it runs as (`actorNow`), never from the question's JSON: `question add` refuses an `asked_by` field. A question staged while a planner runs keeps the planner as `asked_by` when it publishes later.
- `resolved_by` is set wherever a question resolves (`setResolved`, and a settle of a staged question). A planner's `question add` that follows or replaces an older question resolves it as that planner's run; the owner's Send, as the owner.
- A question written before this has neither field and shows nothing.
- The task's thread gets a `question-resolved` line, reading "Resolved: <the question>" fitted, with the question id kept in its `questions`, stamped with its actor, only where no line shows the resolve already: the orchestrator's `question resolve` without a thread note, and `question settle`. A resolve that carries its note to the thread (`--close`, `--implement`) and the owner's request from a question have their own lines.
- The questions sheet shows `asked by` and `resolved by` in small grey type (`askedBy` and `resolvedBy` on `ownerQuestion`'s view).
