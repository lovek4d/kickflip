# A busy host holds only heavy work

Status: accepted (lovek4d/kickflip#2298, owner 12/31: "2 times the cores", and of an agent's small tests "No, a single
test file goes ahead")

Supersedes [A busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
where it holds builder agents. Its rules for heavy work stand.

Amends:

- [A busy Mac holds new work](2026-11-06-0106-a-busy-mac-holds-new-work.md): the processor line is 2× and 1.5× the cores,
  in place of 4× and 3×, and no agent waits.
- [A busy host hold draws as the card's live status line](2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md):
  no task's start is held, so that line is gone. A test run that waits says so on the task's live line itself.
- [Force run runs one task past every hold but the limit itself](2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md):
  a forced task runs past a busy Mac with its heavy work alone, and its line doesn't name one.
- [Only lands, benchmarks and Builds take turns](2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md): a
  benchmark holds the turn for 10 minutes at most, and one of many runs takes a turn for each.
- [A builder guard refuses git push and broad kills in builder sessions](2026-11-14-0720-a-builder-guard-refuses-push-and-broad-kills.md): while
  the host is busy, it also refuses heavy commands, of every agent the board launched.

## Context

Measured on the owner's Mac of 15 cores over 12/29 to 12/31:

- At 4× the cores, busy caught 3 of 11 slow test runs. At 2× it would catch 7, for about 47 busy minutes on the heaviest
  day. A landing by itself reads under 1×.
- A builder's session used 0.1% of one core in the middle reading. What loads the host is what sessions run: tests were
  about half of what was logged in busy time, simulators an eighth.
- Agents ran 599 direct `node --test` calls and 161 Xcode or simulator calls outside the host's line. The 126 test calls
  over 30 s were 74% of the test time.
- Every job that waited went on within 30 s of the host easing, all together, which turned it busy again.
- One benchmark of some 35 runs held the turn for over 44 minutes. A build the owner had tapped waited 36 of them.

## Decision

- **Busy by processor** is a 1-minute load of 2× the cores, until it is under 1.5×. It is per core, so it means the same
  on a Mac with fewer. The memory rules stay.
- **No agent waits for a busy host.** Builders start, resume, rebase and fix, and so does everything else.
- **Heavy work waits**: what takes the host's turn, `turn` commands, and test runs of more than one file. `board test`
  on one file goes ahead, as a direct run of it does.
- **A heavy command an agent types is refused while the host is busy**, and the refusal names `turn`, which waits. The
  guard (`hooks-plugin/hooks/builder-guard.mjs`) judges it by one list, `hooks-plugin/hooks/heavy-commands.mjs`: a test
  run that names no file, a folder, a glob or more than one file, and a command that builds for or starts a simulator. It
  covers each agent the board launched, readers too, and any session in a worktree, not an orchestrator's.
- **Jobs that waited start one at a time**, a minute apart (`board/host-eases.mjs`), in the order of the host's line:
  Force run, the owner's taps, bumped tasks, lands, then the rest. A minute is what the 1-minute load takes to show a
  start. A job that comes while others still wait joins them.
- **A benchmark holds the turn for 10 minutes at most**, counted from its command's start, and is then stopped.
  `turn --quiet --runs <n>` runs it n times, each in a turn of its own with its number in `KICKFLIP_BENCHMARK_RUN`, so
  what goes ahead of a benchmark, the owner's tap on Build first, goes between two runs.
- **It is counted.** The hub's audit log keeps each wait for a busy host (`busy-wait`) beside each change of the host,
  and `turn --report --days <n>` says how long the host was busy and, by kind, what waited and for how long.

## Consequences

- Busy is on more often and holds less.
- A builder's first long test run on a busy host costs it a refused call, then the same command through `turn`.
- A command the list doesn't know runs at once. A script that starts tests inside itself is such a command.
- After a busy spell the last of n waiting jobs starts at least n − 1 minutes after the first.

## Considered

- 1.5× and 1.25×, which catches 10 of the 11, for about 80 busy minutes. The owner picked the milder line.
- Processor use as the measure. A healthy landing already uses 75% of it, so it can't tell slow from normal.
- Running the waiting jobs one after another, each to its end. One long land would hold every other job on a host that has
  room for it.
- Rewriting a heavy command into `turn` in the hook. An agent would then read output and waits it didn't ask for.
