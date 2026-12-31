# A delete waits for the board's server to end

lovek4d/kickflip#2137. Amends [A closed board can be deleted](2026-11-18-2300-a-closed-board-can-be-deleted.md) and [A server that would wait on a command throws](2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md).

Amended by [a delete stops the board's builds before its folder goes](2026-12-30-2258-a-delete-stops-the-boards-builds-before-its-folder-goes.md): the builds end first too.

A close takes the board out of the manifest, and the hub stops its server on its next check, up to 15 seconds later. A delete tapped before then removed the folder while that server was still saving into it. The delete was refused with "ENOTEMPTY: directory not empty", or it answered that the board was gone and the server made the folder again. It happens on macOS and Linux alike.

## Decision

- **A delete stops the board's server and removes its folder once that server is gone** (`hub/hub.mjs` `whileStopped`, which a rename already uses). A server the hub's check has told to stop, and that is still ending, is waited for too.
- **The git work stays ahead of it**, so slow git still holds no other request, and a delete that is refused for unsaved work stops nothing early.

## What it costs

- A delete right after a close can take as long as the server takes to stop: 15 seconds at most before it is killed. Meanwhile the hub's checks wait, as they do for a rename.

## Considered

- **Removing the folder again when it isn't empty**: a server that saves later than the last try still brings it back.
- **Stopping the server as part of the close**: the close would wait for it, and its answer goes to a page that the closing board's own server may still be serving.

## The land queue's order on Linux

Off macOS a run's hold is taken by a `flock` process, so of lands that ask within a few milliseconds of each other, the first whose hold is ready may take a free lock ahead of an earlier ask. This stays. The lock still lets one land through at a time, and it is held only for the fast-forward. Lands are processes of their own, whose start already varies by more than that. Once asks wait in the queue they go by when they were asked, whatever order their tickets were written in.
