# A board refuses an event meant for another board

A board's manifest port is only a claim. When a board server is down, as in a restart, `freePort` (hub/board-site.mjs) can hand its port to another board, one a test joined in a scratch home included, and when the first server comes back it holds a port the manifest gives to the other. The hub's `appendEvent` (hub/boards.mjs) posted to that port and the wrong board wrote the line: a test's `ping` reached the live board that way, and an ask could arrive as if the owner had sent it.

Decision, two guards:

- **A board takes only its own events.** `appendEvent` sends the board's folder in an `x-kickflip-board` header, URI-encoded since a header carries nothing past 255. The board server decodes it and compares it with its own folder by real path (`samePath`), and answers 421 `{error, board}`, `board` being its own folder, before it reads or writes anything. On that answer nothing was written anywhere, so `appendEvent` appends the line to the right board's own log, as it does when nothing listens on the port, and the hub's log names the port and the folder of the board that held it. Every other failure throws, as in [A hub event a board took is never written twice](2026-11-05-0820-a-hub-event-a-board-took-is-never-written-twice.md). An event with no header, from a page or an older kickflip, is taken as before.
- **Tests keep off the live ports.** `freePort` starts from `KICKFLIP_FIRST_SITE_PORT` when it is set, else 4600. `shared/temp-dir.mjs`, which every test home is made through, sets it to 14600, so a board joined in a test never takes a port from the live range, and child processes inherit it.

Other requests a process sends a board by its port: `/_claude/changed` only makes the board build again, `/_claude/needs`, `/api/working` and `/mcp/reader` only read. Left as they are, since none writes.
