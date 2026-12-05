# A reply to the owner's answers answers every note

Amends [every answer submission waits on the orchestrator's reply under it](2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md),
which left a note that was only acknowledgement to the reply's own words. The answer wait named `--note`, but a prose
reply still went through, and the orchestrator answered a submission's notes that way. The owner asked for the
note-by-note style to be enforced.

- **Every note, in the first reply.** `reply <eventId>` to a submission with notes is refused until it passes a `--note`
  for each, naming each unanswered note's question. A note that only acknowledges gets its quoted answer too.
- **The words may all be notes.** With every note answered, `--text` and `--file` may be left out or empty. A
  submission with no notes still needs one.
- **A follow-up owes nothing.** Once a reply sits under the submission its notes are answered, so a later reply is
  free prose rather than quoting them all again.
- **A quote draws as one.** The page's markdown boxes rule, indent and mute a blockquote, as a message's quote is
  drawn. Without that rule the reply's quoted notes read as plain paragraphs, run together with the answers under them.
