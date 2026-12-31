# A fix run that pushed nothing holds the next until the base moves

Amended by [a run on any other PR of a task works in a worktree of its own](2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md): `ci_ran` is `{<head>: <base's tip>}`, so each PR of a task has its own hold.

#1810. [Red CI on a card's PR launches its builder](2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md) keys each fix run on the PR's head and its failing checks. When the base branch breaks a PR's CI, a run finds nothing to fix and pushes nothing, and the next change in the failing set started another on the same code: one PR got runs for an hour. [A check excused on a head starts no fix run](2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md) stops that only for the checks a verified call names.

**The rule** (ci-fix.mjs `redOf`, `fixesDue`). A fix run's start stores `ci_ran {head, base}` on the card: the PR's head and the newest commit of its base branch. While the PR still has both, the run pushed nothing and its base hasn't moved, so no fix run starts, whichever checks fail. A commit or a rebase pushed to the branch changes the head, and a move of the base changes the base: either lifts the hold. A start that is refused stores nothing, since no run happened.

While it holds, the card's Next reads "CI still fails after a fix run that changed nothing: <checks>; the next waits for <base branch> to move", in blue as [a PR failing only excused checks](2026-12-10-1900-a-pr-failing-only-excused-checks-reads-them-in-blue.md) does. When every failing check is excused, that line shows instead.

The hub's PR query reads the base branch's name and newest commit (`baseRef.target.oid`), kept in github-state.json as `baseRefName` and `baseTip`. A base the hub hasn't read holds nothing.

A lifted hold leaves the other rules as they are: the same head and failing checks still get one run, and an excused check none.

Considered:
- the merge base of the PR and its base, as the task's notes word it: a PR behind its base has a base already past that commit, so the hold would never apply;
- storing the run's outcome when it ends: a run can end by a hand-back, a stop or a dead process, and the PR's head says in each case whether it pushed;
- starting a run on every move of the base: on a busy base whose failure stays, that is the same loop.
