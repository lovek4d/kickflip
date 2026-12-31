// The worktrees a board's builder records (agents/<id>.json, <id>@<agent>.json) name.
import fs from 'node:fs/promises';
import path from 'node:path';
import { byLatestRun, HELPER } from './agent-kinds.mjs';
import { folderKeeper, itemSources, readKept } from './files.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// The worktree ({path, branch, repo}) the newest of a task's records keeps, a helper's own left out, or null.
export const newestWorktree = (records) => records.filter((r) => r?.worktree?.path && r.kind !== HELPER).sort(byLatestRun).at(-1)?.worktree ?? null;

// The worktree of every record in the board at site's own folder, a helper's and an earlier run's too.
export async function allRecordedWorktrees(site) {
  const found = [];
  for (const source of await itemSources(site)) {
    if (!source.dir.startsWith(site + path.sep)) continue;
    const dir = path.join(source.dir, 'agents');
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch((e) => { if (e.code === 'ENOENT') return []; throw e; })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try { const { worktree } = JSON.parse(await fs.readFile(path.join(dir, entry.name), 'utf8')); if (worktree) found.push(worktree); } catch {}
    }
  }
  return found;
}

// [The hub looks at a task's worktree only once its commits moved](../docs/adr/2026-12-31-1020-the-hub-looks-at-a-tasks-worktree-only-once-its-commits-moved.md)
// The worktree of each of the tasks ids whose records name one, as id → worktree, from one listing of their agents folder.
// Kept until the folder moves (files.mjs folderKeeper). A folder or record that can't be read throws.
const folders = folderKeeper();
/** @param {string} agents @param {string[]} ids @returns {Promise<Map<string, any>>} */
export const recordedWorktrees = (agents, ids) => sureRead('its tasks’ worktrees aren’t known', async () => {
  try {
    return await folders.read(agents, async () => {
      const files = new Map(ids.map((id) => [id, []]));
      for (const name of await fs.readdir(agents)) {
        if (!name.endsWith('.json')) continue;
        const [id, agent] = name.slice(0, -'.json'.length).split('@');
        if (!agent?.startsWith('past-')) files.get(id)?.push(path.join(agents, name));
      }
      const found = new Map();
      await Promise.all([...files].map(async ([id, own]) => {
        const worktree = newestWorktree(await Promise.all(own.map((f) => readKept(f))));
        if (worktree) found.set(id, worktree);
      }));
      return found;
    }, ids.join('\n'));
  } catch (e) {
    if (e.code === 'ENOENT') return new Map();
    throw e;
  }
});
