# A reopened task's merged PR is in no digest

## Context

The owner can reopen a Done task for a second PR. Its first PR keeps the merge mark (`prs[].merged_at`), and the hub asks GitHub about a marked PR no more, whatever lane its task is in (`hub/boards.mjs` `prsOf`). When kickflip did the merge, the saved read says open for good. The digest and the links took that read as it was, skipping only Done tasks, so the merged PR came back as waiting on its reviewer and stayed until the task was Done again (lovek4d/kickflip#2206).

## Decision

`reviewDue`'s links and `reviewDigest` read each PR through `shared/card-prs.mjs` `ghOf`, as the board and the reactions do. A merged PR never waits on a review, so a mark counts however old it is: the 7 days of [A task's merge mark owes a PR's merged reaction for a week](2026-12-29-1310-a-tasks-merge-mark-owes-a-prs-merged-reaction-for-a-week.md) are for the reactions alone.

`ghOf` also reads a PR the owner tapped Ready as out of draft before the hub's next check, so its link can go out from the tap on, as the board already shows it.

## Rejected

- **Leave it to the hub's next check.** No check reads a marked PR again.
- **Ask GitHub about a reopened task's merged PRs again.** The mark already says what it would answer.
