# Detach and uninstall take away what attach added

Amended by [kickflip attach opens any board's orchestrator, and no board is the hub board](2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md): the commands are `kickflip mcp add` and `kickflip mcp remove`.

`kickflip attach` registers the `kickflip-hub` MCP server at user scope and links the `kickflip-tickets` skill, so an uninstalled host kept a Claude server pointing at a hub that no longer runs.

`kickflip detach` runs `claude mcp remove --scope user kickflip-hub` and removes `~/.claude/skills/kickflip-tickets` only when it is a symlink pointing into `~/.claude/skills/kickflip`; a directory or a link elsewhere is the owner's and stays. `kickflip uninstall` runs the same step first. A refused remove (nothing registered) is not an error, as in attach.
