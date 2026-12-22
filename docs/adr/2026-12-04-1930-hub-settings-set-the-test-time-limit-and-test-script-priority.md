# Hub settings set the test time limit and test script priority

Status: accepted (#1386, owner 12/04: "Both settings", "Hub level, trying to move away from board settings that don't need to be"). Its Test time limit is superseded by [each repo's test time limit adjusts itself](2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md) (lovek4d/kickflip#1840). Amends [builds run at background priority](2026-11-18-0400-builds-run-at-background-priority.md) for a board's test script, and the fixed 15-minute cut-off of [land suites run side by side under a time limit](2026-11-05-0725-land-suites-run-side-by-side-under-a-time-limit.md) and [a land runs its repo's own test script](2026-11-21-2310-a-land-runs-its-repos-own-test-script.md).

## Context

A board whose test script is a cold `swift test` in a fresh worktree ran past 40 minutes at background QoS. Every land, PR push, nightly suite and `board test` cut a test run off at a fixed 15 minutes, and started it under `taskpolicy -b` (or the CPUWeight scope or nice 19), which a script can't lift from inside. Nothing let such a board land.

## Decision

- **Test time limit** (`testMinutes` in `~/.claude/kickflip/settings.json`, default 15, 5 to 240 in steps of 5), in Hub settings' Capacity below Maximum parallel land tests. worktree.mjs `nodeTests` and `scriptTests` read it as each run starts, when the caller passes no `limit`, so the land, the PR push, the nightly suite and `board test` all take it. A node test run is cut off once it passes with no test finishing, as before; a test script once it passes at all.
- **Test scripts at normal priority** (`testsNormalPriority`, default off), the On · Off control below it. On, `scriptTests` starts the board's test script without `backgroundArgv`. Builds, landers, planners, render checks, try serves and node test runs keep background priority: a node run's concurrency is sized for it (half the cores), and kickflip's own suite is one.
- **No board setting.** Both are the hub's, as Maximum parallel land tests is. A board's own test script limits now override the Test time limit ([a board sets its own test script limits](2026-12-13-1400-a-board-sets-its-own-test-script-limits.md)).

## Consequences

- At the defaults nothing changes.
- With normal priority on, a long test script competes with the board and hub servers for the Mac's CPU; the control's words say so.
- A run takes the limit in force as it starts; a change applies to the runs after it.
