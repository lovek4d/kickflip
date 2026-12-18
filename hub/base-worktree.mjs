// [Each board on a hub repo copy works in its own base worktree](../docs/adr/2026-12-18-1500-each-board-on-a-hub-repo-copy-works-in-its-own-base-worktree.md)
// A board's base worktree: the folder a board whose repo was picked by name works in, a worktree of the one copy of that
// repo the hub keeps (repos.mjs), on a branch of the board's own that follows its base branch. The manifest site records
// it as base {path, branch, copy}. Its orchestrator runs there, its pulls and lands move it, and its task worktrees come
// from the same copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitAsync } from '../board/git.mjs';
import { linkNodeModules } from '../board/node-modules-link.mjs';

// The base record of a board's first base worktree, named for its route then. A rename keeps the record, so a board that
// has one is read by it, never by its route.
export const newBase = (route, copy) => ({ path: path.join(os.homedir(), '.claude', 'kickflip', 'bases', route), branch: `kickflip/base/${route}`, copy });

// The folder a site's repo work happens in: its base worktree, else the folder its orchestrator's session runs in.
export const folderOf = (site) => site.base?.path ?? site.owner?.repo;
// The checkout whose .git a site's worktrees share: the hub's copy its base worktree came from, else its own folder.
export const copyOf = (site) => site.base?.copy ?? site.owner?.repo;

const settingsIn = (folder) => path.join(folder, '.claude', 'settings.local.json');
// The text of folder's .claude/settings.local.json, which holds the board's session permissions (board/permissions.mjs),
// or null with none.
export const localSettings = (folder) => { try { return fs.readFileSync(settingsIn(folder), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

async function must(cwd, ...args) {
  const r = await gitAsync(cwd, ...args);
  if (!r.ok) throw new Error(`git ${args[0]} failed in ${cwd}: ${r.err}`);
  return r.out;
}

// Makes the worktree a base record names, from its copy at ref, with settings as its settings.local.json. What a make cut
// short left at its path or on its branch goes first. → base
export async function makeBase(base, { ref, settings = null }) {
  const { copy } = base;
  const at = await must(copy, 'rev-parse', '--verify', `${ref}^{commit}`);
  await removeBase(base);
  fs.mkdirSync(path.dirname(base.path), { recursive: true });
  await must(copy, 'worktree', 'add', '--quiet', '--no-track', '-b', base.branch, base.path, at);
  linkNodeModules(base.path);
  if (settings !== null) {
    fs.mkdirSync(path.dirname(settingsIn(base.path)), { recursive: true });
    fs.writeFileSync(settingsIn(base.path), settings);
  }
  return base;
}

// Moves the base worktree onto origin's branch as the copy last fetched it, for a board that changed its base branch. A
// copy that never fetched branch, as one kept in an old place (move-boards.mjs), fetches it first.
export async function followBranch(base, branch) {
  const origin = `refs/remotes/origin/${branch}`;
  if (!(await gitAsync(base.path, 'rev-parse', '--verify', '--quiet', origin)).ok) await must(base.path, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${origin}`);
  await must(base.path, 'checkout', '--quiet', '--force', '--no-track', '-B', base.branch, origin);
}

// Removes the base worktree and its branch from the copy. -f -f takes one a kill left locked.
export async function removeBase({ path: dir, branch, copy }) {
  await gitAsync(copy, 'worktree', 'remove', '-f', '-f', dir);
  fs.rmSync(dir, { recursive: true, force: true });
  await must(copy, 'worktree', 'prune');
  if ((await gitAsync(copy, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).ok) await must(copy, 'branch', '--quiet', '-D', branch);
}

// How many commits the base worktree's branch holds that no branch on origin has, a land whose push failed: none once a
// close took the branch.
export async function unpushedOn({ branch, copy }) {
  if (!(await gitAsync(copy, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).ok) return 0;
  return Number(await must(copy, 'rev-list', '--count', `refs/heads/${branch}`, '--not', '--remotes'));
}
