// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
// A card's extra reviewers, its item's extra_reviewers [id]: people of the hub's reviewer list (shared/reviewer-list.mjs)
// who review all of this card's PRs beside the board's picks (review.mjs reviewersOn reads them).
import { pickedReviewers, readReviewerList, reviewerNamed } from '../shared/reviewer-list.mjs';
import { appendCommand, loadItem } from './cards.mjs';
import { fail } from './checks.mjs';
import { COMMANDS } from './domain.mjs';
import { boardConfig, itemSources, readJSON, writeJSON } from './files.mjs';

const line = (site, key, command, { name }, by) => appendCommand(site, key, { ...by, command, text: `${COMMANDS[command]} ${name}` });
const keep = (item, ids) => { if (ids.length) item.extra_reviewers = ids; else delete item.extra_reviewers; };

// The reviewers --reviewer adds to card key and --unreviewer takes off (comma lists of names, Slack member ids or GitHub
// logins, or the one id the owner's tap in the Reviewers row sends), each change an Added or Removed reviewer line in its
// thread from who, with the tap's sendId. One the board picks reviews the card already, so adding them is refused.
// → {added, removed} with the names changed, or null when nothing changed.
/** @param {string} site @param {string} key @param {{reviewer?: string, unreviewer?: string, who?: string, sendId?: string}} change */
export async function reviewItem(site, key, { reviewer, unreviewer, who = 'claude', sendId }) {
  const list = readReviewerList();
  const named = (words) => (words === undefined ? [] : String(words).split(',').map((w) => reviewerNamed(list, w.trim())));
  const add = named(reviewer);
  const drop = named(unreviewer);
  const picked = pickedReviewers(await boardConfig(site), list);
  const already = add.find((r) => picked.some((p) => p.id === r.id));
  if (already) fail(`${already.name} already reviews every PR on this board, so nothing changed`);
  const { source, itemFile, item } = await loadItem(site, key);
  const before = item.extra_reviewers || [];
  const after = [...new Set([...before.filter((id) => !drop.some((r) => r.id === id)), ...add.map((r) => r.id)])];
  const added = list.filter((r) => after.includes(r.id) && !before.includes(r.id));
  const removed = list.filter((r) => before.includes(r.id) && !after.includes(r.id));
  if (!added.length && !removed.length) return null;
  keep(item, after);
  await writeJSON(source.file, itemFile);
  for (const r of removed) await line(site, key, 'reviewer-removed', r, { who, sendId });
  for (const r of add.filter((r) => added.includes(r))) await line(site, key, 'reviewer-added', r, { who, sendId });
  return { added: added.map((r) => r.name), removed: removed.map((r) => r.name) };
}

// Takes a reviewer {id, name} leaving the hub's list off every card that carries them, each with the owner's line. A card in
// the Done archive keeps the id, which names nobody once the list has dropped it.
export async function dropFromCards(site, reviewer) {
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    const items = (itemFile?.items || []).filter((it) => it.extra_reviewers?.includes(reviewer.id));
    if (!items.length) continue;
    for (const item of items) keep(item, item.extra_reviewers.filter((id) => id !== reviewer.id));
    await writeJSON(source.file, itemFile);
    for (const item of items) await line(site, `${source.slug}/${item.id}`, 'reviewer-removed', reviewer, { who: 'love' });
  }
}
