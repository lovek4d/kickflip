# A task's merge mark owes a PR's merged reaction for a week

## Context

A PR's Slack reactions follow the state the hub last read from GitHub ([A PR's state is reactions again](2026-11-18-0434-a-prs-state-is-reactions-again-and-the-signature-is-picked.md)). When kickflip merges a PR itself, the task is marked with the merge (`prs[].merged_at`) and goes to Done at once, and the hub asks GitHub about neither again (lovek4d/kickflip#2194). Its saved read says open for good, so the merged reaction was never owed.

## Decision

`reviewDue` reads each PR through `shared/card-prs.mjs` `ghOf`, as the board does: a PR a task marked merged reads merged while the hub's read says otherwise. Links and digests read it the same way, however old the mark ([A reopened task's merged PR is in no digest](2026-12-30-2150-a-reopened-tasks-merged-pr-is-in-no-digest.md)).

A merge mark does this for 7 days from its time. Reactions missed before this decision then go out only for the last week's merges, so an update adds no marks to weeks of old messages. A mark with no time counts as older. A merge the hub read from GitHub itself owes its reaction whenever it was.

An archived task with a mark that fresh is read too, since a busy board archives a week's Done tasks. An archived task without one is left unread, as before.

## Rejected

- **A one-off backfill with a stored cut-off time.** It needs a record of when each hub updated. The week holds for every later miss too, such as Slack being off, and a miss older than that is better left alone.
- **Asking GitHub about merged PRs again.** The mark already says what it would answer.
