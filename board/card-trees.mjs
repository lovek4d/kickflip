// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
// The worktrees of a card as it closes or is dropped, or as its last run ends after that, apart from the rest of a run's lifecycle (runs.mjs).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mergedHeads } from '../shared/card-prs.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { allTasks } from './done-archive.mjs';
import { launchLives } from './headless.mjs';
import { settleRuns } from './run-figures.mjs';
import { builderFiles, readRecord } from './runs.mjs';
import { lineCleared } from './turn-line.mjs';
import { builderRepo, removeClosedWorktree } from './worktree.mjs';

// As card key closes for good, each worktree it kept goes with its branch: those its records name,
// and the one it got on entering In Progress. One holding work that never landed stays, as do all but own, the worktree
// whose land closes the card, while a run the board launched for it lives: a builder landing its own build is that run.
// So do all of them while the card's tests or commands are still in the host's line once the close has waited for them
// to stop (turn-line.mjs lineCleared). The hub's sweep as it starts (hub/leftovers.mjs) takes what stays, once 14 days
// have passed.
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

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
// Settles the board's runs whose process is gone (run-figures.mjs settleRuns), then removes the worktrees of each one's
// task that is Done or gone from the board, as its close or drop would have with no run alive. One that stays has its
// line on the thread from the close. A failure leaves the worktree to the hub's sweep.
/** @param {string} site @param {Parameters<typeof settleRuns>[1]} [io] */
export async function endRuns(site, io) {
  const ended = await settleRuns(site, io);
  if (!ended.length) return;
  try {
    await sureRead('its worktree is left to the hub’s sweep', async () => {
      for (const { source, items } of await allTasks(site)) {
        const agents = path.join(source.dir, 'agents');
        const ids = new Set(ended.filter((run) => path.dirname(run.file) === agents).map((run) => path.basename(run.file, '.json').split('@')[0]));
        for (const id of items ? ids : []) {
          const item = items.get(id);
          if (!item || item.lane === 'done') await removeCardWorktrees(site, `${source.slug}/${id}`, source.dir, item ?? { id });
        }
      }
    });
  } catch (e) { console.error('Removing the worktrees of ended runs failed:', e.message); }
}
