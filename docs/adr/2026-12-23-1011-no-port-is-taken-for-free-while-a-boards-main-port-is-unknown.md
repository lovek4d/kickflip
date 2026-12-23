# No port is taken for free while a board's Main port is unknown

Status: accepted, 2026-12-23 (lovek4d/kickflip#1919). Applies [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md) to the ports of [a try build serves on its own Tailscale port](2026-11-01-2254-a-try-build-serves-on-its-own-tailscale-port.md).

## Context

The hub keeps each board's saved Main port out of every other build's reach by reading `main_port` from each board's `data/try.json`. A file it couldn't read counted as having none, so another board could be given that port, and the two would clash once the file read again.

## Decision

`hub/try-ports.mjs` hands out the ports.

- **A failed read keeps the port already known** for that board.
- **With none known, as at the hub's start, a website's Main that has no port yet waits** until the file reads. Each tick tries again, and a tap to retry a failed Main is refused with the file's path. A Main port is saved for good, so a wrong one would stay wrong.
- **A card still serves, on the highest free port.** A Main port is the lowest free one when it is chosen, so the top of the range is free of them.
- **A Main with its own port saved, and an app build, which takes no port, go on as usual.**

Considered: holding card builds back too, which stops every board's builds for one board's file; keeping the Main ports in a second, hub-level file, which needs the same care when it can't be read.
