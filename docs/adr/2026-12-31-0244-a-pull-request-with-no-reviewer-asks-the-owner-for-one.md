# A pull request with no reviewer asks the owner for one

GitHub can require a review on a PR nobody was asked to review. The task read "Waiting for PR reviewers", which nothing ends, since no wait opens for it.

Such a task now owes the owner an action, **Add reviewer**: it counts as Action needed, its Next reads "Add reviewer", and its closed and open card offer the button, which opens the task's Reviewers search as the "…" menu's item does. Who reviews is the owner's to choose, so nothing picks or suggests one.

It applies while all of these hold:

- GitHub reads `REVIEW_REQUIRED` on a PR of the task that is open and not a draft. One such PR is enough beside others that need none, since a task's reviewers cover all of its PRs.
- No reviewer is on the task: none the board picks and none the task adds. Someone asked on GitHub alone doesn't count.
- The board takes reviewers, so there is something to add.
- The task is not blocked, and not Done. A draft's action is Ready.

Adding a reviewer ends it, with or without a GitHub login: without one they get the Slack link and GitHub is asked nothing. So does an approval, and taking the last reviewer off brings it back. Where GitHub wants a code owner too, the board can't tell that code owners were asked, so after the added reviewer approves the task waits for reviewers again.

It is an action rather than a kind of wait, since a ready PR with red checks sits In Progress, where a wait on the review isn't read, and the choice is the owner's there too: the ask stays beside the fix or rebase run.
