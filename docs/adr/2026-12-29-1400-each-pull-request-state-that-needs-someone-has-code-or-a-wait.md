# Each pull request state that needs someone has code or a wait

Status: accepted (lovek4d/kickflip#2157). Amends:

- [The Merge tap and auto-merge run in code](2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md): which PRs auto merge takes, and where its refusal goes.
- [The board rebases a conflicting PR with a headless run](2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md): a PR in another repo gets the run too.
- [Red CI on a card's PR launches its builder](2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md) and [a board can skip the draft](2026-11-04-1913-a-board-can-skip-the-draft.md): a red draft gets the fix run on a board that leaves its drafts to the owner.
- [One table says which waits and events wake the orchestrator](2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md): it has a row for a PR's state.

Amended by [a fix run works in the red PR's repo](2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md): a red PR in another repo gets the fix run there, a draft included.

Some states of a task's PR were left to whoever read the GitHub tick's event: nothing on the task said that anyone owed it something. The hub or the board now acts on such a state, or it opens a wait on the orchestrator.

## Decision

In code:

- **Auto merge takes the Merge button's test.** A task with no reviewer merges once its PRs are green and clean, and one with a reviewer once they are approved too. A PR for which GitHub asks a review waits for it either way.
- **A PR has to have settled.** GitHub lists a push's checks some seconds after the push, so "no check has failed" says nothing about a new head. Auto merge acts on a PR only when an earlier check of the hub's, at least 45 seconds before, read the same head, in draft or out of it as it is now. That holds for approved PRs and for one just marked ready.
- **It leaves alone what isn't its to merge:** a task with no Start, with manual steps, blocked, or with a builder or a check on it. It used to try some of those on every check and record each refusal.
- **A red draft gets the fix run** on a board that doesn't skip drafts. The draft goes back to the owner's Ready when no run would start on it: its failures are excused on that head, or its last run changed nothing.
- **A conflict in a task's PR in another repo gets the rebase run.** It works in a worktree of that repo, made from the hub's clone of it, and its finish pushes to that PR alone. The task keeps its own worktree for what builds next, and the other one goes when the task closes. A task gets one such run at a time, its own repo's first.
- **Behind its base with Auto merge on,** the hub asks GitHub to update the branch, once for each tip of the base on each head. The merge commit GitHub makes there is no commit after the approval, as a rebase of the board's isn't: the merge walks back from the head through the board's own rebases and updates to the approved commit, and refuses at anything else.

A wait of the kind `pr-state`, its reason in its Next:

- **An auto merge that was refused:** by `mergeCard`, such as for commits after the approval, by GitHub, or by the base's rules when GitHub reads a reviewed, green PR as BLOCKED. An update GitHub refused waits the same way. The refusal is kept on the task with the PR's head, and the wait ends when that head goes. A merge isn't tried again until something on the PR changes, nor an update until its base moves. The same refusal again opens no second wait.
- **A task's first PR,** on a board with rules of its own, whose rules may ask for something then. The rules' text is never read to decide: the wait opens once for each task, for a draft too, and its Next says to do nothing if they ask nothing. A task that already had a PR gets none.

Either ends when the orchestrator writes a line on the task's thread. A line of the board's or a builder's doesn't end it.

**A comment on a stalled task opens no wait, since a stalled task has none.** That stays as it is.

## Considered

- **Requiring at least one check before merging a PR with no reviewer.** A repo with no CI would never merge.
- **Auto merge rebasing a PR that is behind.** A run costs an agent, and GitHub's own update needs none.
- **Reading a board's rules for whether one names a PR.** Workflow logic never reads free text ([workflow logic reads stored fields](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)).
- **Trying a refused merge on every check.** It would record the same refusal each minute, and nothing changes until the PR does.
