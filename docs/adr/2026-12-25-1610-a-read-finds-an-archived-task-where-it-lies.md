# A read finds an archived task where it lies

Amends [The board keeps the newest 100 Done cards, and older ones page in from an archive](2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md)
and [A Next set on a landed task holds it In Review](2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md).

## Context

Any code that named an archived task moved it back onto the board, reads included, and the server's next check moved it
out again. An agent that read the threads of up to 130 old tasks took the board's server to 53.5% of a core, against
16.8% before.

Opening an archived task on a wide screen opens its notes beside it, and loading them moved the task too. Three tasks
finished in November came back that way and read In Review. Each still held a Next, "Verify the builder's judgment
calls": its last builder had checked in just after the task closed, and its hand-back set that Next, which holds a
finished task open. Nothing recorded what had brought them back.

## Decision

- **A read moves nothing.** `readItem` (`board/done-archive.mjs`) finds a task in its item file, else in the archive.
  Everything that only reads one takes it: the page's notes, the commands marked `read`, the `kickflip://` resources, the
  task `item notes --from` copies from, and the tasks above a new Parent. An external session, which was told an archived
  task didn't exist, now reads it.
- **What changes a task brings it back**, through `loadItem` as before: a message, a reopen, a build, added notes, and a
  link from an open task, whose row draws nothing for an archived one. It comes back Done.
- **A hand-back on a task already in Done sets no Next**, and starts no check of its build. Its records close, its calls
  stay on the run's record, and a grey thread line says it came after the close and that nobody is asked to check it.
  This holds whoever closed the task. One the owner closed used to refuse the hand-back, leaving the builder nothing to do.
- **The Nexts such hand-backs left in the archive go**, by the migration `drop-late-nexts`. An archived task never has a
  live one, since a Next set after the close keeps a task out of the archive.
- **Each return is recorded** on the task's thread as an `archive-restore` call, which `audit <task>` prints: who acted,
  and what ran, by name (`board/cause.mjs`): the command, the page's request, or the server's own check.

## Considered

- Moving a task back without its Next: the Done list would still draw it as waiting on the owner while archived.
- Leaving a linked task in the archive: an open task's Related to row would need the archive on every board build.
