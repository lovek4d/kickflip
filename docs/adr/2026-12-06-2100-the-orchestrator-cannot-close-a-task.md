---
status: accepted
---

# The orchestrator cannot close a task

Owner, 12/07, on auto mode's denials: "Maybe we should just not have any api for closing tasks, just marking done action needed? Can we scope down the commands to what would be safe anyway and allowlist those?" They picked "Yes: drop the close, allowlist the board-internal list".

Auto mode denied the orchestrator's `item set --done` on five tasks the owner had picked to close, as "Destructive or Unwanted Actions". Closing is the one board action that can't be taken back, and it was also the one a permission rule could not safely cover.

Decided:

- **`item set` takes no `--done`, `--split-into` or `--force`, and `handoff` no `--done`.** The orchestrator ends a task with `reply --close` or `thread --close`, which marks it waiting on the owner's Done. Done is the owner's tap.
- **The board closes a task only inside its own commands:** a land (`builder done`, `land`), a merge, the owner's Done and Reopen events, a ticket closed outside the board, and `item split`, which closes its parent as "Split into …" and moves the tasks waiting on it. These call the store's close directly; no flag reaches it.
- **`handoff` of a task leaves it open as a pointer.** The owner's Done closes it.
- **A reopened task's refusal went with the flag:** the orchestrator can no longer close one, so `checkNotReopened` is gone.
- **The allowlist stays the owner's.** The board-internal commands that are safe to allow, one rule per subcommand, are in the task's notes. No agent writes, scripts or drafts a rule.

[Board settings grant a board's session permissions](2026-11-03-1921-board-settings-grant-a-boards-session-permissions.md) is untouched. Whether the close comes back behind an "Autonomous" permission is the owner's later task, which would sit behind one permissions seam.
