# A review never goes stale; the digest shows its age

The owner, on the issue that asked the board to DM silent reviewers once: "I think I would actually like to drop stale pings entirely. The age in the digest is enough, let's simplify here."

A PR In Review for seven days used to read stale and wait on the orchestrator, whose step told it to find out why and re-ping silent reviewers in Slack by hand, again a week after its last thread line. That is gone, and the board does not ping anyone in its place.

- **No stale review.** `STALE_AFTER`, `staleReviewWait`, its next step and who it waited on are removed from `board/pr-waits.mjs`; `board/domain.mjs` no longer sets `stale` for a review, so a review has no `stale` phase (it is no longer one of In Review's phases), no footer word for it and no part in `todoOf`, which now reads Todo alone.
- **No daily wait.** The stale review was the only wait that carried `daily`, so `daily` and `DAILY_REWAKE_AFTER` go with it: every picked-up wait re-wakes hourly.
- **`stale` stays for a run.** A builder silent or gone reads stale, with the footer word and the `stale` wait; a land that faulted or lost its worktree is a `stale` wait too.
- **What is not lost.** Red CI launches a fix run, a conflict a rebase run, and each PR comment or review is its own wait, so the orchestrator still hears of each reason a review stalls. The weekday digest dates each PR's reply "(N days old)" from two days old, and the reviewer's chip keeps the age, so silent reviewers are visible to the owner. The digest no longer goes every weekday: [a weekday digest goes only when it carries a new PR](2026-12-21-1115-a-weekday-digest-goes-only-when-it-carries-a-new-pr.md), so a PR that only waits gets no daily reminder.

Supersedes the stale-review parts of [a PR in review shows its age, and goes stale after seven days](2026-10-29-1639-a-pr-in-review-shows-its-age-and-goes-stale-after-seven-days.md), [a stale review and a silent builder join the orchestrator's list](2026-11-05-0200-a-stale-review-and-a-silent-builder-join-the-orchestrator-list.md) and [a review and its inline comments are one wait](2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md) (its answered stale review), and the daily re-wake in [the orchestrator reviews every lane on a schedule](2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md).
