# One rule says what happens to a run that died

Status: accepted, 2026-12-31 (lovek4d/kickflip#2262). Amends [A dead headless builder is relaunched once](2026-11-04-1010-a-dead-headless-builder-is-relaunched-once.md), [One land step decides a verified card's land](2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md), [A run that ended well or ran on overage isn't a limit stop](2026-12-10-1356-a-run-that-ended-well-or-ran-on-overage-isnt-a-limit-stop.md) and [One launches-due list feeds the launch passes and the hold line](2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md).

## Context

Builds and lands each had their own code for "launch it again once, hand it back or wait", and a rebase run took a land's by passing its conflict off as a verification.

The relaunch pass and the launches due shared a build's rule but not what it read. The pass read the usage limit through `limitStop`, which Keep going covers, and the launches due read `runLimit`, which it doesn't. So with Keep going on, a build that died at the limit was relaunched by the pass while the launches due left it out, and a card held for a busy host had no line saying so.

## Decision

- **One rule, `runStep`** (`board/dead-run.mjs`), for a build, a rebase run and a land or check. Its answers are running, limited, fault, held and launch, and its test is a table of all three.
- **A build's record comes first** (`buildStep`): closed, stopped, paused and handed back are settled before the rule.
- **A land's own facts stay in `landStep`**: a failed land, a block, an open question, a worktree gone and GitHub's limit. It asks `runStep` what its lander's end comes to.
- **One look at a tracked build** (`board/run-alive.mjs` `trackedRun`), taken by the relaunch pass and the launches due, so Keep going covers a limit for both or neither.

- **Keep going covers every kind's limit.** A landing agent or rebase run that ended on a limit Keep going covers spends its one relaunch, as a build does, so the second such end hands it back. It spent none before, so with no extra usage left the board started it again at each check. A limit Keep going leaves, or a busy host's refusal, still spends none.

## Where the kinds still differ

These were so before, and are now lines in one rule:

- A build that ended on the usage limit pauses until the reset and resumes its own session. A land's or rebase's launch waits for the hold and starts afresh.
- A hold keeps a build's hand-back waiting. A land or rebase run that went twice is a fault whatever holds.

## Considered

- Storing a run's worktree on the run. This rule reads no worktree.
- An Unblock that only marks its task, with its build started as a launch due. That changes when and how the build starts, not what happens to one that died.
