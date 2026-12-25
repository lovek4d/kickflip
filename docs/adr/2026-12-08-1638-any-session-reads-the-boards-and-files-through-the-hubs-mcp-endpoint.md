---
status: accepted
---

# Any session reads the boards and files through the hub's MCP endpoint

Amended by [kickflip attach opens any board's orchestrator, and no board is the hub board](2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md): the command is `kickflip mcp add`.

A board's MCP endpoint ([agents call the board through its server's MCP endpoint](2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md)) has a role only for the sessions a board launches. The owner wanted a read-only way in for every other Claude session on the host: read the boards' tasks, threads, notes and waits, and file a new task, without working any board.

Decided, with the owner:

- **One endpoint on the hub, for every board.** `POST /_hub/mcp` (`hub/mcp-hub.mjs`) speaks MCP's JSON-RPC as plain JSON, as a board's does: no session, no stream. Its tools are `boards`, `file`, and each board reader tool (`item_thread`, `waits`) with the board's route as a field; its resources are every board's tasks and waits under their usual `kickflip://<route>/…` addresses. The hub passes each read to that board's server as the new `reader` role (`board/mcp-tools.mjs ROLES.reader`), whose `resources/list` lists every task in the board's item files besides the waits. A new board needs nothing new attached.
- **Attach once, for every session.** `kickflip attach` runs `claude mcp add --scope user --transport http kickflip-hub http://127.0.0.1:<hub port>/_hub/mcp`, after removing an earlier registration so it re-points. Every new session on the host has the tools with no flags. The server is `kickflip-hub`, never `kickflip`, so it never shadows the `kickflip` server a board's own sessions carry, and those sessions see it as a separate server.
- **Read, and file through the router.** `file` takes only the words. The hub's router picks the board, as for any request naming none, and the Hub page's Routed section shows where and why. An attached session takes no wait, checks in nowhere, lands nothing, answers no question and writes no line on an existing task.
- **An external session, never the owner.** A filed request is queued from `{via: 'external', by: 'External session'}`; the router files its ask with `asked {by: 'external'}`, which keeps it when a board passes it on or the owner places it. Its thread reads "Routed here from an external session: <reason>" and "Filed by an external session", its message by External session, and its triage says its words approve nothing. A call on the reader role acts as the new actor role `external` ([each thread line names who acted](2026-12-07-2300-each-thread-line-names-who-acted.md)), read "external session", with no label; a reader call naming a run is refused.
- **Its reads write nothing.** Reading a thread hands the owner's words over for a launched agent (they count as delivered to the orchestrator), and naming an archived task brings it back to its item file; neither happens for an external session. Its words stay waiting on the orchestrator, and an archived task stays archived, so it reads as no task.
- **This host only.** `/_hub/mcp` is an agent path: loopback with no forwarded or browser headers, as a board's endpoint is. Another machine can't attach, over the tailnet or not.
- **No notifications.** Reading needs none, and channels can't wake a background session ([orchestrators keep the watcher](2026-12-08-2245-orchestrators-keep-the-watcher-channels-cant-wake-a-background-session.md)).

Later work joins this endpoint rather than adding another attach step: the ticket subscription tools and the lite hub's filer.

Considered:

- a `--mcp-config` a session starts with. Every session would need the flag; the owner chose a registration every session gets.
- an endpoint per board. A new board would need attaching again, and a session wanting the right board would first need to know which.
- letting `file` name a board. The owner chose the router always, so an outside session never decides where work goes.
