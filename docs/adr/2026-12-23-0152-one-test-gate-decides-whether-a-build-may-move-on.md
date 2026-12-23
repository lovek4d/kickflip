# One test gate decides whether a build may move on

Status: accepted (lovek4d/kickflip#1911). Amended by [a build nobody wants any more leaves the test gate at once](2026-12-23-1830-a-build-nobody-wants-any-more-leaves-the-test-gate-at-once.md): the task is watched throughout, not only asked after the tests.

Amends [A launch pass saves each launch as it makes it](2026-12-22-1438-a-launch-pass-saves-each-launch-as-it-makes-it.md):
a pull request's push, too, asks its task again after its tests.

Keeps:

- [Every test run on the host waits in one line](2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)
- [A hand-back runs the change's own tests and the repo checks](2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
- [Every land keeps its times](2026-12-22-0610-every-land-keeps-its-times.md)

## Context

A build is tested when its builder hands it over, before it lands and before its pull request is pushed. Each of the
three put the same steps together by hand: the test turn, the wait for a busy host, the tests, the base's own failures,
the times and the tested mark. A fix to one didn't reach the others, and the pull request's had fallen behind:

- A test already failing on the base was excused at the hand-back and then refused the push after it.
- A task closed, sent back or taken back by its builder while its push was tested was still pushed, and its pull request
  opened. Lands had been fixed for this, pushes had not.

## Decision

- **`throughTestGate` (`board/test-gate.mjs`) is the one place that orders these steps.** The parts stay in
  `test-runs.mjs`. A caller names a purpose, the build and its task, and hands over how the branch is readied and what
  comes next.
- **What differs by purpose is a row of one table** (`PURPOSES`): a land, a push, a hand-back's check, a check that runs
  the whole set and a rebase run's. A row says whether it takes a turn, whether a pass marks the commit tested, whether a
  failure the base shares in another way is left to the land, and the words of its refusals.
- **The next step runs inside the gate, with the turn still held.** A land's is its fast-forward under the land lock. A
  next step that finds the base moved answers nothing, and the gate readies and tests the branch again in the same turn.
- **The task is asked again after the tests, whether they passed or failed.** One that no longer wants the build is
  refused as cancelled, whatever the tests said, so nobody is sent to fix it. A land asks once more under its lock.
- **A push holds no landing state**, so what it goes by is its card: closed, or, when a verified build waited as it
  started, that land gone or no longer waiting (`land-moves.mjs` `pushLost`). A rebase or CI fix run's push has no such
  land and is lost only when its card closes.

## Consequences

- A push excuses a failure the base shares the same way and says so in its output. It files no task for the base's fix, as
  a land does, and a test that fails on the base in another way still refuses it.
- A pull request's test run is still kept in no times.
- A land or push whose task closed while it waited for its turn still runs its tests before it stops, as lands did. The
  hand-back asks before it touches the branch.
- `landInTurn` takes the task as one object in place of a callback for each thing it was told.

## Considered

- One outcome object in place of refusals that carry marks: `finishCard` reads the same marks off refusals that never
  reach the gate, such as a missing worktree or a failed push, so it would have had two ways to be told no.
