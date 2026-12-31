# A stopping board takes no new work and has 15 seconds to finish

lovek4d/kickflip#2048. Amends [New code restarts on a busy board once no land is landing](2026-11-16-1500-new-code-restarts-on-a-busy-board-once-no-land-is-landing.md), [The hub restarts itself through close()](2026-11-17-1357-the-hub-restarts-itself-through-close.md), [A board server restart waits for the old server's group to exit](2026-11-17-1500-a-board-server-restart-waits-for-the-old-servers-group-to-exit.md) and [A stopping board server starts nothing and holds a start it cut off](2026-12-11-1925-a-stopping-board-server-starts-nothing-and-holds-a-start-it-cut-off.md).

The hub stopped a board's server with SIGTERM to its whole process group and killed it 5 seconds later. That cut changes off part-way:

- The signal went to the server's children too, so a git or gh a change was waiting on died with it.
- The server went on taking requests while it stopped, and waited for those and for reads as well, so a busy board never finished in its time.
- Commands that wait minutes on something else (`builder asks --wait`, `agent wait`, `asks --wait`, a test run's 45 seconds) run inside the server, so one of them held every stop to the limit.
- A second SIGTERM, from a hub pass that found the server still stopping, ended it on the spot.

## Decision

The owner, on the limit: "make it 15 seconds then. 5 seconds was probably tight, we can monitor forced restarts after this task".

- **The signal goes to the server alone** (`hub/site-stop.mjs`). Its process group is signalled once it has exited, or killed with it when its time is up.
- **It has 15 seconds** (`STOP_CAP`), and exits as soon as nothing is under way, so an idle server stops at once. The hub's own stop waits a little over that (`STOP_WITHIN`), under the 20 seconds launchd gives the hub.
- **From the signal on it takes no new work** (`board/server-work.mjs`). No pass of its own starts, and a request that changes something is refused before anything reads it: a 503 with `x-kickflip-restarting`. What had begun runs on, with the work it starts. Reads and the live page are answered to the end and never hold the stop.
- **A wait ends as the stop begins** (`board/stop-scope.mjs`), telling its caller to run it again: nothing is lost by asking again. The test or land a call waits on is a process of its own and runs on.
- **What was refused goes through by itself.**
  - A board restarting alone: the hub holds the change and passes it to the new server (`hub/forward.mjs`), for up to 45 seconds, or 12 for a page's send, which gives up at 15 and sends again itself.
  - The hub restarting: it refuses the same way. The page sends the change again once the hub answers (`ui.js` throughRestart, and the outboxes as before). An agent's tool call is answered "The board is restarting. Nothing was done: run it again in a few seconds."
  - A change is sent a second time only when the refusal says nothing was done, or no server was listening. One whose connection dropped part-way is never repeated, since it may have been done.
- **The hub's own pages wait it out too** (lovek4d/kickflip#2084, `hub/own-pages.mjs`). A stopping hub refuses a change under `/_hub/` the same way, and waits for the ones already begun. The hub's pages send every change through one call (`ui.js` hubChange), so it goes again once the next hub answers.
  - Presence and the restart button aren't sent again, since a late one is no use or wrong. A process stopped by its number isn't either, as the number may be another program's by then; its row says the hub was restarting. A task's build Kill is sent again, since it names its build ([A Kill names the build it was tapped on](2026-12-31-1611-a-kill-names-the-build-it-was-tapped-on.md)).
  - The hub still takes the restart button, a hook's note of a refused permission and a service worker's push report, whose senders don't send again. Signing in with a PIN is a plain form and isn't refused.
- **Each forced stop is recorded.** At the limit the hub asks the server what still runs (`GET /_claude/running`), kills it, logs the names, and writes `server-stop`, result `forced`, to the board's audit log with how long it waited and what ran. `board.mjs audit` lists them, so the limit can be judged by them.

A restart still waits for a land that is landing, as before.

## Considered

- **A longer or no limit.** launchd kills a hub that takes over 20 seconds, and every second is one the board is away.
- **Reading an MCP call to see whether it only reads.** The method says POST either way, and a held or refused read costs its caller a few seconds, so every MCP call counts as a change.
- **The server writing its own forced-stop entry.** A server too stuck to finish may be too stuck to write it. The hub knows the stop was forced and does the killing, so it writes.

## Consequences

- An upload over 1 MB isn't kept by the hub, so one that arrives as the board stops is refused and the page sends it again.
- A site that isn't a board gets the same 15 seconds, with no holding, no names and no audit entry.
