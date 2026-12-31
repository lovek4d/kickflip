# A board's default reviewers join a task once, and can come off

A board's picked reviewers were read live onto every task, so none could be taken off one task, and a changed pick changed every open task at once. The owner asked for defaults that fill in once, as a task first goes In Review, and can be removed.

This replaces three rules: that the picks show with no × and can't be added to a task by hand ([A card adds extra reviewers from the hub's list](2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)), that a board's picks reach its tasks as they are read ([Each hub keeps one reviewer list that boards pick from](2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)), and that a request made on GitHub is never taken back ([The hub requests review on GitHub from a PR's reviewers](2026-12-18-1707-the-hub-requests-review-on-github-from-a-prs-reviewers.md)).

- **A task has its own reviewers**, stored on it as `extra_reviewers`. The board's picks are defaults, joined to them at the task's first handover, beside anyone added by hand. `reviewers_filled_at` marks it done, so a task that goes back and returns to In Review isn't filled again.
- **The fill is part of the edit that stores the PR**, so no merge or review request can read a task's PR before its reviewers.
- **Every reviewer has a ×**, and one taken off stays off. Add reviewer offers anyone on the hub's list who isn't on the task, a removed default included.
- **A change to a board's picks** reaches only tasks not filled yet. A board that opens no PRs fills nothing.
- **A task with no reviewer left** needs no approval from kickflip. Where GitHub requires one, the task asks for a reviewer ([A pull request with no reviewer asks the owner for one](2026-12-31-0244-a-pull-request-with-no-reviewer-asks-the-owner-for-one.md)).
- **A task handed over before tasks kept their own list** counts the board's picks until it is filled. The hub and the board servers restart at different times after an update, so a migration alone would leave a moment in which such a PR reads as one nobody reviews. The migration `task-reviewers` fills the open ones.

## Once the last reviewer is removed, the merge is the owner's

Taking off a task's last reviewer would let Auto merge merge its PR at once, unreviewed. The owner chose that it never does: the task waits for their Merge, with Auto merge on too.

- `reviewers_removed_at` on the task holds it, set by the edit that takes the last one off, whichever way: the owner's ×, `item set --unreviewer`, or the person deleted from the hub's list. It is stored, not read from an empty list, as a task that never had a reviewer merges as before.
- Adding a reviewer ends it, and the merge then waits for their approval. Nothing else does but the owner's Merge. An approval the removed reviewer gave doesn't.
- Everything that merges without the owner's tap reads it: the hub's Auto merge, `board.mjs merge` and the land of a branch with no PR. `mergeCard` checks it on the same read of the task as whether an approval is needed, so a removal as a merge starts can't slip between them.
- A task whose stored reviewers name nobody on the hub's list is held the same way.
- The task's Next reads "Merge · last reviewer removed" where Auto merge would otherwise have merged it.

Deleting a person from the hub's list takes them off the tasks first, then the boards' picks, then the list. Hub settings names the unfinished tasks they are on, as most tasks now carry their board's defaults.

## Taking a reviewer off withdraws the request on GitHub

- Only a request kickflip made, by its own record, is withdrawn. One made on GitHub by a person or the repo's rules stays.
- It stays too while another task holding the PR, on any board, has that reviewer, and where a task leaves the PR rather than the reviewer leaving the task.
- A blocked task's is withdrawn too: a block holds what goes ahead, and this takes something back.
- The PR's requested list is read first. GitHub takes a reviewer off it as they review, so a review already given stands and there is nothing to withdraw. One on the list again after reviewing was asked by someone else since, and stays.
- A request still owed is dropped, and nothing goes to GitHub.
- The record goes once GitHub has answered, so someone added back is asked again. A call that fails is tried at the next check, and a refusal is a line on the task.
- The first check that keeps a PR's reviewers only notes them, so filling the open tasks asks and withdraws nothing.
- A Slack message already sent stays.
