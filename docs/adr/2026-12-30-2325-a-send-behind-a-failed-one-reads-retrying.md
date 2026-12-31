# A send waiting behind a failed one reads retrying, and a tap with words draws its line

The owner on lovek4d/kickflip#2233 (12/26), with the network off: "it seems a message sent with another action like move
to done stays sending instead of retrying (maybe a sequence thing?) and I don't see a move to done in the thread". A Done
waits for the messages written before it, so it made no try of its own and read sending… with no X, and a tap with words
drew only its message. Of where "Marked done" goes once both get through, the owner picked "Keep it under its message".

## Waiting behind a failed send

- **It reads as that one does:** retrying, in red, with its X, in the thread, on its task's footer and lane, and in the
  banner ([A send still trying after 15 seconds is named in a banner](2026-12-26-1300-a-send-still-trying-after-15-seconds-is-named-in-a-banner.md)).
  This holds for any send that waits, directly or through others that wait. Behind one still on its first try it reads
  sending….
- **A tap on its red word tries the one it waits for**, since it has no try of its own to make.
- The outbox stores the failed send's `sendId` on each that waits for it (`behind`, `public/app-outbox.js`), worked out
  again on every save, so every reader of a send's state reads it from the entry.

## A tap with words

- **It draws as the thread will read once the board has it:** the owner's message, and the tap's line under it, such as
  "Marked done" or a Start's "Marked as staged", in the same state.
- **One X takes both back**, on a bracket beside the two. A request, a Grill or a Prototype, is one message with its own X.
- **A refusal records neither**, so the message reads "not sent" and the line "refused: " and the reason.
- Once the board holds the message and not the tap, only the line is unsent, as before
  ([A tap's message names the tap it came with](2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md)).
- **The line stays under its message while that draws last**, rather than at its own time above every waiting message.
  This amends [A waiting message draws last](2026-12-05-0220-a-waiting-message-draws-last-and-an-answered-one-above-its-answer.md).
  A Start's line names its message with `saidWith`, as a text box tap's message names its line, since its message and not
  its line carries the send's `sendId`. A Start's line written before this has none and keeps its own time.

A send in a shut lane, task or fold keeps a box the page can measure, so the retry clock asks `checkVisibility` before it
counts one as on screen.
