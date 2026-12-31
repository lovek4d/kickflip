// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// A task's rebase run from its start to its push, in the task's own repo or in another its PR is in
// ([Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)).
import { editItem } from './edit-item.mjs';
import { appendStatus } from './cards.mjs';
import { cardPRRef } from './card-pr.mjs';
import { REBASE_LABEL } from './agent-kinds.mjs';
import { startBuilder } from './runs.mjs';
import { catchUp } from './worktree.mjs';
import { prRunTree } from './pr-run-tree.mjs';

// The server's rebase run on a card whose PR conflicts ({pr, conflict}, rebases-due.mjs rebasesDue): the card's
// main builder record opens dispatched 'hub', labelled Rebase, in its worktree for the PR (pr-run-tree.mjs prRunTree),
// with what GitHub's branch has since, and the card records rebase_run {pr, base, conflict, at, repo} until the run's push
// (recordRebase), repo set for a PR in another repo. → {key, kind, model, worktree}, as startBuild's
/** @param {string} site @param {string} key @param {{pr: number, conflict: string, base: string, repo?: string, branch: string}} due */
export async function startRebase(site, key, { pr, conflict, base, repo, branch }) {
  const where = await prRunTree(site, key, { repo, branch, base });
  const lane = await editItem(site, key, (item) => {
    item.rebase_run = { pr, base, conflict, at: new Date().toISOString(), ...(repo ? { repo } : {}) };
    return item.lane;
  });
  try {
    const started = await startBuilder(site, key, { kind: 'build', label: REBASE_LABEL, dispatch: 'hub', ...where });
    await catchUp(started.worktree, branch);
    if (lane === 'progress') await appendStatus(site, key, 'rebase-requested', { pr: await cardPRRef(site, key, pr, repo), base });
    return { key, kind: started.kind, ...(started.model ? { model: started.model } : {}), worktree: started.worktree };
  } catch (e) {
    await endRebaseRun(site, key);
    throw e;
  }
}
export const endRebaseRun = (site, key) => editItem(site, key, (item) => { delete item.rebase_run; });

// A push to the card's open PR: from a rebase run (rebase_run), recorded in rebased [{from, to, base, replayed, at}], the
// commits the run pushed, replayed when the push only replayed the PR's commits onto the base (finish.mjs), which
// mergeCard then counts as trivial after an approval. → whether it was a rebase run's
export async function recordRebase(site, key, { from, to, replayed }) {
  return editItem(site, key, (item) => {
    if (!item.rebase_run) return false;
    item.rebased = [...(item.rebased || []), { from, to, base: item.rebase_run.base, replayed, at: new Date().toISOString() }];
    delete item.rebase_run;
    return true;
  });
}
