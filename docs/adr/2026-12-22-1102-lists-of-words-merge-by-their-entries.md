# Lists of words merge by their entries

Status: superseded by [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md), accepted 2026-12-22 (lovek4d/kickflip#1856). No two versions of a file are merged any more ([the old way of saving is gone](2026-12-22-1502-the-old-way-of-saving-is-gone.md) says what keeps each case safe). A task's `briefs` still change only under the item file's lock.

Extends [Store merges match records by key when they have no id](2026-11-15-1500-store-merges-match-records-by-key-when-they-have-no-id.md).

## Context

`writeJSON` merges a value made from an earlier read with what was written since (`board/merge3.mjs`). A list of words, such as a task's `deps`, `tags` or `related`, was one value to that merge, so when two commands each added an entry at once, one was lost with no word of it. A lost blocker can start a build too soon. A list's first entry was lost the same way, and so was a change beside the removal of the last one, since a task drops a list as it empties.

## Decision

- **A list of words merges by its entries**: the file's order, less what this writer removed, with what it added last. When this writer reordered the entries, its order stands, with the other's additions last.
- **A list that one side lacks reads as empty**, for words and for records. When the merge leaves such a list with no entry, the record goes without it.
- **A record is also named by its `number`, and an `id` or `key` can be a number.** This covers a task's `prs` and its `pr_comments`. Two entries of one PR are one, whether or not either names its repo.
- **A list whose entries repeat, or have no such name, stays one value.** Lists of records keep the order they had.
- **A task's `briefs` change only under the item file's lock** (`board/edit-item.mjs`): two requests of one kind become one owed entry, which a merge by entry would make two, and so two agents. `item set --phase` changes them in an edit of its own ahead of its write.

## Considered

- `prs` through a locked edit: `item set` checks and writes a whole task, and the lock can't be held across that.
- A name for each brief, its kind and time, so they merge: two requests at once would launch two agents.

## Consequences

- Two PRs of one number in two repos, added to a task at the same moment, still leave one.
- Tags that differ only in case, added at the same moment, both stay.
