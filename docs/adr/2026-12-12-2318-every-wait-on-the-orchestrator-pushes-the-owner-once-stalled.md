# Every wait on the orchestrator pushes the owner once stalled

Status: accepted

Amends [a stalled card and an idle board push, and needs-you pushes go](2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md), which left the waits no card holds out of the stalled push.

The owner asked "How do we handle long round trip times? How long does a request wait for reply?", and picked filing a fix: another board's question, an overnight triage and the event waits (Slack messages included) re-woke the orchestrator for as long as they stayed open, and told the owner nothing.

## Decision

- **The stalled push reads the whole waits list** (`board/stalled-pushes.mjs`): the cards' waits, passed-over cards, the overnight triage, the event waits and other boards' questions. Limbo still never pushes, and a New task's triage is its card's intake wait.
- **One push per key.** A card's waits share its key, so a card pushes once whatever waits on it. A wait no card holds is keyed by its event, so each pushes once, tagged `stalled-<key>` like a card's.
- **The same rules hold:** Hub settings' Push after N minutes, timed from when the orchestrator owed the wait, nothing while the hub's not-listening push covers the board, and the push closes once the wait ends.
- **It opens what the wait is about:** an event wait's link (the PR's review, the audit task), a card's wait its card, and a triage, another board's question or a Slack message the board.

## Known limits

- The first check with this change pushes each such wait already stalled, once.
- An architecture review's event wait and its audit task's own card wait have different keys, so both can push.
