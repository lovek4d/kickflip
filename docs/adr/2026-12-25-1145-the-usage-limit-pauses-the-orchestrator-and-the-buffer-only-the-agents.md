# The usage limit pauses the orchestrator, and the buffer pauses only the agents

Amended by [Force run runs one task past every hold but the limit itself](2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md): the buffer leaves the agents of a task on Force run running, and the limit pauses them too.

lovek4d/kickflip#2056. Amends:

- [One status says how the orchestrator is, in the sidebar too](2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md) and [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md): a state more, paused, and the row says paused and not listening too.
- [The pause banner is red for work paused and orange for reducing](2026-12-05-0730-the-pause-banner-is-red-for-work-paused-and-orange-for-reducing.md): work paused is grey.
- [One flow starts an orchestrator when a wait needs one](2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md), [the hub restarts a session not listening and a server not answering](2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md) and [waking up is the phase before thinking](2026-12-22-1130-waking-up-is-the-phase-before-thinking.md): a pause no longer holds a start or a restart.
- [A bell pushes one summary each time its task goes idle](2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md): the orchestrator counts as out at the limit, not at the line.
- [Kickflip attach opens any board's orchestrator](2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md): only the limit and a logged-out Claude refuse a start.
- [A run that ended well or ran on overage isn't a limit stop](2026-12-10-1356-a-run-that-ended-well-or-ran-on-overage-isnt-a-limit-stop.md): extra usage in use but refused is a stop.
- [The hub reads usage first each beat](2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md): `usage.json` keeps a run's word on extra usage beside each figure.

At 100% of Claude's usage, a turn an event woke ended on the limit and never launched its watcher again. The hub read that as not listening, a red fault, and held the restart that would end it because usage was paused. So the red stayed until the pause lifted, and even a message from the owner couldn't end it.

The owner's rule: "usage buffer > pause board agents (no change to orchestrator), usage limit > pause orchestrator (we are forced to)".

## Decision

- **The limit is a fact of its own.** The gate carries `limit_resets_at` (`shared/usage-gate.mjs`): while a live Claude window is at 100% and Claude can't go on past it, when the last such window resets. The pause line and Pause hub don't change it. As it starts or ends the hub tells every board (`hub/gate-checks.mjs`), as for a pause.
- **Extra usage is no limit**, since nothing forces a pause then. The hub's usage reading keeps, with each window in `usage.json`, what the last run to say so said of extra usage in it (`extra_usage {on, at}`, `hub/usage.mjs` `eventWindows`): on when the run went on past that window's 100%, off when the run or extra usage itself was refused. A status line says nothing of it, so its figure keeps the run's word. `overageInUse` stays true once the extra usage is spent, and `overageStatus` then reads rejected, so that counts as refused, for a build's stop too (`shared/run-log.mjs` `onExtraUsage`).
- **With no run's word in the window, Keep going for it counts as going on**, as [a run that ended well or ran on overage isn't a limit stop](2026-12-10-1356-a-run-that-ended-well-or-ran-on-overage-isnt-a-limit-stop.md) has it for a build. A refusal outranks it: an account with extra usage off says so in every event, under the limit too, and Keep going lets nothing run there.
- **At the limit the orchestrator reads Paused, in grey**, whatever it was doing (`board/with-hub.mjs` `orchestratorState`). The header's tooltip, the panel and the sidebar's row add when it resets. The board menu says only Paused. Nothing on the board reads thinking or waking up, and its waits stay grey however old they are.
- **Past the line, or under Pause hub, nothing about the orchestrator changes**: its word, the header's tooltip, its starts and its restarts are as with no pause.
- **At the limit nothing starts.** A start that hadn't come back is taken back, so it isn't counted lost. The outage is marked `limited` in `resume-state.json`, which stands past the reset until its restart, so the board reads waking up then and not a moment of red. That restart doesn't wait for the board's builders, which resume at the same reset: the session's turns failed, so it runs nothing.
- **A real fault stays red**: one the hub can't start, for want of a folder or because a start failed or never came back before the limit. The sidebar's row says not listening too, in red, before any other word. It read idle.
- **A paused build isn't an agent running**, so it no longer makes its board's row read working.
- **The "Work paused" banner is grey**, by usage and by hand alike. Going past the buffer stays red and reducing parallel tasks orange.

## Why every wait starts one under a pause

A pause let an asleep orchestrator start only for a line that wasn't the hub's own work, such as the owner's message. The boards' audit logs from 12/03 to 12/25 show at most 2 starts a day on a board, and the longest pause in the hub's log was about 3.5 hours. So lifting the hold costs about one start a board in a pause.

A watcher still keeps the hub's own work events (`heldUsageEvent`) from waking a running session until the pause lifts. They ask for agents' work, which is what a pause holds.

## Considered

- **Running or Idle at the limit.** The owner picked Paused, since it can't answer even them.
- **Paused past the line too, with the reset time.** The sidebar's Hub row and the banner say that already.
- **Reading `overageStatus: "allowed"` under the limit as extra usage that will carry on.** Claude's docs don't say it means that before the limit, so only a run seen going on counts.
- **A listen state of its own for a session the limit left without a watcher.** Asleep already means that the hub starts it when something waits on it, which is true from the reset on, and every reader of the state knows it.
