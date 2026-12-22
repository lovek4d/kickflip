---
status: accepted
---

# A land started from a tool call runs as a detached lander

The board's MCP endpoint ran each command that owns its process as a CLI child of the server and waited for it to exit ([Agents call the board through its server's MCP endpoint](2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md)). A land takes minutes: its wait for a test turn, the rebase, and the tests the change affects. While #1466 was being built, a builder done called as a tool waited 13 minutes for a test turn and was cut off by the client's tool timeout partway through the land's tests. The land died with the call. It left no outcome line and no process, and the card sat as if it were still landing until done was run again.

Decided:

- **The commands that can start a land run as a detached lander.** These are `builder done`, `builder verified`, `land` and `merge`. Called as tools, each runs the CLI detached in its own process group, with its output going to a log in the hub's logs folder. A restart of the server or the end of the call doesn't stop it. This is the shape the Merge tap already uses (server.mjs `runHeldMerge`).
- **The call waits a minute at most.** A refusal, a hand-back, or a land that ends within the minute answers as the CLI prints. A land still running after that runs on. The call returns a line naming the task and its log, saying the outcome arrives as the land's usual event and thread line.
- **Calling again waits on the running land.** The same command called on the same task while its lander runs doesn't start a second one. It waits on that lander, a minute at a time, and returns the lander's outcome once it ends. A builder waits on its land the way it waits on a helper.
- **A lander killed after the hand-off says so.** One that ended on a signal has no outcome of its own, so the server writes a `land-failed` fault line saying it stopped before it finished. A refusal is the land's own to report, and a call waiting on the lander gets it as its answer.
- **agent wait as a tool gives up after 4 minutes by default.** That is well inside the client's tool timeout. The CLI keeps its 9.
- **The rest stay in the call.** `test` and `builder start` are a builder's own run, and the builder reads their outcome. `build` and `install` are the orchestrator's and stay in a child as before. Every other command is a file write or a quick gh read.

The wait's length and `test` staying in the call are replaced by [A tool call hands off a long run before Claude cuts it off](2026-12-22-1105-a-tool-call-hands-off-a-long-run-before-claude-cuts-it-off.md).

Considered:

- Returning as soon as the lander starts. Most `builder done` calls hand back, and a missing `--summary` is refused in milliseconds, so the caller would lose its answer. The minute covers what fails fast.
- Writing a fault line when a cut-off call's land died, then relaunching it. The land would still run inside a call it can't outlive.
- Keeping a finished lander's outcome for a later call. Between the two calls the builder may have fixed and committed, so a later call starts a fresh land.

Not covered: a lander whose server restarts before it ends has no one watching its exit. If it is then killed, it leaves no fault line. Its own refusal still prints to its log.
