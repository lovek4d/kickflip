# A second hand-back is refused while the first runs

Status: accepted, 2026-12-31 (lovek4d/kickflip#2199). Amends [A run works while its card's land or hand-back runs](2026-12-22-1153-a-run-works-while-its-cards-land-or-hand-back-runs.md).

## Context

A rebase or CI fix run's `builder done` tests and pushes in a process of its own. A tool call made again joins it, but only in the board server's memory, which a restart loses, and the CLI never joins. So a second `builder done` waited in the host's line behind the first: with judgment calls the tests ran twice, and the second then failed with a refusal about something else.

## Decision

- **A second `builder done` is refused while the first runs** (`board/land-marker.mjs` `handingBack`), naming the first's process and start. The first keeps its place in line. `builder done --next` tests and pushes nothing, so nothing refuses it.
- **The mark names a hold** ([The system says whether a run is alive](2026-12-25-0621-the-system-says-whether-a-run-is-alive.md)), so a process that later gets the same pid blocks nothing.
- **A commit made after the tests began is never pushed or handed back.** The refusal keeps the first from being replaced, so a fix committed while it tests would otherwise go out untested. The `builder done` ends saying the branch moved on, and the builder runs it again.

## Considered

- The second dropping the first from the line. It loses the task's place, and a second call that then failed its own refusals would leave no run at all.
- A command to remove one entry from the line. With no second entry there is nothing to remove, and `builder stop` ends a hand-back that is stuck.
