# A list on a build record changes only under its file's lock

Status: accepted, 2026-12-22 (lovek4d/kickflip#1843). Widened by [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md) to every write of a record: `writeJSON` and `merge3` are gone ([the old way of saving is gone](2026-12-22-1502-the-old-way-of-saving-is-gone.md)).

## Context

`writeJSON` merges a value made from an earlier read with what was written since (`merge3`), field by field. A list with no id per entry, such as a build record's `news` or `calls`, is one value to that merge: of two additions made from one read the first is lost, and a take beside an addition leaves the taken entries to be read again.

## Decision

- Every write that adds to or takes from `news` or `calls` is an `editJSON` of the record, which reads it under the lock.
- A step that decides from the record as it changes such a list, such as whether a run is live before marking it, decides inside the edit.
- A builder start reads what it carries over from the record it replaces, its news and a resumed build's calls, in the edit that writes the new record, not before it makes the worktree.
- Other record writes stay `writeJSON`: their fields merge.

## Considered

Giving each entry an id, so `merge3` merges the lists. It keeps both additions, but a decision made from the earlier read, such as whether to mark a rerun, would still be stale.
