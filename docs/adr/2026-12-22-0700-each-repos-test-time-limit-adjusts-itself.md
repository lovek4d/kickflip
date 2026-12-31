# Each repo's test time limit adjusts itself

Status: accepted (lovek4d/kickflip#1840)

Supersedes [A board sets its own test script limits](2026-12-13-1400-a-board-sets-its-own-test-script-limits.md) and the
Test time limit of [Hub settings set the test time limit and test script priority](2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md).
Amends [Test limits count from the last finished test](2026-12-01-1240-test-limits-count-from-the-last-finished-test.md):
a file's limit still does, a whole run's counts from its start.

Amended by [A kept test run is told apart by its id](2026-12-30-1700-a-kept-test-run-is-told-apart-by-its-id.md).

## Context

One number for the whole hub, 30 minutes on the owner's, stood for repos whose tests take one minute and repos whose
tests take twenty. It was set by hand, so it was right only on the day it was set. For node tests it counted from the
last finished test, so a suite that grew from four minutes to twenty never met it, and nobody was told. When a run did
meet it, the run was killed: work lost, with no one asked whether it was stuck or only slow.

## Decision

- **Each repo has one limit for its lands and one for its nightly.** A land, a hand-back, a PR push and `board test` take
  the first. It holds the whole run from its start, once it has its turn and the host has eased: every stage, and the
  rerun of its failing files on the base, whatever runs the tests. Both start at 5 minutes and may go below. They are
  kept in `~/.claude/kickflip/test-limits.json` by the repo's GitHub name, else its remote, else its folder, so two
  boards on one repo share them.
- **Past the limit the run goes on and its orchestrator is asked.** The wait is ahead of every other but
  [the owner's words and messages from outside the board](2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md),
  since the run holds the host's test turn. It names the files still running, the end of the output, the last ten runs' lengths and the
  files whose times grew the most. The task's thread says so, with a Stop for the owner.
- **One command answers: `test answer <task> normal|leave|stop --text "<why>"`.** Normal: the tests are only slow, and
  once the run ends the limit is its length plus 25%. Leave: this run goes on and the limit stays. Stop: the run ends,
  its output is saved, and its land or hand-back refuses as on a failure. Before normal the orchestrator looks for a bad
  pattern in what grew and files a task for one.
- **It comes down by itself**: when each of the last ten passing runs took under 75% of it, to the longest of them plus
  10%. Both ways round up to a whole minute.
- **With no answer the run stops** once 15 minutes have passed since it asked and since the orchestrator's transcript was
  last written. A transcript nobody can read counts as inactive.
- **A passing run counts as one of the ten only when it ran at least half of the repo's test files.** A land runs the
  tests its change affects, from a handful to all of them. Over this repo's 758 passing runs of four days, counting every
  one moved the limit 28 times down and woke the orchestrator 22 times; counting the larger ones, 6 and 8. A test
  script's run always counts. A run called normal counts whatever it ran.
- **A run that passes after its limit but before its answer keeps its wait**, so it can still be called normal: one just
  over the limit always ends before anybody can answer. A normal answer settles the other ended runs it covers.
- **The test runner writes when each test file's process began and ended**, in a file the run names
  (`test-file-times.cjs`). Node's TAP gives no file for a passing test, so neither a file's time nor what still runs can be
  read from it. The file's own process can't write its end when it is killed, as Node 22 does at the per-test limit, so
  the runner, which sees every exit, writes both (lovek4d/kickflip#1860).
- **The nightly has no task**, so its run is answered by the id its wait names, on the board whose run it is, and a stopped
  one is filed as any failed night.
- **The limits are read only**, in the Repo section of Board settings, with facts the hub or a board already keeps: the
  folder, the boards, main's last tests and the last nightly. No control, command or route sets one. A fact with no
  record leaves its line out.
- **The old settings go.** A board's saved minutes start its repo's limits, the larger of two boards'. The hub's own
  number doesn't carry over: it said nothing about any one repo.
- **Node's own limits stay**, 5 minutes a test and 10 a file with no test finishing, with no setting: they end a hung
  file by name, long before the orchestrator would.

## Consequences

- A hung run holds the test turn for up to its limit and 15 minutes more, and longer while the orchestrator is busy. The
  tasks behind it say what they wait for, as for any long run.
- A repo's first runs past 5 minutes each wake its orchestrator until one is called normal.
- A run outside any board, `board test` with no `--site`, has no limit, as nobody could answer for it.
- Main reads failed while a task a land filed for its own failing tests is open, even after later lands, since those
  pass over a failure that is main's.
