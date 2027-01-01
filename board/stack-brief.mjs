// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// What a run on a task whose PRs are a stack is told of it, in the briefs of agent-briefs.mjs and headless.mjs.

// The lines for a builder back on a task with stack (item.stack); own, for a run in a worktree for one of its PRs alone.
export function stackLines(stack, { own = false } = {}) {
  if (!stack) return [];
  const branches = stack.prs.map(({ number, branch }, i) => `${i + 1}. PR #${number}, branch ${branch}`);
  return [
    "The task's PRs are a stack, each built on the one before:",
    ...branches,
    `Never rebase, amend or force push on a stack: add commits. ${own ? 'Commit on this PR\'s branch alone; the board brings the PRs above it up to date.'
      : 'Commit each change on the branch of the lowest PR it belongs to: run `git fetch origin`, `git switch --ignore-other-worktrees <branch>` and `git merge --ff-only origin/<branch>` first, then end back on the last branch. Your builder done pushes each branch you added to, and the board brings the PRs above it up to date. Skip a PR that has merged, and leave every PR\'s title and body, which hold its place in the stack.'}`,
  ];
}

// The rebase run's step for a stack's PR: merge, the commit that conflicts with its branch, in place of a rebase.
export const mergeStep = (merge, base) => `2. This PR is one of a stack, which is never rebased. Run \`git -c core.commentChar=';' merge ${merge}\`, a commit the board made or fetched here that holds what the branch has to take in: merge that commit itself, not ${base}. Resolve each conflict keeping both sides' intent, \`git add\` it and commit the merge.`;
