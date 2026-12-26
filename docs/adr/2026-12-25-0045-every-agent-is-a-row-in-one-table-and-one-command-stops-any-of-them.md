# Every agent is a row in one table, and one command stops any of them

lovek4d/kickflip#2012, 2026-12-25.

## Context

The orchestrator could stop a build with `builder stop` and a skill with its `--skill`, and nothing else. A stuck grill, prototype, visual agent, reader or helper was ended by its process id: the board's own words told the orchestrator to kill the process and let the board close the run, when its rule is never to kill. The board then read that run as one that had failed or asked nothing.

The gap came from how the kinds were written down. Each fact about a kind of agent sat in a set or a chain of conditions of its own, in `board/agent-kinds.mjs` and in the function that launches a run, so a command written for builds had no list of the others to fail against.

The owner asked: "can we have a seam for this? maybe builder becomes a type of agent? or is it too different for that to make sense?"

## Decision

**A builder is a kind of agent, and each kind is a row** of `AGENT_KINDS` (`board/agent-kinds.mjs`): builder, helper, lander, rebase run, grill, prototype, visual agent, reader and skill. A row says what the kind is called, whether it writes code, whether it plans, which Todo phase it works in, whether it always runs beside the card's work, whose tools it gets, and whether the orchestrator's brief starts it. The sets that code reads, such as the kinds the orchestrator briefs, are made from the rows.

**What a launch takes is a second table, `LAUNCHES`** (`board/headless.mjs`), keyed by the same kinds: the brief and the folder. It is apart because the first table is a leaf that `board/domain.mjs` imports, and the briefs are not. A test fails a kind with a row in one and none in the other. `launchRun` reads both, and was `launchBuilder`.

**`agent stop <key>` stops any agent the board launched on a task**, with everything it started. A task's build is one run, whether its builder, lander or rebase run is what runs. With several agents running it stops none and names each with the command that stops it, and `--agent <name>` picks one. The others go on. An agent that a session launched is refused, as before.

What follows a stop is the kind's:

- **A build** keeps what it had: its record stays open, marked stopped, nothing relaunches it, and its hand-back and land are settled.
- **A grill, prototype, visual agent or reader** has its record closed and marked stopped, and what it was asked goes back to the orchestrator. The request is owed on the task again without its brief, so the board launches nothing from the one that ran. The wait says to brief it again or answer it in the thread, and the orchestrator's next message on the task, other than one with `--keep`, ends it. The command prints which request that line ended and how to brief it again, an owner's tap among them. The request goes back before the agent's processes stop, so a stop cut short loses none, and one asked for meanwhile is kept beside it, both in the entry's `asks`. The run itself waits on nobody: it has no output to answer.
- **A skill or a helper** has its record closed. The agent that waits on the helper reads that it was stopped and goes on without it.

**`item stall` stops the build's helpers too**, since the stalled task's records are all marked stopped. A build's own stop leaves its helpers running, as they are agents of their own.

**`builder stop` is gone, and its name answers with the new one**, in the CLI, its help and the MCP endpoint. A session lists its tools as it opens, so one from before the change has `builder_stop` and no `agent_stop`: the answer gives the shell form as well.

## Not done

- The other `builder …` commands keep their names. `builder start`, `progress` and `done` are every kind's check-in, but every brief, tool list and running agent holds those names, and no behaviour would change.
- `land stop` stays: a land can run with no agent.
- The subagents an agent starts inside its own session get no row. The board doesn't launch them, and they end with the session.

This amends [planners and implementers are two kinds of agent](2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md), whose two kinds are now a field of each row, and [the orchestrator stops the board's own runs](2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md), which refused a planner.

Amended by [the owner stops any running agent, and it stays stopped](2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md): the same stop answers the owner's tap on a running agent's row, names the owner, and gives no request back.
