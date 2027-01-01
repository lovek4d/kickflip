# Only a repo's owner, members and collaborators wake an agent from GitHub

## Context

A comment on an open task's GitHub issue reached the board as an item-message, which wakes the orchestrator, whoever wrote it. A comment or review on a task's pull request queued a wait that wakes it too, and a session following a repo was woken by anything new in it. On a public repo anyone can write all of these, so a stranger could spend the owner's plan and put words in front of an agent.

## Decision

- Every read of a comment, a review or an issue brings GitHub's `authorAssociation`. One function, `fromOutside` in `hub/pr-report.mjs`, decides: `OWNER`, `MEMBER` and `COLLABORATOR` are inside, and every other value, or none, is outside.
- The account the board reads GitHub with is the owner's, whatever GitHub calls it, so a repo the owner only contributes to still hears them. Codex's bot is the one bot whose comments reach a task's pull request, and it is inside there. A login is Codex's only when it is a bot's.
- An outsider's comment on a task's issue, and their comment or review on its pull request, is a thread line marked `outsider`. It makes no event and no wait, ends no ask for the owner's Start or Done, and is never copied as the owner's words. It is printed under "from outside the repo", its later lines indented, and a login that spells the owner's or an agent's name takes an `@`.
- A session following a repo or an issue gets an outsider's news in its feed, marked. It ends no `tickets wait` and signals no hook on its own.
- An issue's title and state changes carry no association. GitHub lets only the issue's author or someone with access to the repo make one, so a change is an outsider's only when the issue's outside author made it.

## Private organization members

GitHub's documentation doesn't say what an organization member whose membership is private reads as. Reports on GitHub's community forum and on `actions/github-script` show such a member's `author_association` as `CONTRIBUTOR` or `NONE`, and `MEMBER` once they make the membership public. Whether it also depends on who is asking is not documented, and none of this was checked against a live organization here. So such a member may count as outside. Their comment still shows on the task. Making the membership public, or adding them as a collaborator on the repo, lets it wake.

## Not covered

A new issue from an outsider is covered by [A stranger's new issue waits for your tap](2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md). An outsider's approval still counts toward the "approved" reaction on a pull request's Slack link where GitHub asks for no review.
