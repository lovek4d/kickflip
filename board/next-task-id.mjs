// The number a board's next task takes.
import path from 'node:path';
import { itemSources, readJSON } from './files.mjs';
import { fail } from './checks.mjs';
import { archiveFile } from './cards.mjs';

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md):
// a number worked out without one of the files that hold the numbers in use could be one of them, so a read that fails
// is refused.
const refuse = (file, e) => fail(`${path.basename(file)} can't be read, so the next task number isn't known and nothing was changed: ${e.message}`);

// The next task's id, T-<n> past the highest on the board, its Done archive included, so a key is never reused. Run under
// the tickets lock (cards.mjs ticketWrite).
// A card dropped from its item file (dropCard) leaves its number there as last_task.
export async function nextTaskId(site) {
  const ids = [];
  const dropped = [];
  for (const entry of await itemSources(site, refuse)) {
    const itemFile = await readJSON(entry.file, {}, refuse);
    ids.push(...(itemFile.items || []).map((it) => it.id));
    dropped.push(Number(itemFile.last_task) || 0);
  }
  if (site) ids.push(...((await readJSON(archiveFile(site), {}, refuse)).cards || []).map((a) => a.item?.id));
  return `T-${Math.max(0, ...dropped, ...ids.map((id) => Number(/^T-([1-9]\d*)$/.exec(String(id))?.[1] || 0))) + 1}`;
}
