# Each land behaviour is tested at one seam

Status: accepted (lovek4d/kickflip#1818)

Amends [The suite keeps one test per path and splits the board CLI tests](2026-11-05-2240-the-suite-keeps-one-test-per-path-and-splits-the-board-cli-tests.md)
with the seam each part of a land is tested at.

## Context

The tests that run whole lands were 28% of the suite's test time. A conflict with main, a moved main, a failing suite
and "tested once" were each asserted in four to eight files, and every one of those lands started the node test runner
on a scratch repo, whether or not the test was about it. `finishCard` made its own test run, so a test of what a failed
land does to its task had to plant a failing test file.

## Decision

- **Each land behaviour is asserted at one layer.**
  - `land.mjs`, through `landInTurn` with real git and a scripted test run: the refusals, squash, subject and trailers,
    rebase, conflict, moved main and what is tested once (`land.test.mjs`, `land-queue.test.mjs`,
    `land-upstream-merge.test.mjs`).
  - `finishCard` with a scripted test run: what each outcome does to the task (`land-on-broken-main.test.mjs`,
    `late-calls.test.mjs`, `land-moves.test.mjs`).
  - The board command: arguments, refusals, printed lines, and one real land end to end with the node test runner
    (`board-land.test.mjs`, `board-builder-done.test.mjs`).
  - The server: that it starts the lander (`one-land-owner.test.mjs`).
- **`finishCard` takes its test run**, `tests: {runTests, runOnBase}`, as `landInTurn` does. The repo's own run is the
  default; the scripted answers in `board-fixture.mjs` (`passing`, `failing`, `failingOnMain`) are the second adapter.
  How a run's failures are told apart from main's stays `suite-run.test.mjs`'s.
- **A scratch repo's tests are a stub script that passes.** A test about the node test runner asks for a repo without it,
  `scratchRepo({ nodeTests: true })`.

A behaviour is still met by tests at other layers on their way to something else, such as a conflict that hands a tapped
Merge to its lander. Those assert what their own layer does with it.

## Considered

- Keeping the real runner everywhere and only merging tests: each remaining land would still start node's test runner for
  a test that passes whatever the change is.
- A script the scratch repo runs for every outcome: a failure shared with main can't come from a script, whose failures
  name no test file.
