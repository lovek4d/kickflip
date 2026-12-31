// [A block with text asks when it ends, and one without just unblocks](../docs/adr/2026-12-30-1700-a-block-with-text-asks-when-it-ends.md)
// Stores each task's block as the one record blocks.mjs reads. blocked_until held words or a time, the owner's block its
// own pick_up_at, and block_reason a second text nothing checked.
import fs from 'node:fs/promises';
import path from 'node:path';
import { dropBlock, waitsOnDeps } from './blocks.mjs';
import { depKey } from './cards.mjs';
import { editJSON, itemSources } from './files.mjs';
import { builtCards } from './snapshot.mjs';

const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
const OLD = ['block_reason', 'pick_up_at', 'unblock_timed'];
// Words stored with nothing that says when to check them are checked this long after the upgrade.
const LOOK_AFTER = 4 * 3_600_000;

const old = (item) => OLD.some((field) => field in item) || (Boolean(item.blocked_until) && !item.block_time && !item.block_due_at);

// item's old fields as the one record. Both times it had must have passed for its block to end, so the later one stays.
// A reason stays only while something blocks the task, waits being whether another task or a PR does.
function store(item, waits) {
  const { blocked_until: until, pick_up_at: owners, block_reason: reason } = item;
  for (const field of OLD) delete item[field];
  if (item.lane === 'done') return dropBlock(item);
  const time = TIME.test(until ?? '') ? until : null;
  const words = [time ? null : until, until || waits || item.held ? reason : null].filter(Boolean).join('; ');
  const at = [time, item.held && owners, item.block_time].filter(Boolean).sort().pop();
  if (words) item.blocked_until = words; else delete item.blocked_until;
  if (at) item.block_time = at;
  else if (words && !waits && !item.held) item.block_time = new Date(Date.now() + LOOK_AFTER).toISOString();
}

// → a line per file changed
export async function oneBlock(site) {
  const lines = [];
  /** @type {Map<string, any> | undefined} */
  let cards;
  for (const { slug, file } of await itemSources(site)) {
    const now = await fs.readFile(file, 'utf8').then(JSON.parse, (e) => { if (e.code === 'ENOENT') return {}; throw e; });
    if (!now.items?.some(old)) continue;
    cards ??= await builtCards(site);
    const changed = await editJSON(file, (itemFile) => {
      const stored = itemFile.items.filter(old).filter((item) => {
        const was = JSON.stringify(item);
        store(item, waitsOnDeps(item, (dep) => depKey(slug, dep), cards));
        return JSON.stringify(item) !== was;
      });
      return stored.length > 0 && stored.map((item) => item.id);
    }, { told: false });
    if (changed) lines.push(`${path.basename(file)}: stored the block of ${changed.join(', ')} as one record`);
  }
  return lines;
}
