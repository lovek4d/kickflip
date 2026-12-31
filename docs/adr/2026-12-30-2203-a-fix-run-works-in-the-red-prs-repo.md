# A fix run works in the red PR's repo

Status: accepted (lovek4d/kickflip#2209). Amended by [a run on any other PR of a task works in a worktree of its own](2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md): so does a second PR in the task's own repo, and a second red PR gets its run once none can work on the first. Amends:

- [Red CI on a card's PR launches its builder](2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md): the run works in the repo of the PR that failed.
- [Each pull request state that needs someone has code or a wait](2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md): a red draft in another repo gets the run too.

A task can have a PR in a second repo. Its fix run started in the task's own repo's worktree, where it couldn't fix what had failed.

## Decision

- **The fix run takes the red PR's repo as the rebase run takes a conflicting one's.** It works in a worktree of that repo, made from the hub's clone of it, and the card records the repo and the branch the PR targets on `fix_run`. Its finish pushes to that PR alone, leaving its title and body.
- **A worktree of another repo is only the run's that works there, and its lander's.** Any other build on the task takes the task's own worktree, whatever the records left, and the run's push lets the records go of the other one.
- **One run at a time for a task.** A rebase run and a fix run can both be due when a task has two PRs. The rebase run goes first, and the fix run waits until the task has no open builder record.

## Considered

- **A fix run for each red PR.** The task's Next and its lane follow its least ready PR, and `ci_ran`, `ci_excused` and `data/fixes.json` keep one entry for a task. So a second red PR waits until the first is no longer the least ready one.
