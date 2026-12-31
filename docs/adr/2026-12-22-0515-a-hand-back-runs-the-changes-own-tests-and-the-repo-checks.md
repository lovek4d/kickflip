# A hand-back runs the change's own tests and the repo checks

Status: accepted (lovek4d/kickflip#1828)

Amended by [only lands, benchmarks and Builds take turns](2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md): no hand-back runs the whole set, and one in a repo with its own test script runs no test.

Amends:

- [A build hands back only once its land's tests pass](2026-12-10-1303-a-build-hands-back-only-once-its-lands-tests-pass.md):
  the hand-back runs the first stage of the land's tests, not all of them, and marks nothing tested.
- [A hand-back rebases onto its base when its test turn starts](2026-12-19-0900-a-hand-back-rebases-onto-its-base-when-its-test-turn-starts.md)
  and [Every test run on the host waits in one line](2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md):
  that rebase and that turn are only for a hand-back that runs the whole set.
- [A failed land resumes its builder](2026-12-04-0900-a-failed-land-resumes-its-builder.md): the builder gets the whole
  refusal, not its first line.

## Context

Over 21 hours, 60 hand-back runs and 67 land runs, about 20 minutes each, went into 34 landings. The hand-back's pass
was meant to spare the land its run, but main had nearly always moved by then, so the land ran everything again.

The hand-back ran the land's tests because four builds in a row had failed their land on repo-wide checks no builder
had run. Those checks are the first stage of a land's run
([A land runs the repo-wide checks with the change's own tests first](2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md)),
so a hand-back that runs that stage still catches them.

## Decision

- **A hand-back runs the first stage and stops**: the repo's checks and the test files the change adds or edits
  (board/test-runs.mjs `checksRun`, which picks them as `affectedRun` does). A failure refuses the hand-back as before,
  and one the base shares is excused, judged on the commit the branch left the base at.
- **It marks nothing tested**, so the land always runs the full set, on an unmoved main too.
- **It takes no test turn and doesn't rebase.** A stage of a minute or two would otherwise wait behind 20-minute runs.
  It waits for a busy host, as `board test` does. With no rebase it changes nothing in the worktree, so it can't move
  files under another run there.
- **Two hand-backs still run the whole set**, in a turn, and mark a clean pass:
  - a repo with its own test script, which can't be split;
  - a rebase run, which hands back what it couldn't fix: the orchestrator needs all of its failures.
- **A failed land tells the builder which tests failed.** The news it is resumed with is the whole refusal: each failing
  test, its file and its error. The thread line and the card keep the first line.
- **`board test --file <test file>`** runs the named files in place of the change's own. The resumed builder is told to
  rerun the failing files with it, since they can be outside its change and its next hand-back would not run them.
- **The builder's brief says why** it runs no full suite: the board runs it when the task lands.

## Consequences

- A test outside the change that the change breaks is found at the land, after the orchestrator verified the calls. The
  builder comes back to fix it, and keeps the verification.
- So is a conflict with main.
- A stage can run beside a land's suite, each with half the cores, as `board test` already could.
