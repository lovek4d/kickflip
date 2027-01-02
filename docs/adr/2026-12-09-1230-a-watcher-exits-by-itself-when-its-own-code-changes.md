# A watcher exits by itself when its own code changes

Amended by [a watcher starts again by itself when its own code changes](2027-01-01-2215-a-watcher-starts-again-by-itself-when-its-own-code-changes.md): it goes on as the new code in the same process, and exits only when it can't.

Supersedes [A board server that starts stops its board's watcher](2026-12-09-1500-a-board-server-that-starts-stops-its-boards-watcher.md).

A watcher runs the code it started with, and a land or update can change that code under it (the event log moving into day files left a watcher watching a file nothing wrote). The board server's stop at every start fixed that, but every land of kickflip restarts every board server, so every board read not listening, several times an hour, until its session relaunched the watcher.

**The watcher exits when its own code changed.** As it starts, `bin/wait-events.mjs` takes a stamp of its code (`shared/code-stamp.mjs`): the content hash of the file and of every relative module in its static import graph, read from the imports rather than a list. Each pass it re-hashes those files; when the hash differs it prints `watcher-updated: kickflip's code changed; relaunch the watcher`, records `exited_at` in `data/watcher.json` as on any exit, and exits 0, its events left for the next watcher. The line wakes the session, which relaunches it as for any exit; the Stop hook insists as well. A land that changes a board file only, an npm update, or a hub restart that leaves the code the same leaves the watcher running.

**The board server no longer stops it.** The call at the server's start, and the session-less branch of `stopPreviousWatcher` it needed, are gone. A new watcher still stops the one its session left.

Considered:
- stopping the watcher only when its code changed, from the server: still a bare kill, SIGTERM with no line saying why.
- not reading a board as not listening during a relaunch: the board would hide a real outage for a grace period.
