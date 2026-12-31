# A split only splits, and each switch does its own half

Status: accepted, 2026-12-25 (lovek4d/kickflip#2022). Supersedes [a split's tasks start on their own only with Auto start on](2026-12-22-0617-a-splits-tasks-start-on-their-own-only-with-auto-start-on.md) on when a part is staged, and [a split's ticket waits for Done unless the Close switch is on](2026-12-23-0156-a-splits-ticket-waits-for-done-unless-the-close-switch-is-on.md) on the return to In Review. Amended by [a task is split only when the owner asks](2026-12-31-1202-a-task-is-split-only-when-the-owner-asks.md): no grill lists parts in a task's notes or asks about them.

## Context

`item split` closed the original as Done whatever the Close switch said, a way into Done with no tap and no switch. It staged the parts only when the original was staged, so Auto start alone didn't decide it. And with the Close switch off, the board brought the closed original back to In Review once its parts were done, only so that the owner's Done could close its ticket.

## Decision

`item split` files the parts as children of the original and moves the tasks that waited on the original onto them. Then each switch decides its own half, apart from the other:

- **Auto start on:** the parts are staged, whatever phase the original is in. **Off:** they file in backlog and each offers Start.
- **Close on:** the original closes as Done, with the line and the record any close on that switch leaves. **Off:** it stays open and offers Done. The command's last line gives the orchestrator the reply to post there, naming the parts.

What follows from it:

- **An original left open leaves staging or ready** and goes back to its conversation, so nothing builds what its parts build.
- **The Close switch keeps its refusals.** An original waiting on an owner step, and one an agent still runs on, offer Done even with the switch on.
- **The ticket closes with the owner's Done.** When the switch closed the original, its ticket closes once every part is done, while the switch is still on. Nothing comes back to In Review.
- **The original stores `split_into`**, the keys of its parts. A second `item split` is refused while one of them is open, since an open original no longer stops a repeated call from filing the parts twice. A pulled issue whose original has it closes as completed, not as "not planned": the parts do the work. It replaces `parts_done`.
- **The parts are listed in the task's notes, whole**, each with what it waits on. The question stays plain: Split as proposed, or Keep as one task. There are no ticks for some of the parts: the owner starts the ones they want and closes the rest.

## Consequences

- An original already closed by the old `item split`, or closed by the switch and then left with the switch off, keeps its ticket open when its last part closes, and the board says nothing. The owner closes that ticket, or reopens the task and taps Done.
- On another board, a task waiting on an original left open is unblocked by the owner's Done, not by the split.
