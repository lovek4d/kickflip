# board.mjs help is per command

Any `--help`, even `board.mjs reply --help`, printed the whole usage text: 110 KB, about 27.6k tokens by chars/4. A usage refusal printed one line and pointed at that `--help`, so a session that hit one often paid for the whole text to fix a flag.

`board.mjs <command> --help` (or `help <command>`) now prints only that command's blocks; a group such as `builder --help` prints the signature line of each command under it. Bare `--help` prints the header and one signature line per command, 5.4 KB. A usage refusal prints its message, then the refused command's blocks, in place of the pointer; a refusal with no known command keeps the pointer. `install` prints `build`'s blocks, as its alias.

The blocks come from `USAGE` itself: a line indented two spaces opens one and deeper lines continue it, and a block belongs to the longest command its words start with. Building the blocks throws on a block that names no command and on a command with no block, so the text and `COMMANDS` can't drift apart.

The usage text drops its 57-column description layout for hanging indents rewrapped at 118 characters, and the header's ticket prose shrinks to its contract with a pointer to SKILL.md's Tickets: the whole text is 67 KB (about 16.8k tokens), though no single call prints it any more.

Considered: an MCP server for the board's commands, with typed schemas checked before a call. A board.mjs call costs about 0.1 s over bare node, so a persistent server saves little time; the refusals that cost turns depend on board state, which a static schema can't check; Codex workers would still need the CLI. A benchmark of a full MCP server is its own task.
