# A land runs the change's own tests first

Status: accepted (#1443). Amends [A land runs its tests one at a time and reaches fewer tests](2026-12-01-2334-a-land-runs-its-tests-one-at-a-time-and-reaches-fewer-tests.md), whose affected files ran in one `node --test` run. Amended by [A land runs the repo-wide checks with the change's own tests first](2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md): the repo's checks join the first stage.

A land ran every test file its change affects at once: hundreds of files for a change to a widely imported module, and every file (about 22 minutes) for a change to a full-suite file. A test the branch itself added or edited, usually the one that covers the change and the likeliest to fail, failed only somewhere inside that run.

## Decision

`affectedRun` (board/worktree.mjs) runs the affected files in two stages:

1. The change's own test files: those among the affected files that it adds or edits since its merge base, committed, uncommitted or untracked (`ownTests`, board/affected.mjs, the set a builder's own test runs read). It says "testing the change's N own test files first", and the run's report starts "own tests, …", so the card's live line reads "Landing: own tests, N test files".
2. Once they pass, every other affected file, own files left out, said as "testing the other M test files the change affects" (or "testing every other test file, as <why>" for a full run), its report starting "other tests, …".

A failing own stage ends the run there with its failure, as any failing run did; the other files never start. The two runs answer as one: passed and failed counts summed, and the failures, failed files, signatures, log and hang from the run that failed, so `passTests`' rerun on the base and its refusal read the same fields as before. A change with no test files of its own, or whose own files are every affected file, runs once as before.

"Own" means added or edited, not only added: an edited test is usually the one covering the change.

## Consequences

- A broken new or edited test fails a land in seconds rather than after the wider suite.
- A land whose own tests pass pays a second runner start-up, a second or two.
- The land's retest after main moved goes through `affectedRun` too, so it runs in the same order.
- A repo with its own test script (`.kickflip/test`, a board's `scripts/test`) runs it whole, as before: the order is for kickflip's node test runs only. A builder's own test runs (`board test`) run only its own files and are unchanged.
