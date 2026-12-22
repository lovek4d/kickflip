# A rebase run hands back with its tests still failing

Status: accepted (lovek4d/kickflip#1817). Amends [A build hands back only once its land's tests pass](2026-12-10-1303-a-build-hands-back-only-once-its-lands-tests-pass.md) and [A rebase run typechecks the apps it touched](2026-12-21-2240-a-rebase-run-typechecks-the-apps-it-touched.md).

A rebase run that can't fix a failure is told to record a judgment call and run `builder done`, which hands the task to the orchestrator. Once its rebase had finished, the hand-back ran the tests first and refused on the failure, so the run could neither push nor hand back, and ended without telling anyone why.

## Decision

While a card has `rebase_run`, a hand-back whose tests or typecheck fail, or hang, goes through. Nothing is pushed and the branch is not marked tested. The run's record keeps the refusal, the failing tests named (`failing`), and `builder calls` prints it under the calls.

The card's field and the test result decide this, never the words of a call. Every other build keeps the refusal: its builder can stay and fix it.

## Consequences

- A rebase run with a judgment call recorded for something else hands back on a red run too, without first being made to fix it. The orchestrator reads the failures with the calls.
- Uncommitted changes still refuse the hand-back.
