# A card has no answered state

A reply on a New task's card is a message in its thread, and the card stays in Todo
([a new task is a conversation](2026-11-12-0500-a-new-task-is-a-conversation.md)). The `answered_at` field, its lane
rule and its move line served only cards stored before that.

Decision: a card stores no answered state.

- The board reads no `answered_at`. One left on a stored card is ignored.
- There is no migration: no open card on any board of the hub carried it when it was dropped, and the ones that did
  were closed.

This replaces the `answered_at` line in [an answer shows on its card alone](2026-12-21-0731-an-answer-shows-on-its-card-alone.md)
and the answering rule in [every ask is a task card](2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md).
