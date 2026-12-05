# A waiting message draws last, and an answered one above its answer

The owner asked that the orchestrator's responses sit above newer messages still waiting on one: "if something still has
the thinking flag on it, it stays bottomed out on the thread". Of moving the reply up or the message down, the owner
picked moving the message down, keeping its send time: "as long as the task is sending.../waiting.../thinking... makes
sense yeah? still keep the timestamp time of send receipt but order however needed for reply cadence?"

A card's thread draws in this order:

- A message of the owner's still on its way to an answer (sending, held for the host, not sent, waiting or thinking) is
  last, under every other line, several of them in the order sent. A bare tap's status line is such a message.
- An answered one is just above what answered it: its first reply, else the first orchestrator line after it was handed
  over (`threadOf`'s `answeredBy`). A reply directly under its message quotes nothing.
- One cleared with no line (acted on, linked, its card closed), and every other line, is at its own time.

Only the drawing moves (`public/ui-threads.js` `withReplies`). The stored logs, `threadOf`'s array and `item thread`
stay in time order, which the board's waits and the agents reading a thread rely on. Each message keeps its own time.

The open card's window keeps its top edge as a line's place in the drawn order, since a line's time no longer says where
it draws. A window opening at a message still drawn last is kept as everything after the line above those, so the message
stays shown once its answer moves it up.
