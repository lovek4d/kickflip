# A sending tap spins in its status line

A tap that logs a thread status line draws that line at the thread's foot at
once, and while it is sending the line reads "sending…" after its time, as an
unsent message's footer does (ui-threads.js PICK_UP). Every line keeps its own
mark, and the pulsing dot before "sending…" shows it is on its way
([Sending and waiting take the waking up dot](2026-12-24-0800-sending-and-waiting-take-the-waking-up-dot.md)
replaced the spinner in the mark's place).

The card shows no "sending…" word: only the tapped button spins
(2026-11-17-1335-a-sending-card-button-spins-and-the-lane-waits-for-the-board.md).
