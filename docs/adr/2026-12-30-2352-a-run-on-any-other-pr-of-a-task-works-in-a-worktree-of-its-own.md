# A run on any other PR of a task works in a worktree of its own

Status: accepted (lovek4d/kickflip#2240). Amends:

- [A fix run works in the red PR's repo](2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md): a second PR in the task's own repo is worked as one in another repo is, and a second red PR no longer waits for the first to turn green.
- [A fix run that pushed nothing holds the next until the base moves](2026-12-22-0025-a-fix-run-that-pushed-nothing-holds-the-next-until-the-base-moves.md) and [A check excused on a head starts no fix run](2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md): the hold and the excused checks are kept for each PR's head.

A task can have two PRs in its own repo. A fix or rebase run on the second worked in the task's kept worktree, which is on the first one's branch, and its finish pushed there. And a task kept one hold, one set of excused checks and one started fix, for its least ready PR alone, so a second red PR waited while no run could work on the first.

## Decision

- **The task's own worktree is only for the PR on its branch.** A fix or rebase run on any other PR of the task, whatever its repo, works in a worktree made for that PR (`board/pr-run-tree.mjs`), on its branch as GitHub has it and against the branch it targets. Its finish pushes to that PR alone and leaves its title and body. The task's own worktree and branch stay as they are, and what builds next works there.
- **`fix_run` and `rebase_run` name the repo of such a run**, the board's own included. That is how the brief and the finish know it from a run in the task's own worktree.
- **What a task keeps of its fix runs goes by the PR's head.** `ci_ran` is `{<head>: <base's tip>}`, `ci_excused` is `{<head>: [check]}`, and a task's entry in `data/fixes.json` is `{<head>: fix}`. A migration moves what was stored before.
- **The fix run takes the first red PR a run can work on.** The least ready PR comes first, then the others in the task's order. One that is held, fails only excused checks or had its run for the same failure is passed over. This holds too when the least ready PR is a draft waiting for the owner's Ready.
- **Still one run at a time for a task.** The next red PR gets its run once the task has no open run or hand-back.
- While any red PR can be worked, the task's Next is "Fix the failing CI". It names a held or excused failure once none can.

## Considered

- **Keying on the PR's repo and number.** Each of the three already goes by the head: a new head clears it. A second key would have to be kept in step with the first.
- **Checking the second PR's branch out in the task's own worktree.** That moves the worktree off the branch the next build expects, and uncommitted work would block it.
