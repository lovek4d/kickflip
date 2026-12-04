# Board Settings renames a board

Status: accepted (#1381). Builds on [a board is renamed with its route](2026-12-02-1100-a-board-is-renamed-with-its-route.md), which gave the hub `POST /_hub/rename-board`.

## Context

A board could be renamed only from a terminal, with `kickflip rename`. The owner asked for it in Board Settings, with the title and the route moving together, and a rename refused, with why, while a build or land runs on the board.

## Decision

- **A Rename board row sits above Close board** in Board Settings' Board section, opening a sheet: a Name box filled with the board's title, the address under it, and Rename.
- **The name rule is join's** (routes.mjs `nameProblem`, which `kickflip join` uses too): letters, digits and spaces, a route from the name hyphenated (`routeFromName`), refused when another site holds that route, open, starting, closed or as an earlier name. A board keeps its own route and may take back a name it had.
- **The sheet asks the hub about each typed name before any tap** (`GET /_hub/rename-board/<route>?name=`, rename-board.mjs `renameCheck`) → its route, a problem with the name, and why a route rename can't run now, from the same `checkRename` the rename runs. The problem shows in the address's place; the refusal shows under it with Rename off. Nothing is queued. Only the latest name's answer shows, and Rename waits for it.
- **A name that hyphenates to the board's route is its title alone**, with no restart note, and never held. The board's title as it is renames nothing, even when a join kept a title that hyphenates elsewhere.
- **Rename posts `{route, to, title}`** and its button waits on the hub. A refusal at the tap shows the hub's words in the sheet. On success the tab goes to `/<to>/` and the sidebar refreshes, as Close board does; when the answer lists `left`, the sheet shows those lines first, with Open board.

## Considered options

- **Checking the name in the page alone.** The page can't see the manifest, the earlier names or a builder that's open, so it would show a free address the tap then refuses.
- **Queueing a rename until the board is idle.** The owner chose refuse and say why.
