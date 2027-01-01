# A busy host holds only builder agents and heavy work

Status: accepted (lovek4d/kickflip#2158, owner 12/26: "Only builder agents and heavy work are blocked by busy. Everything else can keep running. Simple rule?")

Superseded in part by [A busy host holds only heavy work](2026-12-31-2350-a-busy-host-holds-only-heavy-work.md): no builder agent waits, and waiting jobs start one at a time.

Amended by [Force run runs one task past every hold but the limit itself](2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md): a busy host holds nothing of a task on Force run.

Supersedes:

- [A bump passes only a busy host, on every start](2026-12-02-2210-a-bump-passes-only-a-busy-host-on-every-start.md):
  a bump passes nothing.
- [A busy host holds builds and landers, not planners](2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md):
  its lists are these, and holding is what a caller asks for.

Amends:

- [A bump goes first in every queue](2026-11-19-0242-a-bump-goes-first-in-every-queue.md): its order stands, and a bumped
  task's launches and tests no longer pass a busy host.
- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): a job that has
  the turn waits there for a busy host before it starts.
- [One Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md): a Build waits for
  a busy host too.
- [Test runs wait while the host is busy](2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md):
  every heavy job waits as a test run does.

## Context

A bump started its task's work on a Mac that was already short of memory, so the tasks the owner cared about most were
the ones that made it worse. Heavy jobs also differed by kind: a land's tests waited for a busy host, while a Build, a
`turn` command and a benchmark waited only for their place in the line. And the gate held whatever didn't say it was a
planner, so an agent added later was held unless someone remembered.

## Decision

- **Builder agents wait.** Every agent that writes a task's code: a build's start, resume, restart and rerun, its
  helpers, a land's session, and rebase and fix runs, bumped or not. A helper counts as one whether it writes or only
  reads.
- **Heavy work waits.** What takes the host's turn (`board/turn-line.mjs`), and a builder's own test runs:

  | Job | Before | Now |
  | --- | --- | --- |
  | A land's and a check's tests, a builder's test run | waited, unless bumped | waits |
  | A Build, the owner's tap included | only for its place | waits |
  | A `turn` command, a benchmark | only for its place | waits |
  | The nightly suite | asked before it joined the line | asks once its turn comes |

- **Nothing else waits.** Readers, grills, prototypes, visuals, reviewers, skill runs and the orchestrator start on a
  busy host, and so does an agent added later unless it writes a task's code. A Hub restart (`kind: 'restart'`) and a
  small command (`turn --now`) are not heavy, though they are in the line's files.
- **Running work finishes.** A command that a job holding the turn starts is part of that job, so it never waits.
- **A bump only goes first.** Once the host eases, the bumped ones start before the rest.
- **A pause holds everything,** as before.
- **Holding is asked for.** `heldFor`, `holdOn` and `launchHeldWords` (`shared/usage-gate.mjs`) take `builds`, whether the
  launch is a builder's. The default is not held. Nothing there takes a bump.

## Consequences

- A bumped task a busy host holds says so on its line, like any other.
- A heavy job waits for the host while it holds the turn, so what is behind it waits too, a Hub restart included. It
  is the one that would run next in any order, and a busy host would hold those behind it as well.
- An owner's tap on Build can wait. Its button reads Waiting…, and its sheet says this Mac is busy.
- An unlaunched planner starts even where an unlaunched helper beside it is held.

## Considered

- Waiting for the host before joining the line, as the nightly did. The host can turn busy again while the job queues,
  so the answer would be old by the time its turn came.
- Holding only heavy work, and letting builder agents start. The owner asked for that to be looked at by itself.
