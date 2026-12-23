# Waking up is only an orchestrator that isn't running

lovek4d/kickflip#1885. Amends [waking up is the phase before thinking](2026-12-22-1130-waking-up-is-the-phase-before-thinking.md): when a wait reads waking up, and what the sidebar row says.

## Context

A wait read "waking up" while the orchestrator wasn't running, while it was being started, and while it ran and hadn't yet taken the wait up. The third is by far the most common, so the owner read the words as an orchestrator that had stopped: "Why do I see waking up even when the board was recently interacted with?" The orchestrator had been running for hours.

## Decision

- **Waking up means the orchestrator isn't running**: the board is asleep or starting.
- **A listening board's wait that nobody has taken up reads what the ones behind it read**: "waiting…" on a message, a New ask and another board's question, "waiting for orchestrator" on a card.
- **The sidebar row gets the word "waiting"**, between waking up and idle: grey, its dot pulsing, counted from when that wait began. A board never reads idle while the owner waits for something (the owner, lovek4d/kickflip#1858).
- **The row and the footers can't disagree**: `board/with-hub.mjs withHub` picks the one wait, and sends its start as `wakingSince` or as `waitingSince`, which `GET /_claude/needs` passes on.

Which wait is first, and when nothing is waking, are as before: a held start, a logged-out Claude and a board that stopped listening read what they did.
