// [A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)
// Where a run on a card's PR works, a rebase run's or a fix run's: the card's own worktree for the PR on its branch, or
// for any other, in the board's repo or another, one on that PR's branch, which only that run and its lander work in.
import { editItem, editRecord } from './edit-item.mjs';
import { loadToChange, parseKey } from './cards.mjs';
import { repoService } from '../hub/repos.mjs';
import { fail } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { gitAsync } from './git.mjs';
import { builderFile, builderFiles, readRecord, recordedWorktree } from './runs.mjs';
import { boardRepoOf } from './settings.mjs';
import { builderRepo, prWorktree, removeClosedWorktree } from './worktree.mjs';

// The worktree of a run on card key's PR number pr, on branch, targeting baseRefName; repo is set for a PR in another
// repo than the board's. → {start, run}: start is startBuilder's option, the card's own worktree, kept by its last build
// or made from the branch, or one for this PR alone, the card keeping its own (item.worktree) for what builds next; run
// is what the card's rebase_run or fix_run keeps of a PR with a worktree for it alone, {repo, base}, else {}
/** @param {string} site @param {string} key @param {{pr: number, repo?: string, branch: string, baseRefName?: string}} of */
export async function prRunTree(site, key, { pr, repo, branch, baseRefName }) {
  const { itemFile, item } = await readItem(site, key);
  const recorded = await recordedWorktree(site, key);
  const own = inPRTree(item, recorded) ? item.worktree : recorded;
  if (!repo && (!own?.branch || own.branch === branch)) return { start: { ownWorktree: () => prWorktree(site, parseKey(key).id, branch) }, run: {} };
  if (own) await editItem(site, key, (now) => { now.worktree = own; });
  const base = baseRefName ?? builderRepo(site, { id: parseKey(key).id }).base;
  return { start: { worktree: () => treeOf(site, key, { pr, repo, branch, base }) }, run: { repo: repo ?? boardRepoOf(site, itemFile), base } };
}

// Whether worktree tree is one card item had for a PR alone.
export const inPRTree = (item, tree) => Boolean(item.repo_worktrees?.some((t) => t.path === tree?.path));

// After the push of a run in a worktree for its PR alone, the card's records let go of it, so the card's own is the one
// it works in again.
export async function leavePRTree(site, key) {
  const { source, item } = await loadToChange(site, key);
  for (const file of await builderFiles(source.dir, item.id)) {
    if (inPRTree(item, (await readRecord(file))?.worktree)) await editRecord(file, (record) => { delete record.worktree; });
  }
}

// The board's repo with origin's base fetched, which the run's finish measures its branch against.
async function ownRepo(site, base) {
  const { repo } = builderRepo(site);
  const fetched = await gitAsync(repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
  if (!fetched.ok) fail(`could not fetch ${base} from origin: ${fetched.err}`);
  return repo;
}

// A worktree of card key on branch, PR pr's, in the board's repo or from the hub's shared clone of repo ("owner/name").
// One an earlier run left goes first, with what it held, as the branch is read from GitHub again. The card keeps it in
// repo_worktrees with base, the branch the PR targets, until it closes. → as makeWorktree
async function treeOf(site, key, { pr, repo, branch, base }) {
  const id = `${parseKey(key).id}-${repo ? repo.replace('/', '-') : `pr-${pr}`}`;
  const clone = repo ? await repoService().ensure(repo, base) : await ownRepo(site, base);
  const { item } = await loadToChange(site, key);
  for (const left of (item.repo_worktrees ?? []).filter((t) => t.path.endsWith(`/${id}`))) {
    const kept = await removeClosedWorktree(left, { base: left.base, force: 'all' });
    if (kept) throw new Error(kept);
  }
  const made = await prWorktree(site, id, branch, { repo: clone });
  await editItem(site, key, (now) => {
    now.repo_worktrees = [...(now.repo_worktrees ?? []).filter((t) => t.path !== made.path), { path: made.path, branch: made.branch, repo: made.repo, base }];
  });
  return made;
}
