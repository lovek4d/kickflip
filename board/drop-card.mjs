import path from 'node:path';
import { editJSON, readLog, remove } from './files.mjs';
import { threadFile } from './cards.mjs';
import { rewireWaiters } from './blockers.mjs';
import { removeCardWorktrees } from './card-trees.mjs';

// Takes card out of its item file with its notes and thread file, keeping the task number it had as the file's
// last_task, so nextTaskId never issues it again. The tasks it blocks swap it for card into, or lose it
// (rewireWaiters). Its worktrees go with it, as at a close, since neither a fold nor a move takes one along: they go first,
// while its item still says what they branched from. One with work, or with a run alive, stays for the end of that run
// (card-trees.mjs endRuns) or the hub's sweep, as does one whose removal fails. → the thread lines it had.
export async function dropCard(site, { source, item, key }, into = null) {
  await rewireWaiters(site, key, into);
  await removeCardWorktrees(site, key, source.dir, item).catch((e) => console.error(`${key}'s worktree is left to the hub's sweep: ${e.message}`));
  const n = Number(/^T-([1-9]\d*)$/.exec(item.id)?.[1] || 0);
  await editJSON(source.file, (itemFile) => {
    itemFile.items = itemFile.items.filter((i) => i.id !== item.id);
    if (n > (Number(itemFile.last_task) || 0)) itemFile.last_task = n;
  });
  if (item.plan) await remove(path.join(source.dir, item.plan));
  const thread = threadFile(site, key);
  const lines = await readLog(thread);
  await remove(thread);
  return lines;
}
