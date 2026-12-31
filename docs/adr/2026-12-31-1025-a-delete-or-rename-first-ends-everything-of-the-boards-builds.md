# A delete or rename first ends everything of the board's builds

lovek4d/kickflip#2243. Amends [A delete stops the board's builds before its folder goes](2026-12-30-2258-a-delete-stops-the-boards-builds-before-its-folder-goes.md), [A closed board can be deleted](2026-11-18-2300-a-closed-board-can-be-deleted.md) and [A board is renamed with its route](2026-12-02-1100-a-board-is-renamed-with-its-route.md).

A delete or rename stopped a board's builds by running the hub's check of every board twice, the board left out of it while it was renamed. That didn't wait for a tapped build still starting, a pull under way or Main's older version being retired, so each could write a folder back. A delete also left the worktrees Main builds in, which their repo went on listing.

## Decision

- **The try manager holds one board** (`hub/try.mjs` `whileStopped`): it takes no build, Kill or pull for it, ends its builds and Main's older version, waits for all of its work under way and the check already running, and only then lets the folders be deleted or moved. A delete and a rename both use it.
- **A tap on a held board is refused**, saying the board is being renamed or deleted.
- **A delete removes Main's worktrees through git**, so their repo lists none. One git won't remove stays, and the delete's answer and hub.log name it with why.
- **A rename moves them**, as before.

## What it costs

- A delete or rename waits for a pull or a check already under way, a slow git among them.
- The builds a refused rename stopped are not started again, as before; the next check builds Main.

## Considered

- **Leaving the board out of the manifest the hub's check reads**: it reaches the check alone, not a tap or a build already starting.
- **Removing Main's worktree folders without git**: their repo would go on listing them.
