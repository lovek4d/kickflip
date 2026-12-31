# A waiting message draws last, and an answered one above its answer

The owner asked that the orchestrator's responses sit above newer messages still waiting on one: "if something still has
the thinking flag on it, it stays bottomed out on the thread". Of moving the reply up or the message down, the owner
picked moving the message down, keeping its send time: "as long as the task is sending.../waiting.../thinking... makes
sense yeah? still keep the timestamp time of send receipt but order however needed for reply cadence?"

Amended (#1689): the owner narrowed what stays at the bottom: "Messages should only hold at the bottom of a thread
while waiting, thinking should place it in a location as the orchestrator has “seen” it". A thinking message no longer
stays last.

Amended by [a message stays in the thread where it was read](2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md)
(lovek4d/kickflip#1802): a message moves once, to when its card was taken up, so the thinking, answered and cleared
placements below, and `answeredBy`, are gone.

Amended by [a send waiting behind a failed one reads retrying](2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md)
(lovek4d/kickflip#2233): a tap's line draws under the message it came with while that draws last.

A card's thread draws in this order:

- A message of the owner's the orchestrator hasn't picked up (sending, held for the host, not sent or waiting) is last,
  under every other line, several of them in the order sent. A bare tap's status line is such a message. One that reads
  waiting again, its card no longer the orchestrator's topic, is last again.
- A thinking one is where the orchestrator picked it up (`threadOf`'s `handed`, its first handover), and later lines draw
  under it. Its thinking count's `since` isn't used: that is when the card became the topic, which can be before the
  message was sent. A tap's line that starts a wait has no handover of its own and stays at its own time.
- An answered one is just above what answered it: its first reply, else the first orchestrator line after it was handed
  over (`threadOf`'s `answeredBy`). A reply directly under its message quotes nothing.
- One cleared with no line (acted on, linked, its card closed), and every other line, is at its own time.

Only the drawing moves (`public/ui-threads.js` `withReplies`). The stored logs, `threadOf`'s array and `item thread`
stay in time order, which the board's waits and the agents reading a thread rely on. Each message keeps its own time.

The open card's window keeps its top edge as a line's place in the drawn order, since a line's time no longer says where
it draws. A window opening at a message still drawn last is kept as everything after the line above those, so the message
stays shown once its pick-up or its answer moves it up.
