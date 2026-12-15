# A session's ask is drawn as an External session's message

A Claude Code session hands work to a board with `kickflip handoff` or the hub's MCP request tool. Its words showed under the owner's name. The owner: "a handed off task currently reads as the owners, and it should read as \"External session\"".

- **The decision reads the stored route.** An ask whose `routed.via` is `handoff` or `external` is a session's (`board/ask-from.mjs` `authorOf`). No text is read for it.
- **Its own author.** `threadOf` gives the message `who: 'external'`, `by` "External session", with " · <label>" after it when a handoff was given one. It draws grey, the colour of every voice that is neither the owner's nor the orchestrator's, waits on pick-up as the owner's messages do, and counts unread.
- **The same words wherever the author is named:** the routed line ("Routed here from an external session: <reason>"), the New strip and the hub page's New rows, `item thread`, the Linear mirror and the Original task's asked line. A session's New task sits in the main strip, not under Orchestrator.
- **A move keeps it.** `ask move` carries `routed {via, by}` with no reason, so the ask stays a session's on the other board and draws no routed line.
- **Authority is unchanged.** The owner's Implement and answers come only from the owner.
