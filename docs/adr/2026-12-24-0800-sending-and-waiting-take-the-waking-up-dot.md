# Sending and waiting take the waking up dot

lovek4d/kickflip#1953. The owner: "waiting should get a pulsing dot. same for sending. both gray to match. represents a transaction state kind of."

What the owner sent reads sending… and waiting… with the pulsing grey dot that [waking up](2026-12-22-1130-waking-up-is-the-phase-before-thinking.md) has, drawn by one helper, `board/public/ui-progress-bar.js grayPulse`: a thread message's footer, a New entry, submitted answers in the thread and the questions sheet, and a tap that is sending, a recommended reply's send included.

A card's **waiting for orchestrator** has the same dot, whoever started the wait, as the sidebar's waiting does (lovek4d/kickflip#1999; the owner: "Why is waiting on staged not given a pulsing dot?").

Every **waiting…** has it too, whoever's line it is (lovek4d/kickflip#2027; the owner: "Why does staged waiting not have a pulsing dot"): the board's own lines such as Marked as staged, a builder's calls, another board's question and an outside session's messages.

**No dot** for not sent or waiting for the host, where nothing is moving. A script run's waiting waits on the owner's tap, so it stays plain.

A sending tap's status line keeps its command's mark and draws no spinner: the dot is its one moving mark. This replaces the spinner of [a sending tap spins in its status line](2026-11-18-0500-a-sending-tap-spins-in-its-status-line.md).
