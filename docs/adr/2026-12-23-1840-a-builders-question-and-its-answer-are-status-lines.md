# A builder's question and its answer are status lines

Amended by [a message between agents shows its summary, and a status line's length is asked for, not enforced](2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md): each line says its writer's summary, over the whole message. Amended by [Linear shows a task's messages, questions and prototypes, each as a comment of its own](2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md): the Linear mirror posts neither line.

A builder's ask of the orchestrator, and the orchestrator's answer or deferral of it, draw in the task's thread as status lines with their words whole: "Builder asked: …", "Answered the builder: …" and, for a deferred one, "Left for you: …". They take the mark and the orange of "Passed to the builder: …", a builder's line. This replaces the normal messages of [a builder asks the orchestrator mid-build](2026-11-04-0247-a-builder-asks-the-orchestrator-mid-build.md), whose other rules stay.

The owner, on the repo's issue 1944: "i see these as status lines sometimes, those are fine. but this time i saw it as a regular message". The answer was headed Orchestrator, exactly like a message to the owner, so it read as one written to them.

**They are not messages.** `builder-ask` and `builder-answer` are system line kinds (`board/public/ui-enums.js` `isMessage`), so neither is unread, counted in a thread's "N previous messages", or headed with a speaker. A builder's summary is written for the owner and stays a message.

**The Linear mirror says the same words,** as status lines under claude (`tickets/linear-comments.mjs`). No thread is mirrored to Slack.

**Only what is drawn changes.** The lines keep their stored kind, `who`, `ask` and text, so `builder asks`, `item thread` and the orchestrator's wait on a question read them as before, and lines already in threads draw the new way. The page reads each line's stored `kind` and `deferred`, never its words.

Considered:
- short lines that leave the words out and open the agent's notes at them: the owner is fine with status lines that carry their words, so nothing needed hiding.
