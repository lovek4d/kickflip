// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
// The worktrees of a card as it closes, apart from the rest of a run's lifecycle (runs.mjs).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mergedHeads } from '../shared/card-prs.mjs';
import { launchLives } from './headless.mjs';
import { builderFiles, readRecord } from './runs.mjs';
import { lineCleared } from './turn-line.mjs';
import { builderRepo, removeClosedWorktree } from './worktree.mjs';

// As card key closes for good, each worktree it kept goes with its branch: those its records name,
// and the one it got on entering In Progress. One holding work that never landed stays, as do all but own, the worktree
// whose land closes the card, while a run the board launched for it lives: a builder landing its own build is that run.
// So do all of them while the card's tests or commands are still in the host's line once the close has waited for them
// to stop (turn-line.mjs lineCleared). The hub's sweep (hub/leftovers.mjs) takes what stays after 14 days.
// ms is how long it waits, lineCleared's own by default. → {why, branch} of each kept
/** @param {string} site @param {string} key @param {string} fileDir @param {any} item @param {{path: string, branch: string, repo: string}} [own] @param {number} [ms] */
export async function removeCardWorktrees(site, key, fileDir, item, own, ms) {
  const files = await builderFiles(fileDir, item.id);
  const records = await Promise.all(files.map((f) => readRecord(f)));
  const trees = new Map([...[item, ...records].map((r) => r?.worktree), ...(item.repo_worktrees ?? []), own].filter((t) => t?.path && existsSync(t.path)).map((t) => [t.path, t]));
  if (!trees.size) return [];
  const agentOf = (file) => path.basename(file, '.json').slice(String(item.id).length + 1) || 'main';
  const live = files.some((f) => launchLives(site, key, agentOf(f)));
  const goes = (tree) => !live || tree.path === own?.path;
  const inLine = [...trees.values()].some(goes) ? await lineCleared(site, key, ms) : null;
  const kept = [];
  for (const tree of trees.values()) {
    const why = !goes(tree) ? 'its build was still running'
      : inLine ?? await removeClosedWorktree(tree, { ...builderRepo(site, { repo: tree.repo, dir: tree.path, id: item.id }), landed: mergedHeads(item) });
    if (why) kept.push({ why, branch: tree.branch });
  }
  return kept;
}
