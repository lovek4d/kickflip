# A builder's resume is decided by its build, not its task's lane

Status: accepted (lovek4d/kickflip#2242). Amends [A rebase run's mark never holds a waiting resume](2026-12-30-2250-a-rebase-runs-mark-never-holds-a-waiting-resume.md) and [Builder resume updates a running builder or resumes a handed-back one](2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md).

## Context

The board started a handed-back builder again, and gave a build news, only when its task's lane was In Progress. So any rule that held a task in another lane turned its resumes off, and nothing said so. A rebase run's task, held In Review, was one (lovek4d/kickflip#2169), fixed with an exception of its own.

## Decision

- Whether a build can go on is read from its record and its task's unfinished land (`land-records.mjs` `canGoOn`): it runs, handed back, is marked to resume or was stopped, or its land is unfinished.
- News for a build (`builder-news.mjs` `newsBuild`) and the board's list of resumes to start (`domain.mjs` `launchesDue`) both read that. A task's lane says only where it is.
- A closed task, Done as stored or as the board shows it, resumes nobody. A blocked task's resume waits out its block, and a hold holds its launch, as before.
- The In Review and rebase run exception in `newsBuild` is gone. `rebasingOf` still reads a marked rebase run's task as In Progress, where `builder resume` moves it, but no launch depends on that.

## Consequences

- A notes section added now reaches the record of a handed-back or stopped build of a task in Todo or In Review too, where it waits for a resume. A new build reads the notes themselves.
- A check or a land that fails on a task stored outside In Progress resumes its builder.
- `builder resume` still picks what it does from the lane: it refuses a task in Todo, and moves one In Review or Done back to In Progress.
