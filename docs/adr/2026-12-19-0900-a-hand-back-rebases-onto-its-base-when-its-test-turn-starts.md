# A hand-back rebases onto its base when its test turn starts

Amended by [every test run on the host waits in one line](2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md): the hand-back waits behind the lands, and for a busy host before it rebases.
Amended by [a hand-back runs the change's own tests and the repo checks](2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md): only a hand-back that runs the whole set takes a turn and rebases.

Status: accepted (orchestrator's triage of the benchmark, 12/18)

Amends [A build hands back only once its land's tests pass](2026-12-10-1303-a-build-hands-back-only-once-its-lands-tests-pass.md):
the hand-back tests the branch on the base as it is when its turn starts.

## Decision

- **A hand-back rebases, then tests.** finish.mjs `testHandBack` rebases the branch onto the base it lands on (land.mjs
  `rebaseOnto`, the same step the land runs) inside its test turn, once the wait for a turn is over, then runs the
  tests. The pass marks the rebased tip tested, so the land of that tree on that base finds it `testedAsIs` and runs
  nothing.
- **A conflict refuses before any test runs.** The rebase is undone, the refusal names the files and nothing is handed
  back; the builder resolves it in its worktree and runs `builder done` again.
- **Nothing is rewritten without need.** A branch already on the base isn't rebased, and a repeated hand-back rebases
  only what main gained since the last one: the builder's commits stay its own.
- **Pull-request boards keep their path.** A board that opens pull requests tests on origin's base and pushes the
  branch for review, with no land of its own; its hand-back rebases nothing.

## Why

The hand-back tested the branch on the main it started from, and the land reuses that pass only when main hasn't moved
past the branch. A branch behind main was tested twice: 25 of 82 verified lands in a week, 414 minutes of tests. Waiting
for a turn is 45% of a land's time and main moves meanwhile, so the rebase waits for the turn, not before it.

Not fixed here: another land finishing while this hand-back's tests run. That needs lands tested on top of each other.
