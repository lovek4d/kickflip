# A build whose state can't be saved fails alone

lovek4d/kickflip#2272. Beside [A failed write of a build's output is logged, and the build goes on](2026-12-31-1024-a-failed-write-of-a-builds-output-is-logged-and-the-build-goes-on.md).

The hub saves a board's builds in its `data/try.json`, some of it as a script's port line is read. A save that failed there, on a full disk or a folder that can't be written, threw where nothing caught it, so the hub exited and restarted every board's server.

## Decision

- **No save of a board's builds throws** (`hub/try-state.mjs`). hub.log says once that the board's state can't be saved, until a save works.
- **A running build whose own save fails, fails**, with why on its line: its process, its port, its wait for a turn and its finished app build alike. The page can't show a build the file doesn't hold.
- **A save that is nobody's build only logs**, such as a check's, a pull's or a Kill's. A serve that is up stays up through one.
- **What couldn't be saved is kept in memory**, and the next save writes it, so the failed build reads so once the disk takes writes.

## What it costs

- A new Main that fails this way as it takes the old server's port leaves neither up, as the port is already the new one's.
- A hub that stops before a save works takes up what the file last held, and builds a build it still reads as running again.
- A Kill on a board that can't be saved answers that it stopped, and the board shows it once a save works.

## Considered

- **Leaving the build up, unsaved**: the page reads the file, so it would read building for as long as the save fails.
- **A catch at each save**: a later save outside one would stop the hub again.
