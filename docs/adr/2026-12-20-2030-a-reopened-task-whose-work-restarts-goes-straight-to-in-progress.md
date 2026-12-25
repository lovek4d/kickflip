# A reopened task whose work restarts goes straight to In Progress

Status: accepted, 2026-12-20 (lovek4d/kickflip#1779)

Amended by [builder resume takes any task In Review or Done back](2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md):
an In Review task whose build landed restarts with no reopening, work left in the old worktree is taken up instead of
refusing, and `restartReopened` is now `restartBuild`.

Amends:

- [every lane move but into Done and out of Todo is the orchestrator's](2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md),
  whose `builder resume` took only an In Progress or In Review task and refused a landed or merged build;
- [builder resume takes an In Review task back to building on its open PR](2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md),
  where rework after a land, or on a merged or closed PR, was a new task.

## Context

Reopen moves a Done task to In Review, and a landed build had no way back to work: rework after a land was filed as a
new task, away from the task's notes and thread. The owner agreed that reopened work goes to In Progress, and picked "In
Review, as today" for a reopened task no work has started on.

## Decision

- **A reopen with no work stays as it was** (the owner's Reopen, `item reopen`): In Review, waiting for the owner's
  Done. It moves to In Progress when a builder starts on it.
- **`builder resume <key> --text <t>` restarts the work** (rework.mjs `restartReopened`) on a Done task, and on a
  reopened one in In Review with no open PR and no build since its reopening. In one step the task goes to In Progress,
  with no stop In Review, and its ticket reopens to the team's started state.
- **The rework is a new build**, not a resumed session: a new worktree from the base, and on a card whose work landed a
  new branch, `<branch>-<reworks>`, since the old name may still be on the remote with a merged PR. The finish opens a
  new PR (card-pr.mjs `cardPR` ignores merged ones) or lands again. The key, notes and thread stay. The brief carries
  the resume's words (`rework_run`) beside the notes.
- **The board server launches it**, from a `headless-builders.json` entry with no pid, as it launches a held build.
- **It takes a slot** under Maximum tasks in progress, without waiting for a free one, as a resume on an In Review task
  does.
- A task its owner step or release holds in In Review isn't Done, so this doesn't cover it.

The task still closes as any reopened one does: a direct land closes it, and with a PR it waits on the owner's Done.

## Considered

- Resuming the old builder's session. Its worktree and branch are gone with the close.
- Reopening as part of `builder start`. The words would have nowhere to come from, and the board launches no builder for
  a session's start.
