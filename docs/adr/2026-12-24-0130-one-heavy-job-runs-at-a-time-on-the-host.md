# One heavy job runs at a time on the host

Status: accepted (lovek4d/kickflip#1948, owner 12/24)

Amended by [only lands, benchmarks and Builds take turns](2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md): checks, test scripts and `turn` commands hold no turn, tasks on Force run go before the taps, and benchmarks go after the lands.

Amends:

- [One test suite runs at a time on the host](2026-12-22-0555-one-test-suite-runs-at-a-time-on-the-host.md): the one
  turn is for any heavy job, not only a test suite.
- [Every test run on the host waits in one line](2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md): the
  line holds Builds, repos' own test scripts and `turn` commands too, and has groups ahead of the bumped.
- [One Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md): a Build no
  longer always starts on the tap; it goes next.
- [A bump says whether a task goes first, never where](2026-12-22-1213-a-bump-says-whether-a-task-goes-first-never-where.md):
  this line can also be ordered by hand.

## Context

Test suites already took turns, but nothing else did. A Build, a repo's test script run by a builder and a benchmark
each ran beside a land's tests, so the suites went past their time limits and the timings measured nothing.

## Decision

- **One turn, one line, whichever board's.** It is the line test runs waited in, grown (`board/turn-line.mjs`,
  `holdingTurn`; the files are still `landtest.*`), not a second queue. A land's tests, a check's, a repo's test script,
  a Build and a `turn` command each hold it while they run.
- **What the board runs takes its turn in code; the rest is asked for.** The builder's, planner's and reader's briefs
  and SKILL.md say to run heavy commands as `turn -- <command>`. No guard stops one that doesn't.
- **The order**: the owner's taps on Build as tapped; entries placed by hand; bumped tasks; lands; then checks, test
  scripts, Builds an agent asked for and `turn` commands by when they were asked. Boards take turns inside a group, and
  a blocked task's entries go after those, as before. Last is a base branch's build the owner didn't start, which other
  work stops ([The base branch's own build gives way to all other work](2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)).
  For every other entry, nothing passes the head and no tap stops the holder.
- **A Build waits, then holds the turn until its web server answers**, or until an app build's script ends. It builds
  the commit its branch is at when its turn comes. One the hub's stop interrupted keeps its tap's rank. A newer tip of
  main takes the place of the one still waiting, so main builds once.
- **A change's own test files stay outside the line**, in `board test` and in a hand-off's first check: they are short,
  and a builder that queued for them would sit behind every land. They wait only for a benchmark.
- **`turn --quiet` is a benchmark.** Its last line says it ran alone, with the times, or names what ran beside it.
  `turn --now` runs at once beside the holder, and a benchmark it meets is told.
- **An orchestrator may order the line**, any board's entry: `turn move`, `turn now`, `turn stop`. A move keeps every
  entry ahead of the moved one in place too, or the next bump would undo it. `turn stop` ends a `turn` command with
  everything under it, checking that the process is the one recorded; for a land, a check or a Build it names that run's
  own stop, which also ends what the board keeps of it.
- **A command inside a turn never waits for one.** The turn is named in the environment of what it starts, and counts
  only while that entry holds a turn under the same HOME, so this repo's own suite, which runs lands in a scratch HOME
  inside a land's turn, still tests the waits.
- **New words for a builder end its command**, waiting or running, as they end its `board test`. It exits 75, so a
  script can't take it for a result.
- **A wait is shown and never cut short.** The task's line says its place and what is right ahead, again as either
  changes. A land's wait is one thread line however often it moves; each new place goes to its live status alone. Past
  30 minutes a wait wakes the task's own orchestrator once and never reminds, since leaving it be is an answer.
- **Each entry leaves one record** in the hub's audit log, kept 30 days, which `turn --report` reads: by kind, how many
  ran, their median and longest wait and how many ran beside the line, then how long the host sat with work waiting.

## Consequences

- A Build can wait behind a land's whole suite. Its button reads Waiting… and its sheet says behind what.
- A `turn` command killed outright (SIGKILL to the board CLI alone) ends what it started too, and holds the turn until it
  has ([A heavy command ends with the process that runs it](2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md)).

Considered: a guard that refuses a heavy command outside a turn (it would have to read meaning out of a command's text),
a script of our own for benchmarks (`--quiet` is enough), and letting the owner's tap stop the holder (it throws away a
suite's minutes to save a wait that is shown).

Amended by [a busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md): a job whose turn has come waits there for a busy host before it starts.

Amended by [one way to stop everything a run started](2026-12-24-1210-one-way-to-stop-everything-a-run-started.md): a
`turn` command that ends by itself has whatever it left running stopped before the turn is free.

Amended by [Force run is a group of its own, one step above a bump](2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md): tasks on Force run go between the entries placed by hand and the bumped ones.

Amended by [a task's own job ahead goes by "its own"](2026-12-30-2132-a-tasks-own-job-ahead-goes-by-its-own.md): a wait on the same task's job says "its own benchmark", not the task.
