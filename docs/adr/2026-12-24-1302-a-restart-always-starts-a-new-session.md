# A restart always starts a new session

Superseded in part by [Exit stops the orchestrator, and the next wait starts a new one](2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md): the button is Exit, in `hub/exit-orchestrator.mjs`, and waits on no server, so it has no `stopped` answer. The new session and the start mark are as below.

Amends [a board restarts from its row on the Hub page](2026-11-02-1736-a-board-restarts-from-its-row-on-the-hub-page.md) and [one flow starts an orchestrator when a wait needs one](2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md).

A board's Restart stopped the session and left it recorded, so the hub's start flow resumed that same session while its last turn was under an hour old. A restart is for an orchestrator that is stuck or off course, and a resumed one comes back with the context that got it there. The owner decided that Restart always starts a new session.

- **The stopped session leaves the board's record.** Once it has stopped, `hub/restart-board.mjs` takes it off the manifest: the site's owner keeps only its folder, and a `starting` record naming it goes. With no session recorded, the start flow has nothing to resume, on its first try and on every retry after a failed one. No flag is stored. A session that can't be stopped stays recorded, and the restart is refused as before.
- **No words are lost between the two.** The restart notes where the board's logs end before it stops the session, and leaves the stopped session's place in them, wound back to there, as the start mark (`data/.watch-start.json`, `hub/boards.mjs markStart`). The new session's first watcher reads on from it, so what the owner sent in between reaches it. A start with no session recorded keeps the mark already there, so a failed start loses nothing either. What counts a board's unheard lines reads the mark while no session is recorded, and an export leaves the file out, as it does the watcher's cursors.
- **Every other start is as it was.** A session that crashed, stopped listening or was stopped for a model change is still recorded, so it resumes inside the hour.
- **The server may stay silent.** A server still starting after 2 minutes answers the restart with an error, and `stopped: true` beside it: the session is gone all the same, so the page drops its command ([one Orchestrator row holds its state, joining it and Restart](2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md)).
- **`kickflip restart <route>`** still restarts the board's server only, and leaves its session running.

Considered: a "start fresh" mark on the board, read and cleared by the start flow. A start that fails after clearing it would resume the old session on its retry, and the record of a session nobody will resume would still offer a command to join it.
