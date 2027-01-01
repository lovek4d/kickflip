# A message folds its detail in sections, and the rest has a cap

## Context

An agent's message mixed its answer with its evidence, and Show more cut it at a line count wherever that fell. Of 2,360 messages written from 2026-12-11 to 2026-12-25, half were under 283 characters and 392 (17%) over 600, which is about 15 lines on a phone.

## Decision

An agent's message may hold sections: a line `+++ <title>`, the detail as markdown, then a line of `+++` alone. It is the form Linear reads as a collapsible section. A line inside a code block is code. The thread draws each as a fold, closed until it is tapped, with the look of a fold in a task's notes. What is open is kept by the message's time and the section's place in it, so a redraw leaves it open.

Outside its sections a message has at most 600 characters. Titles and what is under them count nothing, a link counts as its words and a `{refN}` as the ref it is drawn as. A longer message is refused with its count, the cap and what to do: fold the detail, or draw a page. So is one with a section left open or untitled. The whole message keeps its 2,000 characters, and a reply to an event now has that limit too. The owner chose the 600 and that it refuses.

`agentMessage` (`board/message-words.mjs`) is the one check, made where a command takes an agent's words. It covers messages and replies, the line that closes, files, folds or replaces a task, a build's closing line, and an answer to another board. In a reply to the owner's answers, the notes the board quotes count nothing. What the board writes or stored earlier is held to 2,000 alone, so a build finished before the cap still lands. The cap never covers the owner's words, status lines, reports, a builder's summary, a question's fields, or a reply recommended for the owner to send.

Show more goes by what is outside the sections, so neither a title nor an open body brings it in. A message with sections is cut by height, under the 16th line drawn outside them, since Chrome's `-webkit-line-clamp` can leave a section's lines out of its count and Safari's can't. Every other message keeps the line clamp.

Linear gets a message as written. Slack and GitHub get each section's title as a bold line over its body, and a push only what is outside the sections.

Run notes and reports don't fold. Thread messages now do, which [a task's notes fold by section and date each heading](2027-01-01-0700-a-tasks-notes-fold-by-section-and-date-each-heading.md) left out.
