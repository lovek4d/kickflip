# The save check counts every JSON writer

Status: accepted, 2026-12-23 (lovek4d/kickflip#1929). Amends [the old way of saving is gone](2026-12-22-1502-the-old-way-of-saving-is-gone.md).

## Context

Outside `board/`, `shared/board-saves.test.mjs` refused a file's own JSON write only when the file also spelled out a board's `data/` or `board.json` path. A file handed the path was missed: `hub/try.mjs` saves each board's `data/try.json` to a path `hub/try-state.mjs` builds.

## Decision

The check counts every file that writes JSON itself, wherever it is and whatever paths it names. Each one it lets through is listed in `OWN_WRITERS` with what it writes, so a new writer has to be listed there or save through `board/files.mjs`.

## Considered

- **Following the path to the file that builds it.** A text check can't trace a value across files.
- **Listing only the hub's files.** A writer in `shared/`, `tickets/` or `bin/` can be handed a board's path too.
