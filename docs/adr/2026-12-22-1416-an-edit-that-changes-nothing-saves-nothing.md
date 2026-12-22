# An edit that changes nothing saves nothing

Status: accepted, 2026-12-22 (lovek4d/kickflip#1877). Amends [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md).

## Context

The simple saves of tasks moved from `writeJSON` to `editItem`. Many of them often have nothing to do: a settle move whose task a tap already moved, a stall cleared on a task that has none. Each used to check that on its own read and return before saving. The check now sits inside the edit, on the file as it is, and an edit always saved. So every such call would have rewritten the file and told the boards, each of which builds itself again on hearing of a save, and a board's own passes would have set themselves off again.

## Decision

- **`editJSON` saves only when the edit changed the value.** Otherwise the file stays as it was, or absent, and no board is told. A caller returns early from its edit and needs no check of its own before it.
- **What a save was decided on is checked inside its edit**: the lane, the phase, the release's version, the comment still waiting. A fact from another file or from the drawn board, such as an open question or a blocker, is still read before the edit, since no one lock covers both.
- **`editItem` refuses a task that has left its item file** since it was looked up, with the words a missing task always had.
- **Done tasks are archived inside the edit that takes them out of their item file**, so the archive holds each as it last stood, and one reopened a moment earlier stays out of it.
- **No edit of an item file edits the questions file inside it.** An edit of the questions can mark a task (`question resolve --implement`), so the other order would leave the two waiting on each other. The questions of archived tasks leave their file after the item file's edit has ended, only those the archive holds.
- **A planner's move back to discussing names the phase it was decided from.** A task the owner's Start staged meanwhile stays staged.

The hidden asks, archived tags and read marks are edits too, which closes what [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md) left open for them. Their queues inside one process are gone, since the file's lock does that.

## Left on the old way

Saves of launches and lands, and the two large task saves, `changeItem` and `newItem`, which wait on other work between the read and the save.
