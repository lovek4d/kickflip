# Every test run on the host waits in one line

Amended by [one test suite runs at a time on the host](2026-12-22-0555-one-test-suite-runs-at-a-time-on-the-host.md): the line leads to one turn, with no setting.
Amended by [one heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): the line (`holdingTurn`, board/turn-line.mjs) holds every kind of heavy work, and a `board test` that runs a repo's test script takes a turn in it.

Status: accepted (lovek4d/kickflip#1826)

Amends:

- [A land rebases when its test turn starts and keeps it through the fast-forward](2026-11-18-2300-a-land-rebases-when-its-test-turn-starts-and-keeps-it-through-the-fast-forward.md):
  the turn is the only one it waits for, and a land with nothing to test takes none.
- [The land tests setting is how many land runs share half the cores](2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md):
  the turns are the land queue's test slots, not a lock of their own.
- [A hand-back rebases onto its base when its test turn starts](2026-12-19-0900-a-hand-back-rebases-onto-its-base-when-its-test-turn-starts.md):
  it rebases after the wait for a busy host too.
- [Every hub limit takes the same turns](2026-11-19-0800-every-hub-limit-takes-the-same-turns.md): the test line has
  groups ahead of the boards' rotation.

## Context

Two limits guarded a land's tests under one setting. A land took an ordered test slot, rebased, then asked for a second
turn, a lock with no order that it shared with hand-backs, PR pushes and the nightly suite. Main moved during that
second wait, so the suite ran on a base that was already old: 9 of 74 land suites over two days, about 150 minutes. And
since the lock went to whichever process asked next once it was free, a verified land was passed by checks that asked
after it.

## Decision

- **One line.** `testTurn` (board/test-runs.mjs) is the only way to a turn: a land, a hand-back, a PR push and the
  nightly suite each take one slot of `holdingTestSlot` (board/land-queue.mjs), and none asks for a second. A builder's
  own `board test` still takes no turn.
- **Its order: bumped, normal, blocked, and in each of the last two the lands ahead of the checks.** A check is a
  hand-back's tests or the nightly suite; a PR push goes with the lands, as it finishes a verified build. Bumped runs go
  earliest bump first, whichever kind they are. Inside a group the boards take turns as before. Whether a task is
  blocked is read when it asks.
- **Nothing waits between the rebase and the tests.** A land and a hand-back wait for the turn, then for a busy host,
  then rebase and test. A land that tests again because main moved waits for a busy host again before it rebases.
- **A land keeps its turn through the fast-forward**, so at one suite at a time no hand-back starts inside it.
- **A land with nothing to test takes no turn**: its tested commit still sits on main, so it goes straight to the land
  lock. If main moves first, it joins the line.
- **A slot is taken under a short lock** (`landtest.lock`). Two asks could each read themselves at the head of the line
  when one arrived ahead of the other between a read and a write; the second lock used to hide that.

## Consequences

- With two suites at once main can still move during a land's tests, and the land tests again. The land lock at the
  fast-forward stays for that.
- A land that takes no turn can move main under a land that is testing, which then tests again. Waiting in the line
  instead would have cost the first land that run, so the number of runs is the same.
- Hand-backs wait while lands do. Each land was a hand-back first, so the lands ahead of one run out.
- A process still on the old code while this lands holds the old lock, which nothing reads any more, so for its last run
  one suite more than the setting can be running.
