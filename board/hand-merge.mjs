// `board.mjs merge <key>`, the orchestrator's merge (board/commands.mjs). A held land runs here only once the owner has
// tapped Merge (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md). A PR merges here only with the board's
// auto-merge on: off, its merge is the owner's, from its Merge button, which the board server runs with mergeCard itself
// ([With auto-merge off, the orchestrator never merges a PR](../docs/adr/2026-12-10-0546-with-auto-merge-off-the-orchestrator-never-merges-a-pr.md)).
import { heldMerge } from './cards.mjs';
import { mergeCard } from './merge-card.mjs';
import { readBoardSettings } from './settings.mjs';
import { BoardError } from './checks.mjs';

/** @param {string} site @param {string} key @param {{afterApproval?: string, confirmed?: string}} [flags] */
export async function handMerge(site, key, { afterApproval, confirmed } = {}) {
  if (site && await heldMerge(site, key)) return (await import('./finish.mjs')).landHeld(site, key);
  if (site && !(await readBoardSettings(site)).auto_merge) throw new BoardError(`Not merged: auto-merge is off on this board, so merging ${key} is the owner's, from its Merge button.`);
  return mergeCard(site, key, { afterApproval, confirmed });
}
