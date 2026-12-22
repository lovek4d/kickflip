# A board sets its own test script limits

Status: superseded by [each repo's test time limit adjusts itself](2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md) (lovek4d/kickflip#1840). Was accepted (#1636, owner 12/13: "30 minutes for lands and PR-push runs", "60 minutes for the nightly suite"). Amends [hub settings set the test time limit and test script priority](2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md), whose Test time limit was the only one.

## Context

The hub's Test time limit (15 minutes by default) bounds both kickflip's own node suite in a land and every board's `.kickflip/test` script. A board whose script runs swift test, SwiftLint and an Xcode simulator gate takes over 15 minutes cold, and the nightly suite always runs cold, in a fresh checkout: it was cut off on two nights running. Raising the hub's value to 60 would let a stuck kickflip land hang for an hour.

## Decision

- Two board settings in board.json, `test_minutes_land` and `test_minutes_nightly`, each 5 to 240 in steps of 5 as the hub's is, absent meaning the hub's Test time limit. `board.mjs settings set test-minutes-land <minutes|default>` sets one, and POST `/api/settings` takes them; there is no control on the page yet.
- They bound only a board's test script (test-runs.mjs `repoRun`, read as the run starts): `land` for a land, a PR push and `board.mjs test`, `nightly` for the nightly suite. A node test run keeps the hub's limit and its per-test and per-file limits, and the rerun rules for a run near its cut-off stay node-only: a script has no files to cut off.

## Consequences

- A board that sets neither runs as before.
- A board's slow script no longer pushes the hub's limit up for every board.
