// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
// A task's fix run from its start to its end, in the task's own repo or in another its red PR is in
// ([A fix run works in the red PR's repo](../docs/adr/2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md)).
import { editItem } from './edit-item.mjs';
import { FIX_LABEL } from './agent-kinds.mjs';
import { startBuilder } from './runs.mjs';
import { catchUp } from './worktree.mjs';
import { prRunTree } from './pr-run-tree.mjs';

// The board server's fix run on a card whose open PR has red CI (due, of ci-fix.mjs fixesDue): the card's main builder
// record opens dispatched 'hub', labelled Fix CI, in its worktree for the PR (pr-run-tree.mjs prRunTree), with what
// GitHub's branch has since, such as an update auto merge asked for (hub/auto-merge.mjs). The card keeps fix_run until
// the run pushes or another build starts, and ci_ran unless the start fails.
// → {key, kind, model, worktree}, as startBuild's
/** @param {string} site @param {string} key @param {{pr: number, repo?: string, baseRefName?: string, branch: string, fix: string, failing: string[], ran: {head: string | null, base: string | null}}} due */
export async function startFix(site, key, { pr, repo, baseRefName: base, branch, fix, failing, ran }) {
  const where = await prRunTree(site, key, { repo, branch, base });
  await editItem(site, key, (item) => { Object.assign(item, { fix_run: { pr, fix, failing, at: new Date().toISOString(), ...(repo ? { repo, base } : {}) }, ci_ran: ran }); });
  try {
    const started = await startBuilder(site, key, { kind: 'build', label: FIX_LABEL, dispatch: 'hub', ...where });
    if (started.worktree) await catchUp(started.worktree, branch);
    return { key, kind: started.kind, ...(started.model ? { model: started.model } : {}), worktree: started.worktree };
  } catch (e) {
    await endFixRun(site, key, ['fix_run', 'ci_ran']);
    throw e;
  }
}

export async function endFixRun(site, key, fields = ['fix_run']) {
  await editItem(site, key, (item) => { if (item.fix_run) for (const f of fields) delete item[f]; });
}
