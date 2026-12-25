# A new ask has a Start while it waits

**Date:** 2026-12-23

Amended by [The board stores who let a task start](2026-12-25-0306-the-board-stores-who-let-a-task-start.md): a waiting
ask's `ask.start` is read from the go-ahead its card stores.

## Context

A Start could be given in the New task sheet, and the board already counted one sent on an ask before it was sorted, but nothing on the page sent one. An owner who wanted to Start a task they had just made waited for its card.

## Decision

- A New strip row has a Start left of its trash or X: the header's play glyph, gray until the task has its Start, orange and untappable after. A tap confirms first.
- Orange is read from what is stored: a waiting ask's `ask.start` (its `quick` or a Start tapped on it), an unsent New task's `quick`, and on a Ticket created row the task's lane and phase. A Start on its way, read from the outbox, is orange and faded.
- A waiting ask's tap goes through the outbox behind the ask's own send, and waits for that send's Retry when it fails.
- A created row's tap is the task's own Start, the header's confirm and send, and never dismisses the row.
- A Start that reaches the board after its ask was sorted is the task's own, with the same refusals. One whose ask was folded into another task, or moved to another board, is refused, and the row reads not started with Retry and X.
- A Slack ask has no Start, as a Slack message is discussed first. Added to rows, Done tasks, another board's question and the hub page's rows have none.
