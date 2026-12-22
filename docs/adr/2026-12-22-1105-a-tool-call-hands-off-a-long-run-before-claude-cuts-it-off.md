---
status: accepted
---

# A tool call hands off a long run before Claude cuts it off

Claude's client ends a tool call after 60 seconds. A call that finishes a build waited exactly as long before answering that its run goes on ([A land started from a tool call runs as a detached lander](2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md)), so the client nearly always won: of 288 `builder_done` calls, 200 came back timed out. The builder then ran `builder done` again as a typed command, which can't see the running one, and started a second check. `test` had no hand-off at all, and 40 of 209 calls timed out.

Decided:

- **The call waits 45 seconds**, so the board's answer arrives first.
- **`test` hands off and joins as the finishing commands do.** It runs detached in a lander, and the same call made while it runs waits on it. This replaces that record's rule that `test` stays in the call.
- **A test call joins only a run of the same worktree, base and files.**
- **A joined test answer says it came from the run already going.** A test run has no event naming the code it tested, so a builder that edited since runs `test` again.
- **A finished test run is not kept.** The files may have changed, so a call made after it ends starts a new run, and the hand-off names the log that holds the old one's output.
- **A killed test run leaves no thread line.** It lands nothing.

`builder start` stays in the call.
