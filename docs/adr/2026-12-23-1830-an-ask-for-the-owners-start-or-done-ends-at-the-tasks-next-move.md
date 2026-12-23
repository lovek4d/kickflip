# An ask for the owner's Start or Done ends at the task's next move

#1922. The orchestrator's ask for the owner's tap (`waits_on_owner`, set with `--implement` or `--close`) held the phase and lane it was made in and was read only while the task was in both. Nothing took it off when the task moved, so an ask came back by itself: a task asked for Start, grilled, and back in its conversation showed "Tap Start" again, for a plan the grill had changed. The owner: "Why not just remove the mark with any movement on the thread? Doesn't it already do that? Aligning with ready to staged in a sense."

Amends rule A of [owner actions follow state, gone pushes close, stale taps are refused](2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md), whose mark no longer holds a phase and lane; what clears the mark in [`--close` marks a card waiting to be closed](2026-11-12-0800-reply-close-marks-a-card-waiting-to-be-closed.md); [an owner message clears every owner next](2026-12-10-1737-an-owner-message-clears-every-owner-next.md), whose rule now holds for everyone's words; and [one module moves a Todo task between its phases](2026-12-23-0158-one-module-moves-a-todo-task-between-its-phases.md), whose move ends the ask too.

## Decision

- **An ask ends at the next thing anyone says or does on the task**, and only a new `--implement` or `--close` makes another:
  - the owner's message, or a tap that acts on the task;
  - the orchestrator's thread line, reply, question or brief that doesn't ask for the tap again;
  - an agent starting on the task, or posting its report, answer, page, prototype or question;
  - a person's comment brought in from GitHub, Linear or Slack;
  - a move to another phase or lane.
- **What the board writes by itself leaves it**: Related to, Unblocked, a tag, a ticket made or commented on, a running agent's progress, a bot's comment. So do the notes and a block.
- **The line's stored kind decides, never its words** (`owner-ask.mjs` `endsAsk`). `cards.mjs` `appendThreadLine`, which writes every thread line, ends the ask on one that does. A bot's comment is stored with `bot`.
- **The ask is removed, not hidden.** The mark is `{on, at}`, and the board shows it whenever it is there.
- **The command that ended an ask says so** to the orchestrator and names `--implement` and `--close`, so one ended by a passing remark can be made again at once.
- **Backlog and Discussing are one conversation.** A task that passes between them by the owner's words or its Linear ticket hasn't moved, so that alone ends nothing.
- **The move an ask makes keeps it.** Asking for Done on a reopened task moves it to In Review, where Done is. That move is the ask's own effect.
- A migration removes the asks that were hidden by their phase or lane, so none shows up when the check goes.

## Considered

- **Removing the mark only on a phase or lane move.** No: a line that changes the plan within the same phase would leave the old ask standing.
- **Ending it on every thread line.** No: an Unblocked line or a tag says nothing about the plan, and nobody would know to ask again.
