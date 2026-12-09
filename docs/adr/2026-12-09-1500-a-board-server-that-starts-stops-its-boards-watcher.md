# A board server that starts stops its board's watcher

A board's watcher runs in the orchestrator's session, not as the board server's child, and it runs the code it started with. After a land or update changed what the watcher reads (the event log moved into day files), a watcher that predated the change kept watching a file nothing wrote, and its board never woke; the hub saw a live watcher process and read the board as listening.

**Every board server start stops its board's watcher.** As it starts, the board server calls `stopPreviousWatcher` (`hub/boards.mjs`) with no session, which sends SIGTERM to the pid `data/watcher.json` records when that record has no `exited_at` and the pid's command line is `wait-events.mjs <route> <any session>`. A pid that exited, or that is another process now, is left alone. A board copied under another HOME runs inert and stops nothing.

**The session relaunches it.** Stopping a watcher ends a background task, and Claude Code wakes the session with its notification; the Stop hook (`hooks-plugin/hooks/watcher-stop.mjs`) also keeps a turn from ending without a live watcher. The new watcher runs the current code. A land or update restarts the hub and with it each board server, so no watcher outlives the code it runs. A hub restart that changed nothing costs each board one relaunch.

Considered:
- stopping only a watcher older than the server: needs a comparison of `since` against the server's start for nothing a relaunch costs.
- a watcher exiting when its own files change: a watcher can't know which change moves what it reads, and it adds a check to every wake.
