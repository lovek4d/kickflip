# The board says whether a run's row is still running

Status: accepted, 2026-12-22 (#1844)

Amends [A run is one line and its notes open in the reader sheet](2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md).

## Context

The page took a run row's state from the row's last line: with no `finished` on it, the row read running. Only the builder's own finished line carries that, and a land writes its lines on the build's run after it, none of which says the land ended. So a landed task's row read running for good.

## Decision

- **`threadOf` marks each line of a run `running`** (`resumed-rows.mjs` `markRunning`), from stored state, and the page draws what it is given. A run is running while a record of it is open, and the run of the card's newest build also while the card's land is under way.
- **A land is under way** (`land-records.mjs` `landUnderWay`) while it is `landing`, `fixing`, or `verified` and waiting its turn. It is over once it is `landed`, `failed` or `unpushed`, once the card has none (handed back), and on a Done card. A verified build held for the owner's Merge waits on the owner, so it is not under way.
- **No thread file changes.** Old threads are read with the card's records and land as they are now.

## Consequences

- A verified build that something holds back from landing, such as a block, reads running while it waits.
- An earlier row of a run with a later section still reads finished.
- A saved copy of a thread has no `running`, so `data-shape` moved.
