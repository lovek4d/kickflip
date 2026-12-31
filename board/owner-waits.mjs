// [Each task keeps when it waited on the owner](../docs/adr/2026-12-20-2045-each-task-keeps-when-it-waited-on-the-owner.md)
// The stretches a task's Action needed was up, kept for good as owner_waits on its item (stored.d.ts OwnerWait). The
// board server steps them on each board change and each minute, so whatever ends an action, a tap, a message, a merge on
// GitHub or a lane move, ends its wait. The Action needed an open question raises (ui-enums.js needsAction) isn't kept
// here: a question's own times are in owner.json, so its wait isn't kept twice.
import { ACTION_KIND } from './domain.mjs';
import { editJSON, itemSources, readKept } from './files.mjs';

/** @typedef {import('./stored.d.ts').Item} Item */

const ASKED = new Set([ACTION_KIND.questions, ACTION_KIND.pick]);

// When built card it began to wait on the owner for its action, where its stored item says, else at.
/** @param {Item} item */
function sinceOf(item, it, at) {
  const { kind } = it.action;
  if (it.ownerWait === kind) return item.waits_on_owner?.at ?? at;
  return kind === ACTION_KIND.merge ? item.merge_ready?.at ?? at : at;
}

// Steps item's waits to what its built card it waits on the owner for at time at, none for no card: the open wait ends
// once the card waits for something else or nothing, and a new one begins. → whether it changed them
/** @param {Item} item @param {{action?: {kind: string} | null, ownerWait?: string | null} | undefined} it @param {string} at */
export function stepWait(item, it, at) {
  const on = it?.action?.kind;
  const open = item.owner_waits?.find((w) => !w.to);
  if (open?.on === on) return false;
  if (open) open.to = at;
  if (on) (item.owner_waits ??= []).push({ on, from: sinceOf(item, it, at) });
  return true;
}

// item as stepWait may change it, the item itself left as it is.
/** @param {Item} item @returns {Item} */
const copyOf = (item) => ({ ...item, ...(item.owner_waits ? { owner_waits: item.owner_waits.map((w) => ({ ...w })) } : {}) });

// Steps the waits of every card on the board,items being its built cards, and writes only an item file they change in.
/** @param {string} site @param {any[]} items @param {Date} now */
export async function keepOwnerWaits(site, items, now) {
  const at = now.toISOString();
  const waiting = new Map(items.filter((it) => it.lane !== 'done' && it.action && !ASKED.has(it.action.kind)).map((it) => [it.key, it]));
  for (const { slug, file } of await itemSources(site)) {
    const step = (itemFile) => itemFile.items.filter((item) => stepWait(item, waiting.get(`${slug}/${item.id}`), at)).length;
    const items = (await readKept(file, null))?.items;
    // A try on copies says whether the edit is worth its lock, since the kept items are frozen.
    if (items && step({ items: items.map(copyOf) })) await editJSON(file, step, { told: false });
  }
}
