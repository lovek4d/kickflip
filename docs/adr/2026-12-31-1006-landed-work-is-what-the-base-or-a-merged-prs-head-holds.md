# Landed work is what the base or a merged PR's head holds

Status: accepted, 2026-12-31 (lovek4d/kickflip#2227)

Amends:

- [a closed task's worktree goes, and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md),
  which counted every commit of a task as landed once any PR of it had merged;
- [builder resume takes any task In Review or Done back](2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md),
  which took what landed from origin's branch.

## Context

GitHub's squash leaves a merged PR's commits off the base's history, so a task with a merged PR had its branch compared
with itself: nothing on it ever counted as unlanded. A commit made after the merge, or in a second round of a reopened
task, went with the worktree and branch as the task closed or the hub swept, and was then on no branch.

## Decision

- **A merged PR keeps the commit it merged at**, `head` beside `merged_at` in the task's `prs`, from the same read of
  GitHub that saw the merge.
- **A commit landed when the base holds it, or one of those heads does.** The base is the board's here, the branch it
  lands on and origin's, or the PR's own base for a worktree a PR has for itself.
- **A head the repo lacks is fetched** from `refs/pull/<n>/head`, as after GitHub's "Update branch". One that can't be
  fetched holds nothing.
- **What can't be told is kept.** A PR marked merged before its head was stored holds nothing, so the base alone
  decides. A git read that fails keeps the worktree, with the failure as the reason.
- **A detached HEAD's commits count** as the branch's do.
- **The thread's line names the branch**: "Kept its worktree, removed in 14 days: 1 commit never landed, on branch
  me/board/12". Closing a reopened task removes or keeps its worktrees, with that line, as any other close does.
- **A resume after a merge starts from the merged head.** Of the heads of the task's ended PRs, the one the fewest of the
  worktree's commits are past is what was sent, and every commit past it is carried into the new build, one already pushed
  too. Origin's branch decides only for a task none of whose PRs merged and whose PRs' heads aren't known.

After 14 days the sweep removes the worktree's folder, and its branch stays with the commits that never landed
([a closing task stops its tests, and a leftover folder never blocks a resume](2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)).

## Considered

- **Comparing trees or patches with the squash commit.** It fails once the base has moved on the same lines, and a wrong
  answer deletes work.
- **Asking GitHub for the head as the task closes.** A close would then wait on GitHub, and one offline couldn't tell.
