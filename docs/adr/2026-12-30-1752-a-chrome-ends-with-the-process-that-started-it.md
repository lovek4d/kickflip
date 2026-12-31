# A Chrome ends with the process that started it

Status: accepted (lovek4d/kickflip#2174, owner 12/26)

Amends:

- [A test file's headless Chrome ends with it](2026-11-22-2350-a-test-files-headless-chrome-ends-with-it.md): the `exit` handler and the orphan sweep go.
- [Every temp folder is a run folder the hub sweeps](2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md): the sweep removes folders and ends no Chrome.

## Context

Headless Chromes ran on this Mac for up to 22 days, started by agents' own scripts. Most came through `startChrome`, which closed its Chrome in the starter's `exit` handler. A starter ended by a signal, such as a script an agent stops because it hangs, runs no handler, and Chrome runs detached, so it lived on. A sweep ended such a Chrome later, and only one whose profile was in a dead run's folder.

The owner asked that no Chrome be left behind in the first place, and to move away from the daily sweep.

## Decision

- **A pipe ties Chrome to its starter.** `startChrome` (`shared/chrome.mjs`) starts a shell that holds the far end of a pipe, starts a watcher in its own process group, and then becomes Chrome. The kernel closes the pipe however the starter ends, a kill and a crash included, and the watcher then kills the group: Chrome, its helpers and itself.
- **The spawn makes the tie,** as in [A heavy command ends with the process that runs it](2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md): no Chrome runs before the watcher is started. A starter gone while Chrome is starting takes it too.
- **What only covered for the missing tie goes:** the `exit` handler, `sweepOrphanChromes`, and its calls in the hub's temp sweep and in test runs.
- **Agents start Chrome through it.** The briefs of agents that may take a screenshot point at `startChrome`. No check refuses a command.

**Not the keeper.** `board/keeper.mjs` also stops what a command left in other process groups, which this Chrome has none of, as it starts [no crash helper or updater](2026-11-18-0900-test-chrome-starts-no-crash-helpers-and-ends-with-its-group.md). It is a node process. Measured on a busy host, so provisional: the shell watcher takes about 2 MB of memory and adds no start time that shows, against about 50 MB and 35 ms for a node process.

## Consequences

- Chrome is killed a moment after its starter ends, not before: what the starter does as it exits, such as removing its temp folders, can find Chrome still running.
- A Chrome an agent's own code spawns without `startChrome` is not tied, and nothing ends it. The sweep ended one only where it was detached, headless, on a port Chrome chose and kept its profile in its agent's run folder.
- A process group killed whole, as a run's stop does, takes the watcher with Chrome.
