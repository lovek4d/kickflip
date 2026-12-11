# A land reruns main's failures on the commit it tested on

Amends [A land reruns an untouched failing test on main](2026-11-14-1530-a-land-reruns-an-untouched-failing-test-on-main.md).

A land whose tests fail reruns the failing files on main (`test-runs.mjs` `failingOnBase`) to tell main's own failures
from the change's. It named main by its branch, so the rerun checked out whatever main was when the rerun started. When
another task landed main's fix while the tests ran, the rerun read the fixed main, found the files passing there, and
sent the land back for a failure that was main's, not its own.

## Decision

- **A land resolves main to its commit once it has rebased** (`land.mjs` `prepareLand`) and reruns main's failures on
  that commit: the one the change sits on and was tested on.
- **A hand-back does the same with the base it tests against** (`finish.mjs` `testHandBack`), resolved as it starts.
- **A main that moved stays the retest's business**: the fast-forward finds main moved, and the land rebases and tests
  again, judging that run's failures against its own base commit.

## Consequences

- An excuse compares the change's run with main's run on the same main commit, whatever lands meanwhile.
