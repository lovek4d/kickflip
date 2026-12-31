// [A fix run works in the red PR's repo](../docs/adr/2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md)
// Where a run on a card's PR works, a rebase run's or a fix run's: the card's own worktree, or for a PR in another repo
// than the board's, one of that repo, which only that run and its lander work in.
import { editItem, editRecord } from './edit-item.mjs';
import { loadToChange, parseKey } from './cards.mjs';
import { repoService } from '../hub/repos.mjs';
import { builderFile, builderFiles, readRecord, recordedWorktree } from './runs.mjs';
import { prWorktree, removeClosedWorktree } from './worktree.mjs';

// startBuilder's option for the worktree of a run on a card's PR on branch: the card's own, kept by its last build or
// made from the branch, or for a PR in another repo (repo), one of that repo, the card keeping its own (item.worktree)
// for what builds next. base is the branch a PR in another repo targets.
/** @param {string} site @param {string} key @param {{repo?: string, branch: string, base?: string}} pr */
export async function prRunTree(site, key, { repo, branch, base }) {
  if (!repo) return { ownWorktree: () => prWorktree(site, parseKey(key).id, branch) };
  const own = await recordedWorktree(site, key);
  await editItem(site, key, (item) => { if (own && !inAnotherRepo(item, own)) item.worktree = own; });
  return { worktree: () => repoWorktree(site, key, { repo, branch, base }) };
}

// Whether worktree tree is one card item had in another repo.
export const inAnotherRepo = (item, tree) => Boolean(item.repo_worktrees?.some((t) => t.path === tree?.path));

// After the push of a run in another repo, the card's records let go of its worktree there, so the card's own is the one
// it works in again.
export async function leaveOtherRepo(site, key) {
  const { source, item } = await loadToChange(site, key);
  for (const file of await builderFiles(source.dir, item.id)) {
    if (inAnotherRepo(item, (await readRecord(file))?.worktree)) await editRecord(file, (record) => { delete record.worktree; });
  }
}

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
