// item set's chip flags, a card's tags (--tag, --untag) and its extra reviewers (--reviewer, --unreviewer), which
// commands.mjs sets before the rest of the call's changes:
// docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md,
// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
import { reviewItem } from './card-reviewers.mjs';
import { tagItem } from './cards.mjs';
import { fail } from './checks.mjs';

export const CHIP_FLAGS = ['tag', 'untag', 'reviewer', 'unreviewer'];

/** @type {{add: string, drop: string, set: Function, has: string, lacks: string, keeps: string}[]} */
const CHIPS = [
  { add: 'tag', drop: 'untag', set: tagItem, has: 'already carries every tag named', lacks: 'carries none of the tags named', keeps: 'keeps its tags as they are' },
  { add: 'reviewer', drop: 'unreviewer', set: reviewItem, has: 'already has every reviewer named', lacks: 'has none of the reviewers named', keeps: 'keeps its reviewers as they are' },
];

// Sets each kind of chip the flags f name, refusing one that changes nothing. → the last one's result, or null for none
export async function setChips(site, key, f) {
  let changed = null;
  for (const { add, drop, set, has, lacks, keeps } of CHIPS) {
    if (f[add] === undefined && f[drop] === undefined) continue;
    changed = await set(site, key, { [add]: f[add], [drop]: f[drop] });
    if (!changed) fail(`${key} ${f[drop] === undefined ? has : f[add] === undefined ? lacks : keeps}, so nothing changed`);
  }
  return changed;
}
