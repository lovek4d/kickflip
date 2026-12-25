# Builder resume takes any task In Review or Done back

Status: accepted, 2026-12-25 (lovek4d/kickflip#2021)

Amends:

- [every lane move but into Done and out of Todo is the orchestrator's](2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md),
  whose `builder resume` refused a landed build with no reopening, one landing, and one whose worktree is gone;
- [builder resume takes an In Review task back to building on its open PR](2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md),
  which refused a merged or closed PR;
- [a reopened task whose work restarts goes straight to In Progress](2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md),
  where a worktree holding work that never landed refused the restart;
- [a card holds several PRs across repos](2026-11-03-1904-a-card-holds-several-prs-across-repos.md), where nothing took a
  PR off a task.

## Context

A landed task can wait In Review for the owner's check. When that check fails, `builder resume` refused it, since its
build had landed and nobody had reopened it, so the rework became a new task away from its notes and thread. The other
refusals each asked the orchestrator to know where a build had got to before it could send words to a builder.

## Decision

`builder resume <key> --text <t>` takes any In Review or Done task back to In Progress, for any reason. It works out
where the builder goes on (resume.mjs `sendBack`), and that is never a cause to refuse:

| The last build | The builder goes on in |
|---|---|
| never landed, its worktree there | its own session and worktree |
| never landed, its worktree gone | a new worktree on its branch, or from the base when the branch is gone too |
| landed or merged | a new build on a new branch from the base |
| landed, its worktree holding work that never landed | that worktree, brought up to the base on a new branch |
| its every PR closed unmerged | a new build on a new branch |

- **The words wait for a landing.** They are kept on the task (`resume_waits`), its thread says so, and words sent
  meanwhile join them. The board server's land pass takes them up before it starts any land (`resumeWaiting`), so the
  task goes back once the land ends, landed or failed.
- **A last run still going makes a new build wait the same way**, since the new build would run beside it. The pass ends
  a run that has finished but lives on, as before any resume (earlier-run.mjs).
- **Work that never landed is carried** (carry-work.mjs): the commits past what landed, and the uncommitted changes,
  move onto the base as it is now. Where they conflict they stay on their old commits, and the brief says to bring them
  up.
- **Closed PRs leave the task** for its `closed_prs`. A task reads Done while its every PR is closed, so the new build
  could not hold it In Progress with them there.
- **The task waits for nobody meanwhile.** Its wait for the owner's Done, Merge or check ends as it goes back, and
  starts again when the new build lands. Its owner step stays on it, and its ticket reopens.
- **A start that refuses puts it all back**, the carried worktree too.
- **`agent stop`, and the owner's Done, drop the words that wait.**

Still refused: a task in Todo, one In Progress with no build to resume, a blocked one, and a new build while the host is
paused or busy. Words already waiting outlast a block, a pause or a busy host.

## Considered

- **Refusing while the task lands**, as before. The orchestrator then has to watch for the land's end to send the words
  again, and they are lost when it doesn't.
- **Keeping the waiting words in the server's memory.** A restart of the board server would drop them.
