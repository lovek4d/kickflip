# An agent ps couldn't look for is kept and stopped once it answers

Status: accepted (lovek4d/kickflip#2043).

Amends [Done and Hold stop the card's headless builder](2026-11-05-0900-done-and-hold-stop-the-cards-headless-builder.md).

## Context

A tap that closes or stages a task closes its records and then stops their agents. A pid counts only while `ps` says
its process started when the session was recorded. When `ps` gave no answer, as it can on a busy Mac, nothing was
stopped or logged, and the agent ran on under a closed task. The records are closed by then, so the tap can't refuse as
a stop command does.

## Decision

- `stopAgents` keeps the agents it couldn't look for, each its pid and the time its session was recorded, in the
  board's `data/unstopped-agents.json`, so a server restart keeps them. The tap doesn't wait.
- The board server looks again as it starts and at each minute's check (`stopUnstopped`). Once `ps` answers it stops
  those still running, under the same pid and start-time check, so a reused pid is never stopped, and drops the rest.
- An entry is dropped after its stop, so a server that restarts partway stops it again.
- A board copied under another home leaves the list alone, since its pids are the real board's.

Considered: retrying within the tap's own process, which a restart, or the end of an `item implement` command, would
lose.
