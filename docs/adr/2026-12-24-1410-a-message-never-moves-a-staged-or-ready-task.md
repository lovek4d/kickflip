# A message never moves a staged or ready task

Superseded in part by [only a cancel ends a task's Start](2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md): a request cancels the Start only once the owner confirms it, and a question stages a ready task with its Start kept.

lovek4d/kickflip#2007. A message on a ready task sent it back to staging, so the orchestrator judged it a second time and it could not start meanwhile. The owner (12/24): "Stop going back to staging from new messages, orchestrator can update the builder if needed. Only the cancel button should mechanically move it."

A first plan kept a ready task ready through a request or a question too, and held its start until that was settled. The owner: "Holding start is complexity, let’s just drop the staged/ready mark if one of those is tapped."

## Decision

- **A message** moves neither a staged nor a ready task, and doesn't delay its start. It waits on the orchestrator, which updates the notes, or tells the builder with `builder resume --quote` once the pull has taken the task. `stageReply` and `tapPlan`'s `reply` stage are gone.
- **Grill, Prototype or Visual** on a staged or ready task drops the mark (`planAgain`), and the owner's Start is owed again. A grill or prototype moves the task to its own phase. A visual has none, so the task goes back to its conversation, discussing, or backlog while the owner has written nothing on it, as a Cancel does. The thread's request buttons are live on such a task, and the server no longer refuses them on a staged one.
- **A question** the orchestrator adds on a staged task moves it to grilling, as one on a ready task does (`grillAgain`).
- **Cancel**, a skill's run and `item brief`'s refusal on a staged or ready task are unchanged.
- **`builder done` waits for any owner message the orchestrator hasn't acted on** (`refuseNews`), not only one sent since the build started: the pull can now take a task with a message still unread on it.

## Supersedes

- [A staged card moves only by the orchestrator's review](2026-11-19-1500-a-staged-card-moves-only-by-the-orchestrators-review.md), for requests and questions.
- In part [Staging, then ready](2026-11-07-0700-staging-then-ready.md), [Ready and staging moves are bare status lines](2026-11-08-0900-ready-and-staging-moves-are-bare-status-lines.md) (a Reply on a ready card stages it) and [A staged or ready thread draws a quiet Cancel in Implement's place](2026-11-17-1115-a-staged-or-ready-thread-draws-a-quiet-cancel.md) (the request row disabled until Cancel).

It extends [A ready task stays ready until it is pulled](2026-12-18-1200-a-ready-task-stays-ready-until-it-is-pulled.md).
