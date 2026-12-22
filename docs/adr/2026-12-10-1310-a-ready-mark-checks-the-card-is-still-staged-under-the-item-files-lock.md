# A ready mark checks the card is still staged under the item file's lock

Amended by [adding and updating a task saves once](2026-12-22-1440-adding-and-updating-a-task-saves-once.md): every update makes its checks inside its save, `writeJSON`'s `check` is gone, and the refusal names a ticket it had already made.

`item set --phase ready` checked that the card was staged when it first read the item file, then wrote the file later. Its write merges with what others wrote meanwhile, and on a field both changed its own value wins. So when the owner tapped Cancel Implement between the read and the write, the ready mark overwrote the cancel, and the hub pulled the task and built it (issue lovek4d/kickflip#1446).

## Decision

- `writeJSON` takes a `check`. It runs under the file's lock on the file as it reads then, before the merge. If it throws, nothing is written.
- A ready mark passes a check that the card still reads staging or ready. If the owner's Cancel, or any other change, moved it to another phase meanwhile, the mark refuses and says which phase the card reads now. The card stays where that change left it. Nothing goes in its thread or notes, and nothing pulls it.
- A build that already started when the Cancel lands isn't stopped. Rolling one back on a Cancel is a separate decision.
- A ticket the ready mark makes for a card with none is made before the locked write. A Cancel landing in that window still refuses the mark, and the ticket stays made and unlinked to the card.

Follows [A settle move checks its snapshot under the item file's lock](2026-11-09-2230-a-settle-move-checks-its-snapshot-under-the-item-files-lock.md), which does the same for the board's own moves, and amends [Staging, then ready](2026-11-07-0700-staging-then-ready.md).
