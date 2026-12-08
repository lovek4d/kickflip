# A board files a ticket in another board's project or repo

Follows [one tickets module owns every Linear and GitHub issue read and write](2026-12-07-1852-one-tickets-module-owns-every-linear-and-github-issue-read-and-write.md): boards no longer reach each other with `!kfb`, but through tickets and their relations. Handoff stays for work that is a task on another of this hub's boards; this is for a ticket in that board's own project or repo.

- **`ticket file <file>/<id> --to <route> --title <t> [--text | --file]`** (and the `ticket_file` MCP tool) creates a ticket through the tickets module's provider for the named board's ticket source: its Linear team and project, or its GitHub repo. It is assigned to the owner, as every ticket kickflip creates is, and prints `filed <ticket> <url>`.
- **The filing task's thread names the ticket in full**, `owner/repo#n` on GitHub and `TEAM-n` on Linear, in a blue "Filed … for /<route>" line linking its issue.
- **The other board takes it in as its Pull in issues setting says.** Filing writes nothing on that board.
- **A board with no ticket source, or this board, is refused**, and nothing is filed.
