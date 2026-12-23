# A wait nobody owes wakes nobody

Amended by [one table says which waits and events wake the orchestrator](2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md): each kind's row also says whether it wakes as it opens, `waitsStep` returns `waking` and `quiet` in place of `wakesNow`, and limbo is gone.

#1904. When the board starts checking or landing a build, or resumes its builder after a failed land, it opens a wait on the task that nobody owes (`owed` null). Each woke the orchestrator, which spent a turn reading that the board had the step in hand. An audit of 2026-12-21 and 22 counted 231 of 633 wakes (not counting wakes that held only the owner's messages) that held only waits the board or a builder already had in hand.

## Decision

- **A wait wakes the orchestrator only when it is owed and unpicked** (`board/wait-step.mjs` `wakesNow`), as it joins the list. Limbo is owed, so it still wakes. One that wakes nobody goes to the record-only `waits-history`, and a check with nothing to wake for and no reminder writes no `orchestrator-waits` event.
- **A wait that becomes owed joins again and wakes then.** A paused build's waits keep their key, kind and since across the resume, so the step compares whether each was owed at the last check.
- **A pickup counts from when the wait was owed**, so the board's own Resumed line, or any line written while the wait was in another's hands, doesn't pick it up.
- **A `waits-history` record never prints.** The wake's `waits` lines already list what is open.

## Considered

- **`needsOrchestrator` as the wake test.** No: it leaves limbo out, and limbo must keep waking. The two share the owed test alone.
- **One table saying, for each wait kind, whether it wakes.** A task of its own.
