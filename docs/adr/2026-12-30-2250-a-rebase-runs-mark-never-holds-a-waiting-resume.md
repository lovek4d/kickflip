# A rebase run's mark never holds a waiting resume

Status: accepted (lovek4d/kickflip#2169). Amends [The board rebases a conflicting PR with a headless run](2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md).

Amended by [a builder's resume is decided by its build, not its task's lane](2026-12-31-0219-a-builders-resume-is-decided-by-its-build-not-its-tasks-lane.md): the board no longer reads the lane to resume a builder or give it news, so the second decision below is gone.

A task with `rebase_run` and an open PR stays In Review, so a rebase run builds and hands back without moving. The board resumes a handed-back builder only on a task In Progress, and gave news only to a build of one. So after a rebase run handed back, `builder resume` marked its record, the lane moved the task back to In Review, and the builder never started. A refused merge or check resumed nobody, and the `lander` command dropped no mark.

## Decision

- While the main build's record is marked to resume (`rerun`), the rebase run holds no lane (`lane-of.mjs` `rebasingOf`). The task reads In Progress until the builder is up. `rebase_run` stays, so the resumed run is still the rebase run, and the task reads In Review again once it runs.
- News for a build (`builder-news.mjs` `newsBuild`) reaches a task In Review that has a rebase run, as it does one In Progress. So a refused merge resumes its builder, and notes added meanwhile reach it.
- A verified build waits on no resume that hasn't started. `builder verified` on a build's record, like the `lander` command, takes a mark not yet taken off it, and the thread says which words the builder never read ("Resume dropped, …").

## Consequences

- `builder resume` followed by `builder verified` before the builder is up lands the build as it was. The words are in the thread, not in a builder.
- A resume already being launched keeps its mark, and its builder holds the task as any open record does.
