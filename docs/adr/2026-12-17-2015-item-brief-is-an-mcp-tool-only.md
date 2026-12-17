# Item brief is an MCP tool only

Writing an agent's brief (grill, prototype, research, visual, reviewer) is the orchestrator's alone, and it goes through the `item_brief` MCP tool. The CLI process refuses `item brief`, naming the tool; the tool runs the same `runCommand` code through the board server, so there is one path. The refusal sits at the CLI's entry (board/bin/board.mjs), not in the command.

The MCP server is the board server's own endpoint, so it is down only while the hub restarts or for a session not joined to the hub. With the tool missing, the orchestrator's brief wait stays open until the server is back; there is no CLI fallback (the owner: "Why would the mcp be down? Feels like it's critical at this point").

Owed briefs and the owner's taps stay as they were. SKILL.md's brief sentences shrank to one line, and its word cap fell with them.
