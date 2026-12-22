# Adding and updating a task saves once

Status: accepted, 2026-12-22 (lovek4d/kickflip#1880). Amends [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md), [a ready mark checks the card is still staged under the item file's lock](2026-12-10-1310-a-ready-mark-checks-the-card-is-still-staged-under-the-item-files-lock.md) and [an approved task's splits land in Todo as staging](2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md).

## Context

`changeItem`, behind every update of a task, read the task, checked it, asked GitHub or Linear, and then merged its copy over the file. Only the ready mark checked anything as it saved. So a build's start could reopen a task the owner had closed or cancelled a moment earlier, a phase set could undo the owner's Start, and a task could go ready over a question asked while its ticket was being made. `createItem` merged a whole file read before the ticket and the notes were made, and a staged split was saved a second time once its lines were written.

## Decision

- **An update has three steps.** First what takes a wait or reads other tasks: blockers, the Parent, links, the ticket. Then one edit of the item file. Then the thread lines, the notes section and the ticket's move.
- **One function checks and makes the change** (`applyChange`, `board/apply-change.mjs`). It runs on a copy first, so whatever it refuses is refused before a ticket is made, and then inside the edit on the task as the file holds it. The two runs can't drift apart, being one function.
- **Inside the edit it reads the board's own files, and takes no lock.** Open questions, a prototype's pick and the run records are read there again. A question is saved before it moves its task, so a ready mark either sees the question or is moved back by it.
- **A task that moved on is left as it is.** A build's start, a build handed over with nothing to land or for the owner's Merge, and a Next are refused on a task closed meanwhile. A phase, or a build's start, is refused on a task whose phase another change moved. A PR opened meanwhile is still recorded on a closed task, which stays Done.
- **Blockers are saved as what the command adds and takes off,** so one gained or lost meanwhile stays so. The callers that add or drop one say just that (`gainDeps`, `loseDeps`) instead of passing the list they read.
- **A ticket made for a save that is then refused stays made,** and the refusal names it with the command that links it. Every other refusal keeps its words.
- **A new task is added inside an edit,** after its ticket and its notes. If that is refused, its notes file goes again.
- **A staged split is saved once.** Its lines carry the moment it was staged, so Marked as staged, written last, is still its newest line and shares its wait's moment. With `--blocks`, the split's Unblocks line comes a moment later.

`writeJSON` loses its `check`, whose one caller this was.

## Considered

- **Starting the command again when the task changed.** Run on a closed task, a build with nothing to land would move it back to In Review, which is the bug.
- **Reading the drawn board inside the edit.** It reads every task's thread and GitHub's state, too long to hold the item file's lock. The drawn lane stands while the stored lane is the one it was drawn from; otherwise the stored lane decides.
