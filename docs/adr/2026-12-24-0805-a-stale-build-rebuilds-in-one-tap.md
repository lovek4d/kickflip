# A stale build rebuilds in one tap, and an untested one says so

Status: accepted, 2026-12-24 (lovek4d/kickflip#1955)

This supersedes in part [one Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md) and [a stale build's buttons are gray](2026-12-23-1037-a-stale-builds-buttons-are-gray.md): the sheet's words for newer commits, and its two buttons.

## Context

[Builders commit first](2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md), so a build turns stale more often, and its commit may not have been tested. The sheet said "Kill, then Build to rebuild", though the hub already replaces a finished build on a plain Build.

## Decision

- **A stale build's sheet has Kill, Rebuild and Visit (stale), or Install (stale), on one row.** Rebuild asks nothing, as after a failure. No line says there are newer commits: Rebuild and "(stale)" already do (lovek4d/kickflip#2005).
- **"Not tested yet." shows in the sheet** in every state of the build while the builder's record is open, or while the task's land hasn't passed its check or is being fixed. It is read from those stored fields (`task-build.mjs` untested). A helper, a planner and an install build don't count.
- **It is a line, not a gate.** Build never waited for tests, and still doesn't.

## Consequences

The line is about the branch, not the commit that is up: a tested build goes back to "Not tested yet." when its builder resumes.
