# A board session refuses instead of prompting

The owner, 12/21, on an audit of the permission-prompt push: drop it, and have board sessions refuse instead of
prompting (lovek4d/kickflip#1821). The audit found one prompt in 30 days, which nobody answered. Builders, planners and
reviewers run `claude -p`, which has no dialog, so they never raised one.

This supersedes [a background session's prompts and questions come to the phone](2026-10-30-1516-background-sessions-prompts-come-to-the-phone.md),
[the permission hook waits for a slow hub to take its prompt](2026-11-13-2232-the-permission-hook-waits-for-a-slow-hub-to-take-its-prompt.md)
and [a joined board's prompts show on the board](2026-11-16-1930-a-joined-boards-prompts-show-on-the-board.md), and in part
[a headless board session asks on the board](2026-11-14-0646-a-headless-board-session-asks-on-the-board.md),
[a starting board shows its session's liveness, activity and prompt](2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md),
[a bell pushes every change on its task, and little else pushes](2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
and [one Action needed count, and a lane's mark is its lane's colour](2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md).

## Decision

- **Claude Code refuses the call.** `BG_SETTINGS` (`board/agents.mjs`) sets `permissions.denyInsteadOfPrompting`. A call
  that would wait on a prompt is refused at once, the session is told why, and it finds another way or asks on the
  board. `AskUserQuestion` isn't offered to it, and the ask gate, which refuses that and plan mode's tools, stays.
- **The prompt path is gone**: the hub's store, routes and push kind, the board's red strip, and the prompt and Always
  allow rows on the hub page and a starting course's row. With it go Allow once and Always from the phone.
- **Doctor asks for Claude Code 2.1.319**, the first version with the setting. An older one ignores it and stops the
  session on a dialog nobody sees, so `init` stops there too.
- **These refusals leave no red line on a card.** The PermissionDenied hook, which draws auto mode's denials, doesn't
  fire for them.
- **`hub/permission-hook.mjs` stays, refusing at once.** A session keeps the settings it started with, so one from before
  this still names that file. With the file missing, the session stops on a dialog, and the hub restarts a deaf session
  only while it is idle, so it would stay there. The file can go once every board session has started again.
  That stub is now gone (lovek4d/kickflip#2001).
- **`prompts.json` goes** by a hub migration.

## What was checked

On Claude Code 2.1.354, in throwaway background sessions with an `ask` rule: with the setting on, the call was refused
with the reason and the session went on to its next step; with a PermissionRequest hook whose file was missing, the
session stopped on the dialog.

Auto mode asks the person after 3 blocks in a row or 20 in all. That case was not run. Claude Code's
[permission modes page](https://code.claude.com/docs/en/permission-modes#repeated-block-thresholds) says "With
`permissions.denyInsteadOfPrompting` on, the turn ends after 20 consecutive blocked or refused calls."
