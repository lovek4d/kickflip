# A builder that comes up ends a failed land

Status: accepted, 2026-12-31 (lovek4d/kickflip#2237). Amends [A stop ends a build at any point of its start](2026-12-23-1614-a-stop-ends-a-build-at-any-point-of-its-start.md), [A due launch is the board's until it fails](2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md) and [The owner stops any running agent, and it stays stopped](2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md).

## Context

A handed-back builder's check waited while its process stayed up, held by a background shell it had left. A resume waited on that process. A stop and a second resume worked, but the task then said "Its land failed: its run was stopped" with its builder running, and nothing the orchestrator could do cleared it.

The stop had failed a land that was only a check. The second resume settled the land while the record still read stopped, so it stayed failed, and nothing settled it again once the builder was up.

## Decision

- **A builder that comes up ends a failed land of its task.** A new build drops whatever land the task has (`runs.mjs startBuilder`). A resumed one, after a rerun, a cleared pause or the orchestrator's resume, drops a failed one as it is marked up (`build-resume.mjs builderUp`). A failed land nothing has resumed still shows until it is answered.
- **A stop on a build that is only being checked fails no land.** The build is only being checked while its land is under its check, fixing what the check found, or taken from the check by a resume, and has never been made ready to land (`land-records.mjs onlyChecked`). The stop drops the land, stops the check's process when one runs, and the build's record reads stopped and open, as a running builder's does, so the task waits as a stopped build and says so. `agent stop`, `item stall` and the owner's stop all do this, the owner's reading "You stopped the build"; a plain resume still leaves the check to end by itself ([A builder hands off at once](2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)). A land of a build made ready still reads failed, so no pass takes it again.
- **A handed-back run is finished.** A resume stops what is left of its process and everything it started, at once, whether its log ends on its result or not. A run a land or hand-back of the task's runs under is still left, and so is one closed with no hand-back until it has been finished for a minute.

## Considered

- Passing the record to the resume's settle as not stopped. A launch that fails puts the stop back, so the land would read as being fixed with no builder.
- Keeping the check-only stop's record closed and teaching the card to read it stopped. Every reader of a stopped build looks at open records.

## Known limits

- A handed-back builder stopped while it writes its last message loses that message.
