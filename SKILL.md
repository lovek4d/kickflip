---
name: kickflip
description: The kickflip hub's boards on this host. Use to read a board's tasks, to send this session's work to one (/kickflip handoff [board]), to put a page on the hub (/kickflip page <route>), or to open or make a board (/kickflip board [name]).
---

# kickflip

Kickflip's hub runs boards on this host. A board holds tasks, and its own orchestrator, which the hub starts, takes them to landed code. You never become one: you read boards and send them work.

## With the MCP server

A session with the hub's MCP server has `mcp__kickflip-hub__` tools:

- `boards` lists the boards by route, which the other tools take.
- `item_thread` prints a task's thread and `waits` what a board's orchestrator owes. A task is the resource `kickflip://<route>/<file>/<id>`, its notes at `/notes`.
- `file` files a new task from its words, and the hub picks the board. Say what it is for, what is done, what is left, and the files and links a builder needs.
- `tickets_subscribe` follows a Linear ticket or a GitHub issue; the kickflip-tickets skill says how to hear it.

With no such tools, `kickflip mcp add` gives them to every new Claude session on this host, and `kickflip mcp remove` takes them away. Run it only on the owner's yes. This session won't get them, so use the commands.

## With the commands

- **Hand off**, `/kickflip handoff [board]`: `kickflip handoff` prints the boards. Write the objective to a file, run `kickflip handoff <route> --file <objective> --label <this session's name>`, and give the owner its link. It also names the board, which `file` can't.
- **Put a page on the hub**, `/kickflip page <route>`: `kickflip page <route> --port <n>` for your server, or `--dir <folder>` for plain files. Give the owner its `url` once curl returns 200 and it renders at 390px without sideways scroll. A page's own links follow the prefix rule in `~/.claude/skills/kickflip/docs/reference.md`.
- **Open or make a board**, `/kickflip board [name]`: run `kickflip board ["<name>"]` and pass on what it prints. Run a `kickflip join` it offers only on the owner's yes.
