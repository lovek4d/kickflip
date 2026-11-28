# Every thread message and New strip row draws as markdown

Issue #1212: a handed-off ask, written by an agent in markdown, drew as the owner's typed text, so the thread's first
message and the New strip showed literal `**Goal:**`, `- ` bullets and backticks. The owner's direction on the issue
went wider than handed asks: one rendering for every message in the thread and the New strip, the owner's own typed
messages included.

## Decision

- **Every thread message's text draws as compact markdown**, whoever wrote it: the orchestrator, the owner, a handed or
  routed ask, a reply copied from Slack, a GitHub line, a builder's ask. Only a message that carries its own HTML
  (`m.html`) still draws as written. This supersedes the part of
  [the orchestrator's messages, replies and transcript text are markdown](2026-11-09-1453-orchestrator-messages-replies-and-transcript-text-are-markdown.md)
  that kept the owner's, Slack's and GitHub's lines as typed.
- **A single newline stays a line break.** `BoardUI.markdown(src, links, { breaks: true })` draws a paragraph's single
  newline as `<br>`, so a phone-typed two-line message and an answers line ("Question 2 · Which colour?" then "→ Red")
  keep their lines. Thread messages, markdown replies and New strip rows ask for breaks; notes, plans, PR review text,
  question descriptions and transcript rows don't, since those are documents whose wrapped lines make one paragraph.
- **Every New strip row draws the same way**: a board's sent and unsent asks, another board's question, and the hub's
  routed, asked and unplaced rows. An unsent row uses the same renderer as a sent one, so its text doesn't change look
  when the send lands. `.new-msg.md` takes the compact reset (`white-space: normal`) the thread's `.md` bodies have.
- **The board search marks the rendered text.** `markHtml` (ui-cards.js) walks the rendered HTML's text runs
  (`mapText`, ui-links.js, the walk `linkHtml` uses) and marks each word there, so a match inside bold or code keeps
  both. A match across a tag, such as one word in bold and the next outside it, goes unmarked; which rows the search
  keeps is still decided on the raw text.

## Consequences

- A `*` or `-` the owner types now means markdown: "- one" at a line's start is a list item, and `*word*` is italic.
- A push still carries a message's first line as written, markdown marks included.
