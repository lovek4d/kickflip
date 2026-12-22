# Waking up is the phase before thinking

lovek4d/kickflip#1858. A board whose orchestrator was being started read "waking up…" on its tasks and "idle" in the sidebar. The owner: "A board should not show idle while the user is waiting for something", and "Waking up should drop the … and get a pulsing dot, all gray. Becomes a phase prior to thinking in a way."

## When

**Waking up** means something waits on the orchestrator and it thinks about nothing yet: its board is asleep and nothing holds its start, it is starting, or it listens and hasn't taken anything up. So a message goes from waking up straight to thinking….

**Only the first wait reads it**, in the orchestrator's order (`board/wait-order.mjs orchestratorWaits`, then another board's question). Everything behind it reads waiting… from the start, since it waits for the first. While the orchestrator thinks about one thing, every other wait reads waiting…. A line therefore moves forward only, unless a wait that ranks higher arrives, or a bump moves one ahead, while the board is still waking: the first is then another one.

The backlog (a limbo wait) and a wait in another's hands wake nobody, so they never read it.

**Nothing is waking**, and lines keep waiting…, while a pause holds the start of an asleep board, Claude is logged out, or the board stopped listening. A pause doesn't hold a start for the owner's message. `hub/sessions.mjs wakeHeld` answers this by the same two rules `checkSessions` starts by.

## The row

A board's row reads **working**, **thinking**, **waking up** or **idle**, in that order. It reads waking up exactly while a wait does, so it can't disagree with a footer: `board/with-hub.mjs withHub` picks the wait and sends its start as `wakingSince`, which `GET /_claude/needs` passes on as `waking` and `wakingSince`. There is no paused: a board whose pause only holds ready tasks reads idle.

## The look

"waking up" with no ellipsis, a pulsing dot, word and dot grey, and its duration. Footers, New asks, board questions and cards draw it through `ui-progress-bar.js wakingUp`; the row draws the hub's status data as it does its other words.

Amends [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md) (a fourth word) and [a task reads waking up… while its orchestrator starts](2026-12-21-2231-a-task-reads-waking-up-while-its-orchestrator-starts.md) (asleep reads it too, only the first wait does, and the look).
