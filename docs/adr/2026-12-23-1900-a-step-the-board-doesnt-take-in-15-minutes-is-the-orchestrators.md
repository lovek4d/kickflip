# A step the board doesn't take in 15 minutes is the orchestrator's

Amended by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): 10 minutes, and a stuck task's restart, the `unowned` wait's, is one of the steps.

Amended by [a due launch is the board's until it fails, and the failure is stored](2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md): a resume no builder takes gets the `launch` wait too, after 10 minutes, in any lane.

2026-12-23

Amends [a wait is timed from when the orchestrator owes it](2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md): a land the board could start now is no longer in the board's hands for good.

## Context

A reopened task's verified build sat for over seven hours. The orchestrator's waits listed it the whole time, as a checking wait in the board's hands, which wakes nobody. It trusted the board to take the step, with no time limit.

The owner: "Curious, shouldn't this catch in the general nothing is waiting or happening check?"

## Decision

- **A wait on a step the board could take right now is owed once it has been free for 15 minutes** (`REWAKE_AFTER`), counted from when nothing held it. It then wakes as any wait does, and its Next says to find why the board didn't take the step, take it by hand and file the cause.
- **The steps.** `board-steps.mjs` marks them: a land or check the land pass would start (`landStep`'s `launch`), a land fix's marked resume, and the launches due (`launchesDue`) that no other wait speaks for, which get a `launch` wait: a queued planner, a brief's agent, a launch never made, a rebase run, a CI fix run, a paused build's resume, a helper and a build's relaunch.
- **A held step carries no time.** The stored list keeps since when the step was free (`freeSince`). A check that finds it held drops that, so the 15 minutes start over when the hold ends.

## Rejected

- A separate check for a verified build that isn't landing: the general waits already listed it.
- Timing from stored facts on the card: a lander that exits, a usage pause that lifts and a busy host that eases leave no time on the card. What the checks saw does.
- Marking the step in `owedFrom`: it has one build's facts and no memory of the last check.

## Left out

- The ready tasks the pull would take: [a ready card the pull passes over waits on the orchestrator](2026-12-10-2345-a-ready-card-the-pull-passes-over-waits-on-the-orchestrator.md), after 10 minutes.
- A card In Progress with nothing building it, which is the unowned wait's, and a resume no builder takes, which is the resuming wait's after 5 minutes.

## Known limits

- The card's own lines still read the wait as the board's after it is owed. The waits list, the wakes and the Active waits sheet read it as owed.
- A board server that was off counts the time it was off for a step that was already free when it stopped.
