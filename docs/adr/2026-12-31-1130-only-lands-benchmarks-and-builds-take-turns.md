# Only lands, benchmarks and Builds take turns

Status: accepted (lovek4d/kickflip#2250, owner 12/30: "wondering if full test suite (and therefore locking for tests)
should strictly be for landing tasks. lock should also strictly be for benchmarks and preview builds", and, asked when a
repo's full test script should run: "Only when a task lands")

Amended by [A busy host holds only heavy work](2026-12-31-2350-a-busy-host-holds-only-heavy-work.md): a benchmark holds
the turn for 10 minutes at most, and a busy host holds no builder.

Amends:

- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): which jobs
  take the turn, and the order they go in.
- [A land runs its repo's own test script](2026-11-21-2310-a-land-runs-its-repos-own-test-script.md): a builder's
  `board test` and a PR push no longer run it.
- [A hand-back runs the change's own tests and the repo checks](2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md):
  no hand-back runs the whole set, a rebase run's and one in a repo with a test script included.
- [Force run is a group of its own, one step above a bump](2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md):
  in the host's line it goes ahead of the owner's taps and of what was placed by hand too.

## Context

On a Mac with several boards, 937 turns waited 14,641 minutes over three days and held the turn for 2,027. Ten landed
tasks waited 1,122 minutes for turns, against 220 minutes of building. Agents' own commands, and test scripts run before
a land, caused 56% of the wait minutes.

A repo with its own test script paid most. The script can't be split, so it ran whole up to three times a task: in
`board test`, at the hand-back and at the land.

## Decision

- **A repo's whole test set runs as a task lands and in the nightly suite, nowhere else.** Before that the agent picks
  its own tests. In a repo with a test script, `board test` and the hand-back run nothing and say so: the builder tests
  what it changed with the repo's own tools and says in its hand-back what it ran. A failure at the land resumes it.
- **A PR push is no land.** The repo's CI tests the pull request. Before any push the board runs what a hand-back runs:
  the repo's checks and the change's own tests, or nothing in a repo with a test script. A rebase run typechecks the apps
  it touched first, as before.
- **The turn is for lands, benchmarks and Builds**, beside the nightly suite and the hub's restart for new code, which
  must not come down on running work.
- **An agent's `turn` command runs at once, beside the line**, as its own tests do. It is listed and recorded there, and
  waits only while a benchmark has the turn or the host is busy. `turn --now` waits for neither.
- **A benchmark still runs alone.** Once it has its turn, new commands wait and it waits for the running ones to end,
  for 10 minutes at most. Then it starts, and its last line names what still ran beside it. So a command waits for a
  benchmark's own length and at most 10 minutes more.
- **The order:** tasks on Force run; the owner's taps on Build; entries placed by hand; bumped tasks, then soft-bumped;
  the hub's restart; lands; the nightly suite; a blocked task's lands; benchmarks; last a base branch's build nobody
  tapped.
- **A benchmark waits behind every land, for as long as lands keep coming.** The owner: "totally fine if benchmarks run
  at the end of the day after everything lands". No timer moves one up. An orchestrator moves an urgent one with
  `turn move <id> --first`.
- **`turn stop <id>` stops a command beside the line**, since most commands no longer hold the turn.
- **The same benchmark isn't started twice.** A call made again after the board server restarted is refused while the
  first waits or runs, by the folder and command its entry keeps.

## Consequences

- Several agents can run something heavy at once, beside a land. A busy host still holds new builders, lands and
  commands, but it doesn't stop what runs.
- In a repo with a test script, a failure first shows at the land, after the orchestrator verified the calls.
- A pull request in a repo with no CI is pushed with only the change's own tests run.
- A process of an older kickflip still in the line goes by the older order until it ends.

## Considered

- The full set in the nightly alone. Main could be broken for most of a day while other tasks build on it.
- Starting a benchmark at once beside the commands already running. Its numbers would mean nothing.
- Letting a benchmark wait for the running commands with no limit. One that hangs would hold every new command.
- Joining a benchmark already going rather than refusing a second. Its output goes to the first call's log, which the
  line doesn't know.
