# A big build becomes a stack of PRs after it's built

Status: accepted, 2026-12-31 (lovek4d/kickflip#2293). Extends [a task is split only when the owner asks](2026-12-31-1202-a-task-is-split-only-when-the-owner-asks.md): one task stays one ticket, and only its PRs are split. Amends [a card holds several PRs across repos](2026-11-03-1904-a-card-holds-several-prs-across-repos.md): a stack's PRs merge one at a time.

## Context

A task is one feature whatever its size, so a big one reached its reviewer as one PR nobody could read well. Splitting the task instead would cost a launch, a check and a land for each part, and ask for the seams before the code shows where they are.

## Decision

**The limit.** Hub settings' "Split PRs over" is the lines past which a finished build is split: 2,500 unless set, 500 to 20,000. It is the hub's, with no board override. What counts is the finished branch against its base, without tests, lock files, generated files and the lines git reads as moved (`board/change-size.mjs`).

**The split comes after the build.** Once a build's checks pass and before any PR opens, on a board that opens PRs, a separate agent in a worktree of its own makes a branch for each part, each on the one before. The tested branch stays as it was until the stack is pushed. The agent can answer that the build is best as one PR, with why.

**The board checks the split itself.** Each part builds on the one before, changes something and has a title and body of its own, and the last part's files are the tested build's. No part's tests run here: GitHub checks each PR. With no split that holds, or no answer within two hours, the build opens as one PR, and the thread says why.

**A stack is a stored field,** `stack` on the task, its PRs from the lowest up. Several PRs on a task without it behave as before. Each PR opens as a draft on the branch under it, and its body says its place and links the others. The top PR is from the build's own branch, moved forward to a commit with the tested files that also builds on the part under it.

**PRs merge in order, one at a time.** Only the lowest open PR can merge, once it is approved, green and clean. Then the next one targets the base branch, takes in what merged, and waits for its own checks. The task is done when the last one merges.

**A stack is never rebased or force pushed.** Every step up is a merge commit and a plain push, by the board:

- A squash leaves the merged PR's own commits out of the base, so merging the base alone into the PR above conflicts wherever both touched neighbouring lines. The board merges a commit with the base's files whose parents are the merged PR's last commit and the base's tip. The merge then starts from the merged PR's last commit, and only a real conflict is one. GitHub's own "update branch" can't do this, so the board doesn't use it for this step.
- A change pushed low in the stack is merged into each PR above, in order.
- A conflict goes to the task's builder, who merges the commit the board names and never rebases. The PRs above wait for that push.

**These merges are not changes after the approval.** The board keeps each commit it made, and the merge reads that record. Where the repo itself drops the approval, the task says it waits for approval again.

**One Merge covers the whole stack,** under the hold of a removed last reviewer too. The tap is stored with each PR's newest commit, and each later PR merges once it is ready. It ends when a reviewer is added, or when anyone pushes a commit that isn't one of the board's merges, a builder's conflict merge included.

**What someone does on GitHub out of order is kept straight or said.** A PR merged by hand into the branch under it goes in with that one. When that branch had already merged, the base lacks the change, so the task waits for the owner's Done instead of closing. A PR closed unmerged holds back the ones above it, and opens a wait for the orchestrator, as does a merge the base doesn't hold after an hour. Until the base holds a merge, nothing above it is brought up to date, as that would undo it.

## What GitHub's docs leave open

The first real stack will show these. Each has a path here that holds either way:

- Whether GitHub retargets a PR itself when the branch under it is deleted. The board sets the base itself.
- Whether changing a PR's base alone starts its checks. The merge commit pushed with it does.
- Whether a repo whose workflows run only for PRs on its main branch runs any check on a PR above the lowest. Those wait until the PR targets the base.
- Which changes of base or merge base drop an approval. The task says so when one does.

GitHub's own stacked pull requests are in preview, and nothing here uses them.

## Consequences

A stack takes longer to merge than one PR, as each part waits for its checks after the one before. Nothing turns a stack back into one PR.
