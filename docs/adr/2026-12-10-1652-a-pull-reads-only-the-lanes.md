---
status: accepted
---

# A pull reads only the lanes

This supersedes in part [an idle board pulls in its top Todo card](2026-11-02-1754-an-idle-board-pulls-in-its-top-todo-card.md) and [auto implement fills In Progress up to Maximum parallel implementers, on every board change](2026-11-04-0057-auto-implement-fills-in-progress-up-to-a-cap.md) on `data/pulled.json`.

A ready card (lovek4d/kickflip#1377) sat in Todo for seven hours after its refused start was cleared. The board server's pull marked every card it started in `data/pulled.json`, and `domain.mjs` `pullOf` counted a marked card that was still pullable as waiting: it held a slot and was left out of the queue. The marker dropped a key only once a pass found its card unpullable. When the pull's start was refused and the refusal cleared (`builder pick`) before any later pass read it, here because the server was restarted between the two, the card stayed marked and pullable, so every later pull passed over it, and the board never counted as strictly idle.

The marker did nothing else by then. A build the server starts moves the card In Progress before its start returns, so the lane already holds its slot, and a held start was never marked. The waiting set dates from when the session started a pulled card's build after a `card-pull` event.

- **No marker.** `data/pulled.json`, `pullOf`'s `pulled` option and its `waiting` list are gone, and so are `server.mjs` `sendPulls` and `runs.mjs` `readPulled`. `pullOf` counts the cards In Progress against the cap and queues every pullable card the triage doesn't hold. `launchesDue`, the Build tap's `full` check and `strictlyIdle` read the lanes alone.
- **Once each.** A started card is pulled once because its start moved it out of Todo. A refused one is left by the pull while its refusal is the newest line ([a refused start returns the card to ready](2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md)), and pulled on the first pass after the refusal clears.
- **The review after a pull.** A pass that started a pull still returns before the PR review; the next pass, which the start's own writes bring, sends it once the board is idle.
- **A leftover file.** A board's `data/pulled.json` from before is never read again, and nothing removes it.

Considered:
- leaving only a refused start out of the marker (the pull's start answering true only when it began): it fixes this path but keeps a set that can hold a key no lane explains, for the next path that reaches it.
