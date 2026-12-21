# A land runs the repo-wide checks with the change's own tests first

Status: accepted (lovek4d/kickflip#1800). Amends [A land runs the change's own tests first](2026-12-05-2330-a-land-runs-the-changes-own-tests-first.md) and [Every land runs the whole-repo checks](2026-12-11-1430-every-land-runs-the-whole-repo-checks.md).

The whole-repo checks (file size, types, timers and the other scans) caused nearly half of the failed suites over a few days, and each was found only after a full run: they sat among the other affected files.

## Decision

board/test-map.json lists them under `checks`, apart from `core`. Every run includes both. `affectedRun` (board/test-runs.mjs) runs the checks with the change's own tests first, and the other affected files only once those pass. A new check that reads every file goes into `checks`; bin/skill-size.test.mjs is one.

The builder's hand-back and the land both go through `affectedRun`, so both stop early.

A first run whose failures are all excused by the base (they fail there too) still has to run the rest: it hands `passTests` the other files' run as `rest`, started once the failure is excused. Without it a red check on main would land every change without its other tests.

## Consequences

- A change breaking a check is refused in about the time the checks take, naming the failing test.
- A passing land pays a second runner start-up, as it already did for its own tests.
- A repo with its own test script runs it whole, as before.
