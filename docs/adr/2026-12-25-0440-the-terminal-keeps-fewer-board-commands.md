# The terminal keeps fewer board commands

Amends [kickflip attach opens any board's orchestrator, and no board is the hub board](2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md).

The owner wanted a picker for a command named with no board, and on reading what each command did: "what do start and resume do? should we allow close and reopen? rename?" Several no longer earned their place: the hub starts and resumes orchestrators itself, `attach` does when the owner wants one, and Board Settings and Hub settings close, rename and reopen.

## Decision

- **`start`, `resume`, `close`, `reopen` and `rename` are gone from the CLI.** Typed in the terminal, each says in one line where it went, and exits 2. The functions under them stay: the hub, `attach`, the settings pages, courses and `kickflip join` in a folder use them.
- **`leave` is for pages.** A board is closed in Board Settings, which stops its session and keeps it to reopen; `leave` did neither.
- **No MCP tool replaces them.** An orchestrator could only use one when the owner asked, and closing its own board would stop it mid-answer.

## Consequences

A board with no folder recorded, such as one just imported, is taken over by the `join` line its import prints; `start --repo` was the other way to give it a folder.
