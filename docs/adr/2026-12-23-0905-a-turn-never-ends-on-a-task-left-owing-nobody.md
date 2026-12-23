# A turn never ends on a task left owing nobody

#1908. A sorted Todo task with nothing asked, nothing running and nothing blocking it owes nobody anything, so nothing brings it back. The `limbo` wait existed to catch it, by waking the orchestrator later about a task it had left itself. The moment to catch it is the end of the turn that left it.

Amends [a card owing nobody, or with the owner's word last, waits on the orchestrator](2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md), whose `limbo` wait goes ([one table says which waits and events wake the orchestrator](2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md)), and [every card the orchestrator takes up is answered before it moves on](2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md), whose end-of-turn check gains this case.

## Decision

- **The Stop hook refuses to end a turn on such a task and names it** (`board/left-idle.mjs`, `hooks-plugin/hooks/watcher-stop.mjs`), when the orchestrator wrote on it last. It is let through once the task has a Start or Done asked, a question, a block, an agent running or due, or a reply asked of the owner. Like the hook's other reasons, it holds a turn once.
- **Only what this turn left.** The turn began at the watcher's last wake, which a watcher relaunched within the turn carries as `last_wake` in `data/watcher.json`. A backlog from earlier turns holds nothing.
- **`brief` lists all of them**, so a fresh session sees the ones earlier turns left.
- **Who wrote is the line's stored `actor`.** The board's and hub's lines count for nobody, nor does a status line a command wrote or a line naming another task.

## Considered

- **Holding the turn for every idle task.** No: a session would have to clear the whole backlog before its first turn could end.
