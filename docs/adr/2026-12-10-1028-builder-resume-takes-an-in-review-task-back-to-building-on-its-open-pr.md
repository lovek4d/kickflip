# Builder resume takes an In Review task back to building on its open PR

Status: accepted, 2026-12-10 (#1349)

Amended by [every lane move but into Done and out of Todo is the orchestrator's](2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md):
an In Review task with no PR resumes too, unless its build landed; `reworkOnPR` is now `reworkInReview`.

Amended by [a reopened task whose work restarts goes straight to In Progress](2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md):
rework after a land is no longer a new task; it reopens the task and starts a new build.

Amended by [builder resume takes any task In Review or Done back](2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md):
a merged or closed PR, or a worktree that is gone, refuses no longer; `reworkInReview` is now `goOn`.

## Context

[Builder resume updates a running builder or resumes a handed-back one](2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md)
took only a task In Progress. Once a task's PR opened, its build record closed and the task sat In Review, so rework
asked for on the PR (a reviewer's change, the owner's second thought) ran outside the board.

## Decision

`builder resume <key> --text <t>` on an In Review task with an open PR (resume.mjs `reworkOnPR`):

- moves the task to In Progress at once, its thread saying "Moved to In Progress: its builder resumes on its open PR #n";
- marks its build's record `rerun {at, from, text, pr}` with the text as news, so the board server resumes the
  builder's own session, as for a handed-back build, in the worktree and branch it kept. The brief says its finish
  pushes to that PR and the task goes back to In Review (headless.mjs `rerunBrief`);
- its builder done goes through calls and verification as any build's, and pushes to the open PR
  (finish.mjs `sendForReview`), which moves the task back to In Review. No second PR opens.

The task's owner step stays on it throughout: nothing in the resume or the finish clears it.

domain.mjs reads a main build marked `rerun` as a run, so the card reads In Progress from the mark until the board
resumes the session, and no settle pass moves it back to In Review in between. `newsBuild` takes a record marked to
rerun, so news (an owner message the orchestrator relays) joins the resume.

It refuses, saying why:

- an In Review task with no PR: on a board that lands without pull requests, as the hub's does, In Review means the
  build landed, so there is nothing to push to;
- a task whose PR merged or closed;
- a build with no Claude session the board launched, a block on the task, and a worktree that is gone.

The builder-resume command moved from runs.mjs to its own module, resume.mjs.

## Consequences

- Rework on an open PR stays on the board, with the same builder, branch, worktree and PR.
- Rework after a land, or on a merged or closed PR, is a new task.
