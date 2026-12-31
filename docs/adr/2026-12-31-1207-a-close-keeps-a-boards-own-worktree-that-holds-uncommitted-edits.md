# A close keeps a board's own worktree that holds uncommitted edits

A close removed the board's own worktree once no commit on it was unpushed, with `git worktree remove --force`, so an edit not yet committed there was lost. A task's worktree holding one stayed. An export's steps tell the owner to close every board they move ([an export closes the old boards first and names what stays behind](2026-12-31-1203-an-export-closes-the-old-boards-first-and-names-what-stays-behind.md)).

A close keeps the board's own worktree while it holds a changed or new file, and names it among what stayed, with how many. A delete refuses while it does, as it does for a task's worktree. Files git ignores don't count, nor does the worktree's `.claude/settings.local.json`, ignored or not: it holds the board's permissions, which the closed entry records and a remake writes back.

A reopen uses the worktree where it is. On a board that isn't local, the next pull resets it to origin's branch, as every pull does, so the reopen first saves what the close kept ([a reopen saves what a close kept on a branch of its own](2026-12-31-1603-a-reopen-saves-what-a-close-kept-on-a-branch-of-its-own.md)).

Amends [each board on a hub repo copy works in its own base worktree](2026-12-18-1500-each-board-on-a-hub-repo-copy-works-in-its-own-base-worktree.md).
