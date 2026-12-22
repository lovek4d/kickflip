# The sidebar reads an orchestrator as asleep, starting or not listening

Superseded in part by [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md): the row says none of the three; the board's menu and header do.

With [one flow starts an orchestrator when a wait needs one](2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md), a board with nothing waiting has no orchestrator on purpose. The sidebar therefore reads three states:

- asleep (grey): no orchestrator runs and nothing needs one; the resting state, including after the idle hour.
- starting (orange): from the moment the hub starts or resumes one until its watcher is up. One word for both; "waking…" is gone.
- not listening (red): a fault only: the hub's start failed or went unanswered, or a session runs deaf.

`listenState` returns `starting` where it returned `waking`; the sidebar, the events link and the not-listening push read it unchanged.
