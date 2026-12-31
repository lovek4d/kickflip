# One place says what a stop or a restart does to a landing

Status: accepted, 2026-12-31 (lovek4d/kickflip#2271). Amends [A builder that comes up ends a failed land](2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md), [A builder's resume is decided by its build, not its task's lane](2026-12-31-0219-a-builders-resume-is-decided-by-its-build-not-its-tasks-lane.md), [One rule says what happens to a run that died](2026-12-31-1530-one-rule-says-what-happens-to-a-run-that-died.md) and [A card pause stops its builder at its next stopping point](2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md).

## Context

What becomes of a task's land when its run stops, resumes or hands back was worked out in each path that did one of those, from records partway through a change. That is how a land read failed with its builder running (lovek4d/kickflip#2237).

Some runs also never went on as they should once stopped or resumed, each reproduced by a test:

- **A paused rebase run.** Its task shows In Review, and only a paused build In Progress was resumed. The rebase pass, which didn't look at the pause, took its ended process for one that died, so it started a fresh agent while the block still stood and spent its one relaunch.
- **A landing agent that died, then was sent `builder resume`.** The words are marked on the lander's own record. The list of resumes due read the main build's alone, and the next land pass closed the lander's record with the mark on it, leaving the land as being fixed by nobody.
- **A paused landing agent whose process has gone.** The land pass took it for one that died and closed its record, so its pause held nothing and its session never went on.
- **A resumed landing agent that died again.** It was tracked as a main builder, so the build pass started it again as one.

## Decision

- **`landAfter` (`board/land-after.mjs`) says what a land becomes** from what happened (a build started, handed off, passed its check, came up, was stopped, left its fix, was stalled, or settled) and the task's records. It reads and writes nothing. `land-moves.mjs` asks it under the item file's lock and makes the move. Its test is a table.
- **A stop names what it stopped**: a running agent of the build's, a land's own process or its wait for its turn, or what the build had coming with no agent, its check or a resume. A build that is only being checked has no land after any of them, and its record reads stopped.
- **A pause goes by `canGoOn`, not the lane.** So a rebase run is asked to pause for a usage pause, stopped at the hard stop and resumed, as a build In Progress is. A task In Review takes no slot, so its resume waits for none.
- **A run that goes on by its own resume isn't one that died.** The rebase pass and the land pass leave a paused or marked run alone, its record open (`run-files.mjs` `buildNow`'s `resumes`).
- **A resumed run stays in the file of the pass that starts it again if it dies**: a rebase run's in `rebases.json`, a landing agent's in `landers.json`. The words a landing agent was resumed with stay there too, and go to the fresh one that takes over, or it would land the build with them undone.
- **An ask for Done holds a landing agent's resume** as it does a builder's ([A task asked for Done owes nothing about its build](2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md)).
- **The card's run now is its lander's while that alone is open, else its main build's** (`land-records.mjs` `runNow`). News, the list of resumes due and the waits all read that.

## Considered

- Moving a dead lander's words to the main build's record. The lander's session holds what the land hit, and `builder resume` already does that move for one with no session.

## Known limits

- A land that failed because its agent exited twice is still written by the pass that gave up on it: that is always a failure, with nothing to decide.
