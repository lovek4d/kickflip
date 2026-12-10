---
status: accepted
---

# A land started from the CLI runs as a detached lander it follows

[A land started from a tool call runs as a detached lander](2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md) moved the MCP path's lands out of the call. The CLI still ran the land in its own process. A builder calls the CLI from a Bash tool, which kills its command after 10 minutes. While #1592 was being built, a `builder done` was killed 14 minutes into its land's second test run. Nothing landed, and the thread said nothing. A hand-back now also runs the land's tests, so the cap can cut a hand-back off too.

Decided:

- **The CLI runs the same commands in a lander.** These are `builder done`, `builder verified`, `land` and `merge` on a board (`lander.mjs` LANDS, one set for both paths). The CLI process, `kickflip board` or `board/bin/board.mjs`, starts the CLI again as a detached lander in a process group of its own. Its stdout and stderr go to two logs in the hub's logs folder, and an environment mark tells it to run the land itself. The lander drops the mark at once, so a builder its land resumes lands detached in turn.
- **The CLI follows its lander.** It first prints a line naming the logs, saying the land runs on if the call ends, how to follow it (`tail -f` on both), and that the outcome arrives as the land's usual event and thread line. It then prints each log to its own stream as it grows and exits with the lander's exit code, so a refusal, a hand-back or a landing reads as before, a refusal still on stderr.
- **A caller killed mid-land leaves the land running.** The lander has no pipe to its caller and its own session, so the land finishes and writes its line.
- **A lander killed while followed says so.** It writes the same `land-failed` fault line the MCP path writes for a lander killed after its hand-off.
- **Inside the process, nothing changes.** `main` still runs every command inline. Tests and the MCP server's in-process commands call it, and the decision to detach sits only at the process entry (`lander.mjs` cli).

Considered:

- Returning at once, as the MCP call does after its minute. Through Bash, the caller keeps its output only while it waits. The cap, not the board, decides when that ends, so the CLI follows the land to its end.
- Holding the follower's output back for a moment, so a quick refusal doesn't print the follow line. The line is short, and a caller can be killed at any moment.

Not covered: a lander killed after its follower is gone leaves no fault line, as with a lander whose server restarted on the MCP path. A held Merge's land (server.mjs `runHeldMerge`) is a CLI `merge`, so it now runs in a lander that the server's detached CLI follows. That costs one more process, and its log holds the same output.
