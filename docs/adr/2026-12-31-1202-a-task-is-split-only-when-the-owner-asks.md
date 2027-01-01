# A task is split only when the owner asks

Status: accepted, 2026-12-31 (lovek4d/kickflip#2278). Amends [a grill can propose splitting its card into a wave](2026-11-07-1216-a-grill-can-propose-splitting-its-card-into-a-wave.md), [splits and waves follow vertical slices with stated conflicts](2026-11-09-2200-splits-and-waves-follow-vertical-slices-with-stated-conflicts.md), [a split only splits, and each switch does its own half](2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md) and [the board lists the older tasks a new one may replace](2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md).

Extended by [a big build becomes a stack of PRs after it's built](2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md): the task stays one, and its PR is split.

## Context

Each task costs its own launch, reading, hand-back, check, verify and land, and every land shares one line. Builds were the bottleneck, and the board's own words kept making more tasks: a grill was told to propose a split wherever parts could be built apart, the wait on a build's calls said to file each problem found as a task, and filing asked only whether a new task made an older one unnecessary.

## Decision

- **A task is one cohesive feature or fix, whatever its size.** Being large is no reason to split it. Being in the same file is no reason to merge two.
- **No agent proposes a split.** `item split` and `item add --parent --split` stay, for when the owner asks.
- **A big task is grilled until it is well defined,** with the order to build it in written into its notes. One builder does it in that order.
- **Similar work goes into one task.** A problem a build found goes into an unstarted task about the same thing, and is filed only when there is none. A fix inside the same feature that the builder can still make goes back to that builder. Filing a task and checking a staged one both say to merge.

Nothing counts tasks or refuses one: whether two are the same feature is the orchestrator's to judge.

## Consequences

A big task lands all at once, so the owner waits longer to see any of it. The owner can ask for a split to get a part sooner.
