# One test suite runs at a time on the host

Amended by [one heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): the turn is for any heavy job, a Build and a benchmark too.

Status: accepted (lovek4d/kickflip#1830, owner 12/21: "throwing out the parallel tests and just going with one at a
time, and then building out stacking as well later on")

Supersedes [the land tests setting is how many land runs share half the cores](2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md).

Amends:

- [Land test runs take turns on the host](2026-11-16-0700-land-test-runs-take-turns-on-the-host.md): the number of
  turns is one, not a setting.
- [Every test run on the host waits in one line](2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md): the
  line leads to one turn, and the land lock's own queue is read again after a wait is said, as the line's is.
- [Models and land tests are hub settings only](2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md): the
  land tests setting is gone from the hub too.

## Context

Hub settings' Maximum parallel test suites (`landTests`, 1 to 99) let several suites share half the cores. At 2, one
land kept moving main under the other, and a land whose main moved tests again: one task was fully tested 8 times. Each
suite also took only its share of that half, even when it ran alone.

## Decision

- **One test suite runs at a time, with no setting.** The Capacity row, its route and `landTests` are gone; the
  `drop-land-tests` migration removes the stored key.
- **A run takes everything the test runner allows**: `testConcurrency`, half the cores and at least two test files, the
  same number as at a setting of 1. No run is handed a share.
- **The short lock around taking the turn stays** (`landtest.lock`): two asks at once could each read the turn as free.
- **The land lock stays.** The turn alone doesn't cover the fast-forward: a land with nothing to test takes no turn, so
  two of those, or one of those and a land that has just tested, could move main at once. Making them take the turn
  would hold a tested land behind a whole suite. A stop also reads the lock to know a land is past stopping.
- **A land still checks that main hasn't moved.** A land with nothing to test, or a commit made by hand, can move main
  while another land tests; that land tests again in its own turn.

## Consequences

- Main moves under a testing land only from outside the line, so a land normally tests once.
- Lands go no faster than one suite after another. Testing several waiting lands together is separate work.
- `withFileLock` takes one holder again: the counted lock had no other user.
