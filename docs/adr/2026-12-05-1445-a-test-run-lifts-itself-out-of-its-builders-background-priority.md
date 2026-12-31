# A test run lifts itself out of its builder's background priority

Status: accepted (#1440). Amends [Hub settings get a Priority section, and the pull takes the oldest first](2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md), whose consequence that nothing lifts an inherited background priority holds no longer for a test suite on macOS.

A builder at Background priority passes it to everything it starts, so its own test runs and its own land's stayed in the background with Test Suites at Normal.

## Decision

A test suite runs at the Test Suites priority, whatever the priority of the process that starts it. `testSuiteArgv` (board/background.mjs) is the argv of every test run: at Background the background wrapper, as before; at Normal on macOS, `/usr/bin/perl` calling `setpriority(PRIO_DARWIN_PROCESS, 0, 0)` and then exec'ing the run, which keeps the pid and process group. At Normal elsewhere the run starts as itself and inherits.

- `taskpolicy -B` doesn't do it. It takes only `-p pid`, and run on an inherited-background shell's own pid it exits 0 and the shell stays in the background: macOS lets only a process itself drop the background priority it set or inherited. Measured on a Mac from inside a Background builder, one CPU loop in node, host busy: 8.1 s inherited, 1.8 s after the process lifted itself.
- Node has no call for `setpriority`'s Darwin target, so the lift goes through perl's `syscall`, by number. Perl ships with macOS. A lift that fails ends the run with its reason rather than running it slowly unsaid.
- On Linux an unprivileged process can't lower its nice again, and moving out of the builder's systemd scope is left out: a Background builder's own runs stay in the background there.

Amended by [background or normal covers every agent and all heavy work](2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md): Builds and `turn` commands lift themselves the same way, and `testSuiteArgv` is `priorityArgv`.
