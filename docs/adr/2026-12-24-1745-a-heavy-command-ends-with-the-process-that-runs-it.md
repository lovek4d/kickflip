# A heavy command ends with the process that runs it

Status: accepted (lovek4d/kickflip#2017, owner 12/24)

Amended by [the system says whether a run is alive](2026-12-25-0621-the-system-says-whether-a-run-is-alive.md): the keeper
holds the line from its start, for test runs too, by an open file rather than its recorded pid.

Amends:

- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): a `turn`
  command killed outright no longer leaves what it started running beside the next in line.
- [One way to stop everything a run started](2026-12-24-1210-one-way-to-stop-everything-a-run-started.md): the keeper
  makes the stop at the end of a test run and a `turn` command, and also makes it when the process that ran them is gone.
- [Test runs wait while the host is busy, and leave no temp dirs or processes behind](2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md):
  a killed run's programs that aren't node, and its blocked test files, end too.

## Context

`turn` started its command and only then listened for signals, so one that arrived in between ended `turn` and left the
command running. Listening first closes that one gap. A `turn` that was killed outright or crashed ran no handler at all,
and its command ran on while the next heavy job started beside it. A test run had the same gap: its node processes looked
once a second for the process that started them, but a blocked test file, or a program that isn't node, never did.

The owner asked for structural atomicity: the tie is made by the start itself.

## Decision

- **A `turn` command and a test run start under a keeper** (`board/keeper.mjs`, started by `board/kept.mjs`), which holds
  one end of a pipe to the process that started it. The spawn makes the pipe, and the kernel closes it however that
  process ends. The keeper then stops everything the command started, with `stopAll`, and exits.
- **The keeper is told what to run through the pipe.** If its starter dies first, it reads the end of the pipe and starts
  nothing. The command never gets the pipe.
- **The command still leads a session and group of its own**, and the keeper is outside it. So `turn --stop`, a land's
  stop and new words end the command by the pid they always did, and Host load names it by its own arguments.
- **The keeper stops what the command left running as it ends**, before it passes on the exit code or signal.
- **Only Ctrl-C is passed on.** A command may answer it, such as a benchmark that prints what it has so far. SIGTERM and
  SIGHUP simply end `turn`, and the command gets the keeper's SIGTERM, then SIGKILL after 5 seconds.
- **A killed `turn` keeps its place in the line until its keeper has ended**, so the next job doesn't start beside a
  command that is still stopping.

## Consequences

- Each heavy command and test run has one more node process for as long as it runs.
- The once-a-second check (`board/exit-with-starter.cjs`) stays. A process that left the command's session and lost its
  parent is a daemon the keeper can't find; a node one still ends itself by that check.
- What the keeper can't do: find such a daemon that isn't node, or act once it is killed itself. With its starter alive,
  the starter then stops the command. With both killed outright, the command runs on.
- A `turn` killed before it recorded its keeper, in the first moment of the command, frees the line while the keeper is
  still stopping the command, 5 seconds at most.
- The hub's Builds and the agents' own runs outlive the process that starts them on purpose, and have no keeper.

Considered: listening for the signals before the spawn, which leaves a kill and a crash uncovered; and the keeper leading
the command's own group, where the stop would have to spare the keeper and a stopped run's list would name it.
