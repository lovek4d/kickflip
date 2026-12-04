# A land runs its tests one at a time and reaches fewer tests

Status: accepted (#1295). Amends [lands and builders run only the tests a change affects](2026-11-12-2104-lands-and-builders-run-only-the-tests-a-change-affects.md) and [the test runner caps concurrency to half the cores](2026-11-12-1600-the-test-runner-caps-concurrency-to-half-the-cores.md).

## Context

The suite took more compute than its tests need. A review of the land logs (~/.claude/kickflip/logs/land-*.tap) and the affected-set graph found that most of it went on which tests a land ran, not on how slow each was:

- Over main's last 40 commits the median land ran about 243 of 300 test files. One edge did most of it: shared/test-helpers.mjs imported board/server.mjs (for `startBoard`), and board/test-map.json maps server.mjs to all of board/public/. So every test that used any shared helper reran on any page change.
- A renamed or deleted file ran the whole suite before the check that lets a markdown file no test reaches run none. #1268 renamed one ADR and ran all 300 files.
- Each run takes half the cores (testConcurrency). Two full lands at once filled all 10 cores for about 500 s on 12/01, and that is what pushed builder-done from about 136 s to 677 s.
- The heaviest files run a whole land per test. Board commands already run in-process and the scratch repo is built once per file, so those were ruled out.

## Decision

- **`startBoard` has its own module**, shared/start-board.mjs, imported only by the tests that start a board server. shared/test-helpers.mjs no longer reaches the server or the page. affected.test.mjs checks that it doesn't. One test, board/questions-sheet-footer.test.mjs, had reached shared/colors.css only through that edge. It builds the path at runtime, so the test map names it.
- **A renamed or deleted markdown file is a changed file**, not a reason to run everything. Its old path joins the graph's files (a markdown file is read, never imported, so a test still naming it reaches it), a rename's new path counts as changed, and a markdown file no test names runs only the core. A renamed or deleted file of any other kind still runs the full suite.
- **One land's test run at a time on the host.** worktree.mjs `landTurn` holds the host's lock `~/.claude/kickflip/land-tests` (hub/locks.mjs, no time limit, renewed by heartbeat, taken over at once when its holder dies) around a land's run. That run includes the wait for a busy host and the rerun of failing files on main. A second land waits, saying `waiting: another land is running its tests` on its line, the way it says a busy host. prepareLand, finish's PR push and the nightly suite take it. A builder's own `board test` doesn't, since it runs only the files it changed. A bumped land takes its turn too: it can't stop a run already going, and starting next to it is what filled the host. A land inside a test run (KICKFLIP_TEST_RUN, or a node --test file's NODE_TEST_CONTEXT) takes no turn, since the run around it may hold the lock. Waiting there would deadlock.
- **Fewer lands in the heaviest files.** board-land.test.mjs's check that a land records its commit on the card shares the one-commit land's run rather than running its own. builder-done's bare origins set maintenance.auto false, so a push starts no git maintenance ([test repos run no background git maintenance](2026-11-16-1930-test-repos-run-no-background-git-maintenance.md)). The remaining lands in both files each check a different outcome (refused, held, pushed, rebased, conflicted), so they stay.

## Measurements

The affected set is computed with affected.mjs's own graph (testDependencies) over main's last 40 commits, counting the test files each commit's change selects (a broad change counts every file). It is computed, not timed.

| graph | test files | 25th percentile | median | 75th percentile | mean |
|---|---|---|---|---|---|
| main (acebab73) | 306 | 232 | 249 | 250 | 225 |
| this change | 306 | 127 | 209 | 233 | 180 |

File times, each file run alone with `node --test`, CPU as user plus sys from `/usr/bin/time -l`. They are provisional: the host was busy with other builds (load average 12 to 15).

| file | where | wall | CPU | tests |
|---|---|---|---|---|
| board-builder-done.test.mjs | main | 44 s | 36 s | 16 |
| board-builder-done.test.mjs | this change | 66 s | 31 s | 16 |
| board-land.test.mjs | main | 41 s | 31 s | 24 |
| board-land.test.mjs | this change | 38 s | 25 s | 23 |

Wall time moves with the host's load, and builder-done's rose while its CPU fell. Compare CPU.

## Consequences

- A page or CSS change reruns about a sixth fewer test files at the median and about half as many at the 25th percentile.
- Two lands no longer split the host between their runs. The second waits for the first, so lands finish one after the other instead of both slowly. A land's run can wait up to a whole other run before it starts.
- A test that starts a board server imports shared/start-board.mjs, not shared/test-helpers.mjs.

Superseded in part by [the land tests setting is how many land runs share half the cores](2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md): as many lands run their tests at once as the setting says, splitting half the cores.
