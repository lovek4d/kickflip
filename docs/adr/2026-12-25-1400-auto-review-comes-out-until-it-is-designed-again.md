# Auto Review comes out until it is designed again

The owner had not tried Auto Review and wants to design it again from scratch. Everything it was made of is gone, with nothing kept behind a switch: its setting, the hub's search for other people's PRs, its events, waits and records, and its lane.

## What Auto Review did

So that the next design can start from it:

- **Switch.** `auto_review`, off by default, set for the hub and overridable per board, one of the [Autonomous switches](2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md).
- **Finding.** With each GitHub check, the hub listed a repo's newest 100 open PRs in the board's `data/incoming.json`. It kept those from other people, not drafts, that touched a file one of the board's tasks changed or that asked the owner for review.
- **Asking.** An idle board, under the usage limit and with no build to start, woke its orchestrator with `pr-review` for one PR at a time, those asking the owner first. A new commit on a reviewed PR earned another review.
- **Reviewing.** The orchestrator led with the overlap with the board's work, added only new points, and posted one comment review, never an approval. `review record` kept each in `data/reviews.json`.
- **Holding.** A blocker, a clash with a task in progress or a disagreement with a task's decision held the review for the owner, who tapped Post it or Skip. The server applied the tap, and a post that failed was a `review-failed` wait.
- **Showing.** A lane above the others listed each PR as action needed, reviewing or posted. A held one counted in Action needed and was sent to the owner's devices.

## What stays

A review the owner or a Slack message asks for, on the task that names the PR:

- `review overlap <pr>` reads the PR against the board's work and prints the steps.
- `review post <pr> --task <task> --file --read-at` posts it. `--task` is now required, as a PR is only ever known by the task that names it. The board stores nothing: the reply on the task links the review.

Reviewers on the board's own PRs, Approve PRs and the board's own readers are untouched.

## The owner sees a serious review first

With the lane gone, a review with a serious problem has no place to be held. The owner chose to be shown the draft first. When they asked for the review and it finds a blocker, a disagreement with a task's decision or a clash with a task in progress, the steps say to put the whole draft in the task's thread with the PR linked, ending in a question on that task: Post it, or Don't post it. A note on the answer is a change to the draft. Nothing goes to GitHub before the answer, and `review post` sends it after.

The orchestrator judges what is serious. The board reads nothing out of the draft and does not stop a `review post` with the question open. With nothing serious the review posts as before, and with nothing to add the thread says so. A review asked for in Slack still runs to its answer without the owner.

## What an update removes

Two run-once migrations drop the hub's and each board's stored `auto_review`, the hub's `incoming-files.json`, and each board's `data/incoming.json` and `data/reviews.json`. **A review still held for the owner, and never posted, is deleted with them.** Reviews already on GitHub stay there. The old events stay in the event log and wake nobody.

## What this replaces

- Whole: [each board reviews incoming PRs that touch its work](2026-11-03-1731-each-board-reviews-incoming-prs-that-touch-its-work.md) and [the server applies the owner's Post or Skip on a held review](2026-11-16-2000-the-server-applies-the-owners-post-or-skip-on-a-held-review.md).
- In part: [`review post` posts an incoming-PR review](2026-11-05-0930-review-post-posts-an-incoming-pr-review.md), whose PR no longer comes from a list and which records nothing, and [an incoming review leads with the board's overlap](2026-11-25-0000-an-incoming-review-leads-with-the-boards-overlap.md), which now serves only a review someone asked for.
- The `pr-review` and `review-failed` waits of [an event with no task waits on the orchestrator until acted on](2026-11-15-1200-an-event-with-no-task-waits-on-the-orchestrator-until-acted-on.md), and Auto review's place among [the Auto settings](2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md).
