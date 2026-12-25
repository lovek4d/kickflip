# The owner's build words stage a task

Superseded by [with Auto start off, only the owner's tap starts a task](2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md): their words no longer stage one.

Status: accepted. Amends [Implement is only the card's tap](2026-11-18-0100-implement-is-only-the-cards-tap.md).
Amended by [An agent names the owner's message by its event id](2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md):
`--quote <event id>` takes the place of `--note "<words>"`.

The owner, closing the auto-implement task: implement without the tap only for split tasks and when their message
clearly states to start the build, with an override whose note can be audited.

## Decision

- **`item implement <key> --note "<the owner's words>"`** (board/implement-words.mjs) stages a Todo task as the owner's
  Implement tap does, through the same `stageImplement`, for a message of theirs on the task that plainly asks for a
  build, a conditional one too. The orchestrator then judges and readies it as any staged task. For a conditional ask it
  sets the block first (`item set --blocked-by` or `--blocked-until`), which staging keeps.
- **The note quotes the owner.** It is refused unless it quotes, between words, a message the owner wrote on that task:
  a thread message, the ask the task came from or folded in, or their note on one of its questions' answers. An agent's
  words, another task's, another person's outside comment and an option's label don't count, nor does anything written
  before the owner's newest Cancel. Whether the words ask for a build is the orchestrator's judgment; the check only
  keeps it to words the owner wrote.
- **It is audited.** The thread reads "Implement on your words: “…”" above "Marked as staged", and an
  `implement-override` record on the task keeps the whole note and the message it quoted
  ([A call that names a task is a record on its thread](2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md)),
  which `audit <key>` prints.
- **Refusals are the tap's.** A blocked task stages and keeps its block, and open questions don't refuse it (they are
  skipped, as on a tap). A task already staged, ready or past Todo is refused, as is one still in New.
- **Splits are unchanged.** "Automatically stage split tickets" stays their switch.

No setting gates it: the owner's own words act as the tap.
