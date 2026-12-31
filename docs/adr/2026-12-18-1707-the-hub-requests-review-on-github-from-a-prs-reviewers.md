# The hub requests review on GitHub from a PR's reviewers

Amended by [a board's default reviewers join a task once, and can come off](2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md): a request is withdrawn as its reviewer is taken off the task.

A PR's reviewers, the board's picks and the card's extras ([A card adds extra reviewers from the hub's list](2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)), got its link in Slack, but nobody was asked on GitHub unless the owner did it by hand. The hub's GitHub check now requests their reviews, through the GitHub logins on the hub's reviewer list (`hub/review-requests.mjs`).

- **When.** As a PR on a board's open card leaves draft, or is first seen out of draft, every reviewer is asked. An extra added to a card whose PR is already out of draft is asked at the next check. A pick added to the board later is asked only on PRs that leave draft after it, so ticking a name in Board settings asks nobody about everything open.
- **Who is skipped.** The PR's author, whom GitHub refuses, and a reviewer with no GitHub login. The PR query reads the author for this.
- **The first check asks nobody.** With no record yet, the check notes each PR as it stands, and the PRs already out of draft get no requests.
- **No repeats, from our own record.** GitHub drops a reviewer from a PR's requested list once they review, so that list can't say who was asked. `~/.claude/kickflip/review-requests.json` keeps, by PR and login, each request owed, asked or refused, beside whether the PR was a draft and which extras its cards had. It is one file for the hub, so a PR on two boards asks each person once, and it is kept after the PR ends.
- **A blocked card asks nobody** until its block ends, as its Slack links wait ([A block holds every transition](2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md)).
- **A refusal shows once.** Each login is its own request, because GitHub refuses a whole list for one login on it. An answer of 403, 404 or 422 is a refusal: a red line on the task with GitHub's reason, and no retry until the PR leaves draft again or the extra is added again. Any other failure, such as a timeout or the hourly limit, stays owed and goes again at the next check, reported as the check's other failures are. The status is read from the error body GitHub answers with, never from gh's printed words.
- **A request that went writes no line.** It is kept in the task's records, as the hub's other calls are.

Requests go out as gh's active account, the one that opens the PR and marks it ready.

Considered:
- keeping the requests in `pr-slack.json`: it is a board's own file of Slack messages, so a PR on two boards would ask twice, and a reviewer may have no Slack person;
- keeping them in `github-state.json`, which is written once at the end of a check, so a check that dies after a request would make it again.
