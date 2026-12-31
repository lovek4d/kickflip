// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
// A task's fix run from its start to its end, in the worktree for its red PR
// ([A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)).
import { editItem } from './edit-item.mjs';
import { FIX_LABEL } from './agent-kinds.mjs';
import { ranOn } from './ci-fix.mjs';
import { startBuilder } from './runs.mjs';
import { catchUp } from './worktree.mjs';
import { prRunTree } from './pr-run-tree.mjs';

// The board server's fix run on a card's open PR with red CI (due, of ci-fix.mjs fixesDue): the card's main builder
// record opens dispatched 'hub', labelled Fix CI, in its worktree for the PR (pr-run-tree.mjs prRunTree), with what
// GitHub's branch has since, such as an update auto merge asked for (hub/auto-merge.mjs). The card keeps fix_run until
// the run pushes or another build starts, and what the run started on (ci_ran) unless the start fails.
// → {key, kind, model, worktree}, as startBuild's
/** @param {string} site @param {string} key @param {{pr: number, repo?: string, baseRefName?: string, branch: string, fix: string, failing: string[], ran: {head: string | null, base: string | null}}} due */
export async function startFix(site, key, { fix, failing, ran, ...due }) {
  const { start, run } = await prRunTree(site, key, due);
  await editItem(site, key, (item) => {
    item.fix_run = { pr: due.pr, fix, failing, at: new Date().toISOString(), ...run };
    ranOn(item, ran);
  });
  try {
    const started = await startBuilder(site, key, { kind: 'build', label: FIX_LABEL, dispatch: 'hub', ...start });
    if (started.worktree) await catchUp(started.worktree, due.branch);
    return { key, kind: started.kind, ...(started.model ? { model: started.model } : {}), worktree: started.worktree };
  } catch (e) {
    await editItem(site, key, (item) => { delete item.fix_run; ranOn(item, { ...ran, base: null }); });
    throw e;
  }
}

export const endFixRun = (site, key) => editItem(site, key, (item) => { delete item.fix_run; });
