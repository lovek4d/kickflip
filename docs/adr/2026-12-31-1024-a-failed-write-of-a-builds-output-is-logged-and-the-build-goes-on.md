# A failed write of a build's output is logged, and the build goes on

lovek4d/kickflip#2243. Amends [A delete stops the board's builds before its folder goes](2026-12-30-2258-a-delete-stops-the-boards-builds-before-its-folder-goes.md).

The hub writes a build's output to its log as the output arrives. A write that failed there, on a full disk or a folder gone, threw where nothing caught it, so the hub exited and restarted every board's server. A failed write of a failed build's reason also left the build reading running.

## Decision

- **No write of a build's output throws** (`hub/try-output.mjs`). The first one that fails is logged in hub.log for that build, and the build and the hub go on. Its log holds what could be saved.

## What it costs

- A build that fails while its output can't be saved says on its thread only what the hub knows of it, such as its exit code.

## Considered

- **Failing the build at the first write that fails**: the build itself is sound, and only its log is short.
- **Leaving it to a delete stopping the board's builds first**: that covers one way the folder goes, not a full disk or a folder removed by hand.
