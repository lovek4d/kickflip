# One status says how the orchestrator is, in the sidebar too

Amended by [the orchestrator's waits are in its one sheet](2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md): it has a state more, logged out, ahead of every other, and the row says it too.

lovek4d/kickflip#2014. Amends [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md), [waking up is only an orchestrator that isn't running](2026-12-22-1617-waking-up-is-only-an-orchestrator-that-isnt-running.md) and [Exit stops the orchestrator, and the next wait starts a new one](2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md).

Amended by [the usage limit pauses the orchestrator, and the buffer pauses only the agents](2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md): it has a state more, paused, and the row says paused and not listening too.

A board's row read idle whether its orchestrator was up or not, while the board's menu said asleep once its session had stopped. The owner asked for the word in the sidebar too, "if the orchestrator has idled out its 1hr window", and that it "should be dry with the orchestrator status used in the board menu etc". The page worked its state out from the watcher and the wait, and the hub worked out the row without looking at the orchestrator at all.

- **One function gives the state**: `orchestratorState` in `board/with-hub.mjs`, on the board's server. It answers working, awake, waking, asleep, starting or deaf. `api/board` and `GET /_claude/needs` both carry it as `orchestrator`; the header, the menu, the panel and the sidebar's row read it. The page adds only what it alone knows, that the server doesn't answer. `JOIN_STATES` (`board/public/ui-enums.js`) is the one table of its words and colours, which the hub reads for the row's asleep.
- **Asleep** is a session that stopped and that a wait would start, as before, and now also one that still runs with its last turn over an hour old, nothing for it to take up and no step under way. The hour is `CACHE_TTL` (`hub/session-activity.mjs`), the same one that decides whether a start resumes or begins afresh and when an idle session is stopped. The hub stops most such sessions within seconds of the hour, so the second case shows while a wait it already picked up holds its session.
- **The row** reads working, thinking, waking up, waiting, then asleep, else idle. Asleep is a plain grey dot with no duration. Starting and not listening still read idle there: faults stay in the red lines.
- **Delivery doesn't change.** `listenState` (`hub/boards.mjs`) keeps its answers, which delivery, faults and the logo's dot read: a running session past its hour still listens.
- **Exit reads whether a session runs** (`join.running`), not the state's word, so it shows for an asleep, starting or waking orchestrator whose session is up, and the panel keeps that asleep session's command and Copy. It also shows on a board that isn't listening with its session gone, where an exit ends the outage so the next wait can start again.
- **It arrives by itself.** Nothing is written as the hour passes, so the board's minute check finds the changed answer and signals the pages, and the hub's 15-second look reads it for the sidebar.

`checks.watcher` left `api/board`, since `orchestrator` says all it did.

Considered: the hub working out asleep for the row from the `listen` it already has. It is less to send, but it is a second place that decides the word, and it can't see what the board's waits say.
