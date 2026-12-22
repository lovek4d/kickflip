# The land tests setting is how many land runs share half the cores

Superseded by [one test suite runs at a time on the host](2026-12-22-0555-one-test-suite-runs-at-a-time-on-the-host.md): the setting, its turns above one and the split of the cores are gone.

Amended by [every test run on the host waits in one line](2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md): a turn is a slot in the land queue's ordered test line, and `landTurn`'s lock is gone.

Status: accepted (#1372, owner 12/04: "Split half the cores between them"). Amends [a land runs its tests one at a time and reaches fewer tests](2026-12-01-2334-a-land-runs-its-tests-one-at-a-time-and-reaches-fewer-tests.md) in its one-run-at-a-time point, and [the test runner caps concurrency to half the cores](2026-11-12-1600-the-test-runner-caps-concurrency-to-half-the-cores.md) in what a land's run takes.

## Context

The owner asked for a hub setting for the number of parallel landing suites. It existed: Hub settings' Capacity, Maximum parallel land tests ([land test runs take turns on the host](2026-11-16-0700-land-test-runs-take-turns-on-the-host.md)). Since #1295 a second host lock let one land's test run go at a time, so a value above 1 only let a second land rebase while it waited. That lock was there because two full runs at once, each on half the cores, filled the Mac.

## Decision

- **The host has as many test turns as the setting says.** worktree.mjs `landTurn` holds one of them: a counted lock (hub/locks.mjs `withFileLock`'s `slots`), with the same wait without a time limit, heartbeat, takeover from a dead holder and `waiting: another land is running its tests` line. A land's run, finish's PR push and the nightly suite take one.
- **The runs split half the cores.** A run in a turn starts half the cores divided by the setting in test files at once, at least one (`testConcurrency`), its rerun of failing files on the base too. The share follows the setting, not how many runs are live, since a running `node --test` can't be resized. A builder's own `board test` takes no turn and keeps half the cores.
- **The setting is read as a run asks for its turn.** A change applies to the asks after it.

## Consequences

- At 1, the default, nothing changes.
- Above 1, a run alone on the host still takes only its share, so it is slower than at 1.
- Just after the setting is lowered, runs that started under the higher value finish in their turns, and more than the new number can run until they do.
- A repo's own test script decides its own concurrency: it takes a turn and no share.
