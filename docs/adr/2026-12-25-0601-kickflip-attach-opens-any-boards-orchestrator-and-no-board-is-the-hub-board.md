# kickflip attach opens any board's orchestrator, and no board is the hub board

Supersedes [every board runs in the background, the hub board too](2026-12-18-1130-every-board-runs-in-the-background-the-hub-board-too.md) on the hub board's flag, prompt line, `kickflip hub` and move out of a terminal, and [the hub session is a dev-time role](2026-10-31-0024-the-hub-session-is-a-dev-time-role.md). Amends [any session reads the boards and files through the hub's MCP endpoint](2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md) and [detach and uninstall take away what attach added](2026-12-08-1900-detach-and-uninstall-take-away-what-attach-added.md) on the commands' names, and [models and land tests are hub settings only](2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md) on when a hub board took a new model.

Since every board runs in the background, the hub board was a flag, `hub: true` in one manifest entry, that changed small things on one board: a line in its prompts pointing it to a page of its own, a command that opened it, a model change applied at once, and a Landing section. Each was either useful on every board or already said elsewhere. The owner: "The orchestrator should always be the orchestrator that the board starts".

## Decision

- **No board is flagged.** `hub: true` is gone from the manifest and its readers, with `set --hub`, `set --no-hub` and `join --hub`. The `drop-hub-flag` migration takes it off each board as its server starts, a closed one's once it is reopened. `export --hub`, which exports the whole hub, is another thing and stays.
- **`kickflip attach <board>` opens a board's orchestrator in the owner's terminal.** It runs `claude attach` on the background session the board has. With none running it prints "Waking up…", counts the seconds, starts one through the one start flow and attaches to it. It never makes the session that calls it the orchestrator. With no board named it lists them.
- **The start is a process of its own.** Ctrl-C at "Waking up…" ends the wait and not the start, which would otherwise stop half way with the session's id unrecorded. It needs no hub running.
- **A start that can't happen says why and exits with an error**: Claude logged out, usage or the hub paused, or the start's own failure. A session already running is attached to whatever the pause.
- **The commands for the hub's MCP endpoint are `kickflip mcp add` and `kickflip mcp remove`**, which were `attach` and `detach`. `kickflip detach` says the new name.
- **A new Orchestrators model applies at each board's next start**, and Hub settings says so. No session is stopped to take it.
- **The hub session's page is gone.** What it said is in a wait's Next, a command's refusal or its help. What held only for kickflip's own board belongs in that board's rules.

## Considered

- **Starting through a hub endpoint**: attach would then fail while the hub is down, which is when a terminal is most wanted.
- **Keeping `kickflip hub` as another name for attach**: it would need a board to mean.
