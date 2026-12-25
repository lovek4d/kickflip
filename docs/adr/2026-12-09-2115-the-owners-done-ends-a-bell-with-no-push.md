# The owner's Done ends a bell with no push

Amended by [every close goes through one place, which stores why](2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md): `owner_closed` is now the stored cause `tap`.

Superseded by [a bell pushes every change on its task, and little else pushes](2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md), which keeps this rule.

[A bell on a card pushes at every stage of its task](2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md)
made Done the bell's last push: "<ref> landed" or "<ref> is done". When the owner taps Done themselves, that push tells
them what they just did. Owner: "moving a task to done should remove it's bell along with the final notification that
it is changing lanes", and asked which change, they picked "When I tap Done myself, send no push; clear the bell and
its earlier phone notification quietly".

- **The owner's own Done is read off the item, not by timing.** The owner's Done tap (`card-done`) closes the item with
  `owner_closed`, which only their Reopen takes off. The built card carries it as `ownerClosed` while it is in Done, and
  `domain.mjs bellStep` lists a belled Done task with it under `quiet` instead of pushing.
- **A quiet end clears the bell and withdraws its earlier push.** The board server clears the bell first (`cards.mjs
  endReminder`), with a "Bell ended with your Done" line, then withdraws `reminder-<key>` (`hub/push.mjs withdraw`): a
  push still queued is dropped, and one already sent is closed by a `{close: tag}` push, which alerts nothing.
- **Every other Done still pushes.** A land, or a Done the orchestrator or the task's own close makes, sends the bell's
  last push as before. The orchestrator's one-event "when it's done" reminder is not a bell and keeps its push.
