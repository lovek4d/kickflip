# Every land runs the whole-repo checks

Amends [Lands and builders run only the tests a change affects](2026-11-12-2104-lands-and-builders-run-only-the-tests-a-change-affects.md).
Amended by [A land runs the repo-wide checks with the change's own tests first](2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md): the checks are listed under `checks`, not `core`.

A land runs the tests its change reaches through imports, plus board/test-map.json's `core`. A check that reads every
source file in the repo imports none of them, so no change reaches it: a land that broke it passed, and main failed
after. On 12/10 four lands broke main this way, through polls.test, source-size.test (twice, once from two
in-flight branches whose size ceilings merged by their minimum) and temp-dirs.test.

## Decision

`core` holds every test that scans the whole repo's sources rather than named files:

- shared/source-size.test.mjs (every source under 48 KB or its ceiling)
- board/temp-dirs.test.mjs (every test temp dir through tempDir)
- shared/polls.test.mjs (every poll loop registered)
- shared/no-sync-node-spawn.test.mjs (no test spawns node synchronously)
- board/timer-free.test.mjs and shared/typecheck.test.mjs, already there

A new check that reads every file goes into `core` with it.

## Consequences

- Each land runs these, about 12 s more on an idle host, nearly all of it temp-dirs.test's fixture test of what counts
  as a test source; its whole-repo scan is under a second.
- board/ticket-paths.test.mjs also scans every source in one of its tests, but the file is mostly per-ticket fixtures
  and runs far longer, so it stays out; a change to tickets/ reaches it.
