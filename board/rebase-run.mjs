// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// A task's rebase run from its start to its push, in the task's own repo or in another its PR is in
// ([Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)).
import { editItem, editRecord } from './edit-item.mjs';
import { appendStatus, loadToChange, parseKey } from './cards.mjs';
import { cardPRRef } from './card-pr.mjs';
import { REBASE_LABEL } from './agent-kinds.mjs';
import { repoService } from '../hub/repos.mjs';
import { builderFile, recordedWorktree, startBuilder } from './runs.mjs';
import { catchUp, prWorktree, removeClosedWorktree } from './worktree.mjs';

// The server's rebase run on a card whose PR conflicts ({pr, conflict}, rebases-due.mjs rebasesDue): the card's
// main builder record opens dispatched 'hub', labelled Rebase, in its last build's worktree, else one made from the PR's
// branch, with what GitHub's branch has since, and the card records rebase_run {pr, base, conflict, at} until the run's push (recordRebase). One on a PR in
// another repo (repo, kept in rebase_run) works in a worktree of that repo, the card keeping its own (item.worktree) for
// what builds next. → {key, kind, model, worktree}, as startBuild's
/** @param {string} site @param {string} key @param {{pr: number, conflict: string, base: string, repo?: string, branch: string}} due */
export async function startRebase(site, key, { pr, conflict, base, repo, branch }) {
  const own = repo ? await recordedWorktree(site, key) : null;
  const lane = await editItem(site, key, (item) => {
    item.rebase_run = { pr, base, conflict, at: new Date().toISOString(), ...(repo ? { repo } : {}) };
    if (own) item.worktree = own;
    return item.lane;
  });
  try {
    const where = repo ? { worktree: () => repoWorktree(site, key, { repo, branch, base }) } : { ownWorktree: () => prWorktree(site, parseKey(key).id, branch) };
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

// A worktree of card key on branch of repo ("owner/name"), a PR's in another repo than the board's, from the hub's shared
// clone of it. One an earlier run left goes first, with what it held, as the branch is read from GitHub again. The card
// keeps it in repo_worktrees with base, the branch the PR targets, until it closes. → as makeWorktree
async function repoWorktree(site, key, { repo, branch, base }) {
  const id = `${parseKey(key).id}-${repo.replace('/', '-')}`;
  const clone = await repoService().ensure(repo, base);
  const { item } = await loadToChange(site, key);
  for (const left of (item.repo_worktrees ?? []).filter((t) => t.path.endsWith(`/${id}`))) {
    const kept = await removeClosedWorktree(left, { base: left.base, force: true });
    if (kept) throw new Error(kept);
  }
  const made = await prWorktree(site, id, branch, { repo: clone });
  await editItem(site, key, (now) => {
    now.repo_worktrees = [...(now.repo_worktrees ?? []).filter((t) => t.path !== made.path), { path: made.path, branch: made.branch, repo: made.repo, base }];
  });
  return made;
}

// A push to the card's open PR: from a rebase run (rebase_run), recorded in rebased [{from, to, base, replayed, at}], the
// commits the run pushed, replayed when the push only replayed the PR's commits onto the base (finish.mjs), which
// mergeCard then counts as trivial after an approval. The record of one in another repo lets go of its worktree there, so
// the card's own is the one it works in again. → whether it was a rebase run's
export async function recordRebase(site, key, { from, to, replayed }) {
  const run = await editItem(site, key, (item) => {
    if (!item.rebase_run) return null;
    const ended = item.rebase_run;
    item.rebased = [...(item.rebased || []), { from, to, base: ended.base, replayed, at: new Date().toISOString() }];
    delete item.rebase_run;
    return ended;
  });
  if (run?.repo) await editRecord(await builderFile(site, key), (record) => { delete record.worktree; });
  return Boolean(run);
}
