# A board restarts from its menu, below Pause

Superseded in part by [only the hub pauses by hand](2026-12-24-0307-only-the-hub-pauses-by-hand.md): the menu has no Pause row, so Restart sits below Join in terminal.

Superseded in part by [the restart card lists what a restart stops](2026-12-24-0400-the-restart-card-lists-what-a-restart-stops.md): the confirmation's words and the message once the board is back.

Superseded in part by [one Orchestrator row holds its state, joining it and Restart](2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md): Restart is in the menu's Orchestrator panel, not a row of its own.

Superseded in part by [Exit stops the orchestrator, and the next wait starts a new one](2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md): the menu exits the orchestrator and restarts no server, so the sidebar site has no `restart`.

The owner asked to "move board restart to the board context menu below pause, drop it from the hub page". It amends [a board restarts from its row on the Hub page](2026-11-02-1736-a-board-restarts-from-its-row-on-the-hub-page.md) and [the board menu holds Settings, Repo review and Pause](2026-11-17-1800-the-board-menu-holds-settings-repo-review-and-pause.md).

- **The row.** The board menu's **Restart** row sits right below Pause / Resume, above Settings. It asks the same confirm sheet, with the same words, and posts `POST /_hub/restart-board {route}` with the board's own route. While the request is out the row reads "Restarting…" and is disabled; an answer toasts "<title> is back up, and its session is listening.", and a refusal or an unreachable hub toasts the hub's error, or "Could not restart <title>. Is the host awake?".
- **Which boards.** The same as before: a board whose server the hub runs (`restartable`) and nothing else. The hub says so on the board's sidebar site (`/_hub/sidebar.json` `sites[].restart`), which the board page already reads for its pause; the page doesn't work it out again.
- **When the board is stuck.** The request goes to the hub, not to the board, so the row stays live while the board's own server is stuck or down. The hub still refuses anyone but the signed-in owner, and a shared person's view has no menu.
- **The Hub page.** Its board rows lose Restart, its "restarting" words and their code. The Hub row's Restart hub and the "restarted … ago" lines stay.

Considered: keeping the row on the Hub page as well. A stuck board is found from its own page, and the menu is where the board's other whole-board actions (Pause, Repo review) already live.
