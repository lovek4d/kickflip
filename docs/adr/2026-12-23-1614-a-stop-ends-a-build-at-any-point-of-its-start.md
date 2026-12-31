# A stop ends a build at any point of its start

Status: accepted, 2026-12-23 (lovek4d/kickflip#1932). Amends [Making a worktree never holds the board](2026-12-22-1835-making-a-worktree-never-holds-the-board.md) and [The orchestrator stops the board's own runs](2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md).

## Context

A stop was missed at three points of a start, and the build then ran:

1. While its worktree was made. Only the start's lock said so, and `builder stop` answered that the builder wasn't running.
2. Once its record was written and nothing launched, for as long as a pause or a busy host held the launch. The stop was refused, and a Done didn't keep the launch from coming.
3. For up to 15 seconds after a resumed build or a lander's session was spawned, since its process went on the record only once its session was named. A stop and a Done both missed it.

## Decision

`board/start-turn.mjs` owns a start until its agent's process is on its record.

- **A stop is written before it is answered.** `endStart` writes the stop's time beside the start's lock, then reads the record in an edit. The start reads that time in the edit that writes its record (`refuseStopped`). Whichever comes second sees the other. The time ends only starts asked for before it, so nothing has to clear it.
- **Every agent launch checks once more, in one place.** `headless.mjs launchClaimed` reads the run just before the spawn, and again around putting the process on the record. A run stopped or closed by then gets no agent, or its agent is stopped, and the launch answers `runEnded` beside "claimed elsewhere". A lander has no open record until it checks in, so its task says it: closed, or its land failed.
- **The process is on the record from the spawn** for a resumed session too, as it was for a fresh one.
- **A claim whose launch is under way stays with its launcher** when its run is stopped, or a second launch could win it.
- **Where the task goes.** A build stopped before its builder ever ran goes back to Todo with a refusal line, "Couldn't start: the orchestrator stopped it before its builder ran". The pull and the restarts leave it until a new Start or `builder pick`. A build that ran stays In Progress, stopped, and a rebase or fix run leaves its task In Review. A stalled build whose builder never ran goes to Todo as well, and the pull leaves a stalled task.
- **A stop sticks on a build with no process.** One that is paused, or whose process died, is marked stopped instead of refused, and its pause goes with it. `builder resume` takes the mark off.

## Two more stops (lovek4d/kickflip#1936)

A build with no open record still had a launch coming: a handed-back one marked to rerun, its resume held. And a
reopened task's restart moved it to In Progress after its start, so a stop between the two was undone.

- **A stop takes the rerun mark off** (`endStart`), and marks the closed record stopped, so nothing resumes the build
  until `builder resume`. The news stays on the record for that resume, and a land being fixed reads failed, or the land
  pass would take the build again. `takeRerun` takes the mark in an edit of the same record, so whichever comes second
  sees the other: a mark already taken leaves an open record, stopped as a running build.
- **A resume that doesn't launch gives nothing back to a stopped build.** Its hand-back and news return, the rerun mark
  or pause doesn't. That holds for a launch held or failed, and for one that answers `runEnded`.
- **A reopened task moves to In Progress before its build's start** (`rework.mjs restartReopened`), so a stop finds it
  where it finds any start, and sends it to Todo. A start that refuses puts it back, unless it was stopped or closed.

## Considered

- Opening the builder record before the worktree, so a stop finds it. A server that dies in between leaves a record that reads as a build still to come, and a stop would still need the check at the launch.
- Having the stop wait for the launch to settle, then stopping its process. A rebase run holds its claim while its worktree is made, so the stop could wait minutes. It waits only for a lander, whose claim is held for moments before the spawn.
- Marking the start's own lock stopped. A second start waiting its turn would then begin after the stop.

Amended by [a builder that comes up ends a failed land](2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md): a stop on a build that is only being checked fails no land.
