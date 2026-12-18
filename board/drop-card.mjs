import path from 'node:path';
import { readLog, remove, writeJSON } from './files.mjs';
import { loadItem, threadFile } from './cards.mjs';
import { rewireWaiters } from './blockers.mjs';

// Takes card out of its item file with its notes and thread file, keeping the task number it had as the file's
// last_task, so nextTaskId never issues it again. The tasks it blocks swap it for card into, or lose it
// (rewireWaiters). → the thread lines it had.
export async function dropCard(site, { source, item, key }, into = null) {
  await rewireWaiters(site, key, into);
  const { itemFile } = await loadItem(site, key);
  itemFile.items = itemFile.items.filter((i) => i.id !== item.id);
  const n = Number(/^T-([1-9]\d*)$/.exec(item.id)?.[1] || 0);
  if (n > (Number(itemFile.last_task) || 0)) itemFile.last_task = n;
  await writeJSON(source.file, itemFile);
  if (item.plan) await remove(path.join(source.dir, item.plan));
  const thread = threadFile(site, key);
  const lines = await readLog(thread);
  await remove(thread);
  return lines;
}
