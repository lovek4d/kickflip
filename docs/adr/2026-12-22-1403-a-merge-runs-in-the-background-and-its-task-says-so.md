# A merge runs in the background, and its task says so while it does

This amends [A slow tap is recorded under its sendId before its work starts](2026-12-22-1232-a-slow-tap-is-recorded-before-its-work-starts.md) and [The Merge tap and auto-merge run in code](2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md).

A PR's Merge tap was answered only once GitHub had finished. After 15 s the page asked whether the board held the tap, it did, and the tap read as sent. Nothing stored on the task said the merge was still running, so it offered Merge again, and that tap, with a sendId of its own, started a second `gh pr merge`.

- **The task stores its merge.** `merging: {at, pid}` is on the item while a process merges its PRs (`board/merge-card.mjs`). It is checked and set in one `editItem`, so of two merges started at once one is refused: "<task> is already merging. Its thread will say how that ends." The owner's tap, the hub's auto-merge and `board.mjs merge` all take it. Auto-merge counts the refusal as no fault.
- **The tap answers first.** `tapPRMerge` refuses a task that is done, blocked, merging or has no PR (409), stores `merging`, writes "Merge requested" with the sendId, and answers. The board server merges after that. GitHub's refusals, which were the tap's 409, are now only the thread's "Not merged: why", which offers Merge anyway as before.
- **Every device reads merging.** The built task's `merging` comes from the stored field, whatever its thread says. Its Merge is disabled, its Next reads Merging, and its Merge and steps actions go. The `card-merge` event, which nothing records any more, no longer counts.
- **A merge whose process died ends by GitHub's state.** The board server checks at start and each minute (`settleMerges`). A merge whose pid is gone, or belongs to a process that started after the merge, is read from GitHub. Merged PRs record the task merged. Otherwise `gh` may have outlived the board, so for 3 minutes from the merge's start, past `gh pr merge`'s own 2 minute limit, the task goes on reading merging. After that its line is "Not merged: the merge stopped before GitHub merged it". When GitHub can't be read, the next minute tries again.
- **A tapped merge that breaks with no reason of its own**, such as a failed write after GitHub merged, is settled the same way, at the next check with no wait, so it never reads as not merged when it was.
- **A tapped merge GitHub never answered waits too.** When `gh pr merge` hits its time limit or is killed (`shared/gh.mjs` `unanswered`), GitHub may still be merging, so no "Not merged" line is written. The task goes on reading merging and is settled by GitHub's state, with 3 minutes from when `gh` ended for GitHub to finish. A `gh` that exits by itself keeps its reason as the line. Auto-merge and `board.mjs merge` report a `gh` with no answer as a failure, as before.

Considered:

- **A lock in the board server's memory.** The hub's auto-merge and the command line run in other processes, and a restart would forget it.
- **A detached process for the merge**, as a held task's land has. The server already waits for its running work before it exits, and a merge is one call to GitHub.
- **Clearing the field at start, with no read of GitHub.** A merge that went through would read as not merged.
