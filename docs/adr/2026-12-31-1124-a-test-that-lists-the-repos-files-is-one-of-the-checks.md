# A test that lists the repo's files is one of the checks

Status: accepted (lovek4d/kickflip#2199). Extends [A land runs the repo-wide checks with the change's own tests first](2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md).

## Context

A test that lists the repo's files reads them by a listing, which no import or quoted path of its own leads the selector
to. Left out of `checks`, it runs only when a change happens to reach it. A change added a waiting git call, its land ran
no check of that, and main failed.

## Decision

- Every test that scans the repo's files, or a folder of its modules, is under `checks` in board/test-map.json, unless
  the files it reads already lead the selector to it.
- board/affected.test.mjs refuses a test that runs `git ls-files` on the repo, or a `readdirSync` of its root or a folder
  joined from it, and isn't listed.
- The guard can't tell a scan made through a helper or of a test's own folder. Those are listed by hand.

## Consequences

- Every hand-back and land runs these scans, and waits for them.
