# Only the stored land says a task's land is running

Status: accepted, 2026-12-31 (lovek4d/kickflip#2294). Amends [A pure tap plan decides what an owner tap does](2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md).

## Context

Two things answered whether a task was landing: its stored land (`item.land`) and the phase of its thread's newest status line. The second is a guess from what happened before. On a reopened task that line was the old land's until the new build first reported, so a block in that window didn't ask the build to pause.

## Decision

- **A task is landing while its stored land is in the state `landing`** (`board/land-records.mjs` `isLanding`). Blocking, stopping, the usage pause, the owner's Done and a run's row all read it. No thread line decides anything.
- **A build being checked, waiting its turn or being fixed isn't landing**, so a block or a usage pause asks its builder to pause. That includes a landing agent that has yet to start the land, which refuses a blocked task anyway.
- **A push isn't a land.** A rebase or CI fix run that pushes in its own `builder done` is asked to pause like any build, and reads the ask only if its push fails. A stop of one still says it stopped a merge, by its hand-back's mark (`board/land-marker.mjs` `handBacks`).

## Considered

- `landUnderWay`, which also counts a check, a wait for a turn and a fix. A block has to pause a builder that is fixing.
