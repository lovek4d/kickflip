# A closing task stops its tests, and a leftover folder never blocks a resume

Status: accepted, 2026-12-31 (lovek4d/kickflip#2231)

Amends:

- [a closed task's worktree goes, and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md),
  whose sweep deleted the branch after 14 days, and any folder git didn't list after one;
- [landed work is what the base or a merged PR's head holds](2026-12-31-1006-landed-work-is-what-the-base-or-a-merged-prs-head-holds.md),
  which left the 14 days as they were;
- [builders commit first, and new words stop their tests](2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md),
  whose watch heard only words.

## Context

A PR merged on GitHub while its builder's `board test` ran. The close removed the worktree under the run, which then
failed 127 test files on the task's thread and wrote its results into the empty path. `builder resume` found that folder,
which git couldn't remove, and refused until the hub's sweep took it a day later. The same sweep deleted any folder git
didn't list, so an open task's worktree went, uncommitted work included, once its repo had moved.

## Decision

- **A task's close stops its `board test` and `turn` commands**, in line or running, a helper's too (`task-watch.mjs`). The
  run has no result: no line on the thread, no saved log. Its start stays there with no end, which reads as stopped. A
  command begun on a task that was closed already runs on.
- **A close waits up to 8 seconds for the task's entries in the host's line to go** (`turn-line.mjs` `lineCleared`), then
  removes the worktrees. If any stays, so do they, and the thread's line says "its tests were still running". The owner's
  Build isn't waited for, since a close doesn't stop it.
- **A folder with no `.git` in a worktree's place is moved beside it**, `<id>.leftover-<ms>`, by a start, a resume and a
  PR's run alike, with a line on the thread. The sweep deletes it a day later.
- **A folder with a `.git` that isn't the task's worktree is left alone and named.** It may be the owner's clone, or a
  worktree whose repo moved. A resume refuses it, as a start does.
- **The sweep deletes a folder git doesn't list only when it has no `.git`.** It names the others in `hub.log`.
- **After 14 days the folder goes and its branch stays**, when the branch holds commits that never landed. The owner,
  2026-12-31: "The folder goes, its branch stays". Uncommitted files go with the folder. The line the close wrote names
  the branch. Commits only a detached HEAD had get a branch of their own, `<branch>-detached`.

## Considered

- **Deleting the folder with no `.git`.** Nothing can say whether what is in it matters, and a move costs no more.
- **Killing the task's runs from the close.** The run may be in another process tree that has its own files to put back.
  It already ends itself for words, by the same watch.
- **Waiting as long as the tests take to stop.** The owner's Done tap waits on the close.
