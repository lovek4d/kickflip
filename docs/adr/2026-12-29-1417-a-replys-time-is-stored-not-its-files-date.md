# A reply's time is stored, not its file's date

The orchestrator's reply to an event is a file in `data/replies`, and its time was the file's modified date. `kickflip import` writes every file anew, so after a move each old reply read the minute of the import and sat below newer lines in its thread. A copy or a restore did the same.

- **The time is stored where the reply is written.** `data/reply-times.json` holds each reply's by its file's name, saved before the reply itself, and every reader goes through `board/reply-files.mjs`. A file with no stored time, such as one written by hand, reads its date.
- **An export carries every reply's time,** the file's date where none is stored. A zip's own dates are local and in 2 second steps, so they aren't used.
- **The migration `reply-times` stores the time of each reply already there.** Those an import wrote again go back to the first of these the board's records hold:
  1. when their message was answered (`data/messages.json`);
  2. when their message's wait was cleared (`data/waits-history-*.jsonl`), the message's own or one on its task that was open as it came;
  3. just after their message was handed to the orchestrator (`data/delivered.json`);
  4. just after the message, whose id starts with its time where its event is no longer kept. Nothing else reads a time out of an id.
- **An import is known by its burst:** at least 5 reply files each written within 2 seconds of the one before, most of them an hour or more after their message. No fixed date is used, so any moved hub is mended. A board with fewer replies than that keeps the import's time.
- **A put-back time opens no wait.** A reply dated by the import had ended every wait before it. Where an earlier time would open one again, such as a finished run's, the task's newest put-back reply goes just after what it ended.
- **It can be undone:** `data/reply-times-replaced.json` keeps each replaced date and which record gave the new time.

Measured on this hub's three boards, 945 replies: 269 by their answer, 248 by a wait, 374 by the handover and 54 by the message. Where the exact time is known too, a wait on an owner's message or answers is about 1 second off at the median, an ask's 25 seconds and a handover 28 seconds.

No entry in `board/shapes/` is due: a reply's time changes value, not shape, and a device gets the new value by the board's sync.

Considered: a file beside each reply, as its images have. Every build would read one more file for each reply.
