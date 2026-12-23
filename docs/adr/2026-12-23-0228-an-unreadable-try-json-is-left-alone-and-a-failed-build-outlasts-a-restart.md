# An unreadable try.json is left alone, and a failed build outlasts a restart

Status: accepted, 2026-12-23 (lovek4d/kickflip#1907). Applies [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md) to the hub's builds, and amends [one Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md).

## Context

The hub read a board's `data/try.json` once and then saved it whole. A read that failed at the hub's start stood as "no builds", and the next save wrote that over the file. A hub restart also dropped a website's failed build, and with it the red button and the orchestrator's wait.

## Decision

- **The hub takes a board up only once its `try.json` reads** (`hub/try-state.mjs`, inside `sureRead`). Until then nothing of that board is saved, built or served; each poll tries again, and a tap is refused with the reason. A throw would have stopped the hub starting, so the other boards go on.
- **What a dead hub left running is stopped when the board is first taken up**, at the start or later, and always before its first build.
- **The task's button says Can't tell** while the board server can't read the file, and does nothing when tapped. It shows on a task with a worktree or an install link, since which tasks have changes is in the file.
- **A failed website build is kept through a restart**, until a new build replaces it or its task is Done. It holds no port or slot and is never started by the restart.
