# A run works while its card's land or hand-back runs

Status: accepted, 2026-12-22 (lovek4d/kickflip#1834). Amends [Stale is a footer word after 15 minutes](2026-11-13-2030-stale-is-a-footer-word-after-15-minutes.md).

## Context

A land, and a rebase or CI fix run's `builder done`, run in a process of their own, which outlives the session that started it. The board's relaunch of a dead builder counted a running land as that builder working. The snapshot the page and the orchestrator's waits read did not, so a card read silent and asked for a restart while its land ran. A rebase or CI fix run's hand-back marked nothing: its run was relaunched into the worktree being tested, or read silent.

A build's own `builder done` no longer runs anything ([A builder hands off at once](2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)).

## Decision

- **One rule, `runningFinish`** (`board/land-marker.mjs`): a card is finishing while its landing marker, or a hand-back mark, names a live process. The snapshot's reading of each run's process, the relaunch of a dead builder and the relaunch of a dead rebase run all read it.
- **A rebase or CI fix run's `builder done` is marked** while it runs, apart from the landing marker: that marker refuses a second land and holds the card's finish, which a hand-back must not.

## Considered

- The hand-back holding the landing marker. A finish with no pull request takes that marker itself, and would refuse its own.
