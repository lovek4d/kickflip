# The orchestrator's waits run the owner's words, then New, Todo, In Progress, In Review

- **One order for the waits** (owner, T-497). `domain.mjs orchestratorWaits` lists, after the bumped cards: the owner's words waiting on a reply or an answer (`reply`, `answer`) on any card; New (`intake`); then each lane's waits down Todo, In Progress and In Review. Within each group, oldest first (`since`). The watcher prints the waits file in that order, and its collapsed `still waiting` line groups by kind in it.
- **Why.** The owner waiting in real time comes first; New is unsorted work; a build already running in In Progress or a PR in In Review loses nothing by waiting. Before, a Todo line could print above an In Progress one by board order only.
- **Kept.** A bump still puts a card's waits first (2026-11-06-1700), and `limbo` waits still come last, so cards owing nobody anything stay a batch behind the real work.
- **Dropped.** The first notes' rule "don't start a Todo wait while an In Progress one is open": the order is plain top-down.

## Amended 2026-12-22: the owner's words come before a bump

The owner (lovek4d/kickflip#1851): "User messages should be first priority for the orchestrator to respond to in its queue", and "Bumped tasks should lose to messages yes. Messages don't have to interrupt running work, just affects queue". Before, checking a bumped task's build came ahead of a message the owner wrote on any other task. The order (`board/wait-order.mjs orchestratorWaits`) is now:

1. The owner's words on any task: replies, answers and new asks, one group. The bumped tasks' come first, the earliest bump first, then the oldest.
2. Test runs past their time limit, which hold the host's test turn.
3. The bumped tasks' other waits, the earliest bump first.
4. Someone else's words: a teammate's Slack message, then a new task a teammate, a session, an agent or a schedule asked for. The board marks these `notOwner` from the event that carried them.
5. Each lane's waits down Todo, In Progress and In Review, then `limbo`.

It changes what the orchestrator takes up next, and stops nothing that is running. [An orchestrator's command goes to the background at 15 seconds](2026-12-22-1055-an-orchestrators-command-goes-to-the-background-at-15-seconds.md), so the session is free to take it up.

## Amended 2026-12-22, later: messages from outside the board come right after the owner's

The owner (lovek4d/kickflip#1859): "All slack/external messages me or otherwise go right after board messages, ahead of other agents but behind board user". This replaces the order above, which put the owner's own Slack messages with their board ones, a teammate's behind the bumped tasks, and a message in a reviewer's day thread behind every lane:

1. What the owner wrote on the board: replies, answers and new asks.
2. Messages from outside the board, whoever wrote them, the owner included: a Slack message on a task, a comment on its Linear or GitHub issue, a new task asked for from Slack, a message in a reviewer's day thread that expects an answer, and a person's comment on a PR. One group.
3. Test runs past their time limit.
4. The bumped tasks' other waits, the earliest bump first.
5. A new task an agent, a session, a schedule or another board asked for.
6. Each lane's waits down Todo, In Progress and In Review, then `limbo`.

In groups 1 and 2 the bumped tasks' come first, the earliest bump first, then the oldest.

- **The mark.** Each wait on someone's words carries `from`, `board`, `outside` or `agent`, read off stored fields: the event's outside source (`ask-from.mjs outsideOf`), and who asked. It replaces `notOwner`, and is dropped once the waits are ordered.
- **One reply wait can hold several messages.** It is the board's while any of them was written on the board, so an outside comment beside the owner's words never holds them back.
- **What keeps its old place.** A day-thread message that expects no answer stays at the end. A PR comment Codex wrote (`bot`, stored as the hub queues it) and one its running builder answers stay with their task's lane.

Superseded in part by [a bump says whether a task goes first, never where among the bumped](2026-12-22-1213-a-bump-says-whether-a-task-goes-first-never-where.md): bumped tasks' waits no longer go the earliest bump first.
