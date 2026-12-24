# Every answer submission waits on the orchestrator's reply under it

The owner answered a grill's questions with notes that asked things back. The `answer` wait ended at the orchestrator's
next write on the task, and its next writes were the notes it folded and the split it made, so the notes were never
answered where they were asked. The owner (#1391): every submission of answers waits for the orchestrator to read it
and reply, notes or none, and a note that asks something is answered in that reply.

- **One wait per submission.** Answers sent together share a ts and fold into one thread message (`domain.mjs`
  `foldSubmits`). Each submission from `ANSWERS_WAIT_FOR_REPLY_FROM` on opens one `answer` wait on its question's task,
  from its time, its Next naming `reply <eventId>` (its first answer's event) and quoting each note with its question
  and question id. It lists with the owner's words (`waitGroup`), as the old `answer` wait did.
- **Only the reply under it ends it.** A reply to any of its answers ends it, and `reply` writes it under the first.
  A thread line, a command (notes, phase, split, done), an agent start, a build or the task's close don't: the reply is
  owed on the task where the owner answered, in any lane, Done and a split parent included. There is no `--no-reply`:
  every submission gets words.
- **One message, notes quoted inside it.** `reply <eventId> --text "<reply>" [--note "<question id>: <answer>"]…`
  writes one reply: the orchestrator's natural reply to the answers, then for each `--note` that question's note quoted
  with the answer under it. The board draws the quote from the submission, and refuses a question with no note in it.
  Which notes need one is in [a reply to the owner's answers answers every
  note](2026-12-05-0723-a-reply-to-the-owners-answers-answers-every-note.md). The board draws no head line counting
  answers or notes.
- **The thread shows it.** The submission's footer reads sending…, then waiting… or thinking…, until its reply lands,
  whatever the orchestrator writes after it, as a Slack message's does (ADR 2026-11-24-2300). The page draws a reply to
  the first answer as the whole submission's: no quote directly under it, the whole submission quoted once other lines
  came between. A reply to another answer still quotes that answer's block.
- **Older answers keep the old rule.** A submission from before the cutoff still ends at the orchestrator's next write
  on its task, so landing this opens no wait on answers already acted on.

- **The reply is the only way to answer, so it takes the marks.** `reply <eventId>` takes `--implement` and `--close`
  when the event is on a task, marking it waiting on the owner's Start or Done with `thread`'s refusals; the wait's
  Next names them, and an event on no task still refuses them. The orchestrator's `thread` line on a task where a
  submission has no reply is refused before anything is written, naming `reply <eventId>` with the flags the line had
  (a line with `--keep`, a script offer, and any other author's pass). The answer's wait is never ended by the task
  moving on: the reply is still owed.

Amends [a card owing nobody, or with the owner's word last, waits on the orchestrator](2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md):
the owner's answers no longer end at any line of the orchestrator's.
