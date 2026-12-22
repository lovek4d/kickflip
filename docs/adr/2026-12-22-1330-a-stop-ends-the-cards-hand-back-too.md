# A stop ends the card's hand-back too

Status: accepted, 2026-12-22 (lovek4d/kickflip#1871). Amends [The orchestrator stops the board's own runs](2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md).

## Context

A rebase or CI fix run's `builder done` tests and pushes to the open pull request in a lander, a process group of its own that outlives the session that started it. `builder stop` walked the processes under the run's agent, so a lander whose chain back to the agent had broken went on testing and then pushed, and once the agent had ended the stop refused with "isn't running".

## Decision

- `builder stop` and `item stall` end the card's marked hand-backs (`board/land-marker.mjs` `handBacks`) along with the agent's processes, or alone when the agent is gone.
- A marked process is stopped only if it started before its mark, so a reused pid is left alone.
- The stop's words say that the tests and push stopped, and that a push already sent stays sent.

## Considered

- Finding the lander by walking the process table. Its parent is gone by the time it matters; the mark names it.
