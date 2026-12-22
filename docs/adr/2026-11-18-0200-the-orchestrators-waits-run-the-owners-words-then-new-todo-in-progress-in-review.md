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
