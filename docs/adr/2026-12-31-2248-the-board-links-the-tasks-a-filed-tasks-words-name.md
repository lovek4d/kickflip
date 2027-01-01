# The board links the tasks a filed task's words name

An agent filing a task that named another was refused until it passed the link by hand, while the same words written with
`item notes` added the link. An audit on 12/21 found 55 such refusals. The owner chose to have the board link the two.

- **Filing relates what it names.** A task the title or notes of `item add` name, or the request of `item add --ask`, that
  no flag links becomes Related to, and the command prints `related: <key>`. Nothing is refused for a missing link. A task
  given as Parent, Blocked by or Blocks is linked already and is not listed again.
- **One reading of names.** `item add`, `item add --ask` and `item notes` all read them with `unlinkedNames`
  (`board/cards.mjs`). A name inside double quotes or code is quoted or an example, and names nothing.
- **Reply before link still holds.** A link added this way is a link like any other, so
  [a link onto a card awaiting a reply needs that reply first](2026-11-16-0946-a-link-onto-a-card-awaiting-a-reply-needs-that-reply-first.md)
  applies to it.

This replaces the refusal in
[A filed task links where it came from and the tasks it names](2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md).
