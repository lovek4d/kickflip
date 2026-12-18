# A verified build left in Landing lands again

Amended by [A card holds one land state](2026-12-18-1230-a-card-holds-one-land-state.md): the card's stored land says it
waits, and the landing line counts only for a card with none.

Card #1578. A verified build's land waits on the orchestrator's check only while its newest build record is closed
marked `handed_back` (`domain.mjs` `handedBackAt`): that mark is what `runs.mjs` `landable` reads, what puts the card in
the orchestrator's checking wait, and what `launchLanders` acts on. A build can close in Landing without it. #1560's
land failed, the board resumed its builder to fix it ([A failed land resumes its
builder](2026-12-04-0900-a-failed-land-resumes-its-builder.md)), which takes the mark off, the orchestrator blocked the
card by hand, and the resumed builder closed with `builder done --next`. When the block ended no lander launched, the
waits list showed nothing, and no command brought it back: `builder resume` found no handed-back build, `lander` found
no open record and no lander.

## Decision

- **A build left in Landing waits to land as a handed-back one does** (`domain.mjs` `landLeftAt`): an In Progress
  card whose newest build closed without the mark, verified with no call since, no record of it open, and whose own
  latest status line is the landing line. The last condition keeps out a build that went back to work after its land:
  its builder's progress lines move the card out of Landing.
- `workItem`'s `checkingAt` and `landable` both read it, so the card shows its land step and its checking wait, and
  `launchLanders` launches its lander once nothing blocks it, counting relaunches from its `landers.json` entry as for
  any other.
- **`board.mjs lander` accepts such a card**: it has no open record or lander to restart, and the next tick launches
  its land.
- Handing over and nothing-landed also take the mark off, and move the card out of In Progress, so they stay out.
- `landStep` moved to `land-step.mjs` and `unpushedOf` to `unpushed.mjs`, so `domain.mjs` and `runs.mjs` stay under
  their size ceilings.

## Consequences

- A resumed builder that closes with `--next` in Landing gets its land relaunched at once, unless a block holds it.
  The record isn't rewritten: the card reads as waiting to land from the records and its thread.
