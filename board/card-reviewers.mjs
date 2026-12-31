// [A board's default reviewers join a task once, and can come off](../docs/adr/2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md)
// What changes a card's own reviewers (review.mjs): the owner's taps and item set, one leaving the hub's list, and the
// migration that fills the cards handed over before they kept their own.
import { readReviewerList, reviewerNamed } from '../shared/reviewer-list.mjs';
import { appendCommand } from './cards.mjs';
import { COMMANDS } from './domain.mjs';
import { editItem } from './edit-item.mjs';
import { editJSON, itemSources } from './files.mjs';
import { fillReviewers, keepReviewers, owesFill } from './review.mjs';
import { defaultReviewers } from './settings.mjs';
import { reviewerPart } from './task-parts.mjs';

const line = (site, key, command, { name }, by) => appendCommand(site, key, { ...by, command, text: `${COMMANDS[command]} ${name}` });

// The reviewers --reviewer adds to card key and --unreviewer takes off (comma lists of names, Slack member ids or GitHub
// logins, or the one id the owner's tap in the Reviewers row sends), each change an Added or Removed reviewer line in its
// thread from who, with the tap's sendId. → {added, removed} with the names changed, or null when nothing changed.
/** @param {string} site @param {string} key @param {{reviewer?: string, unreviewer?: string, who?: string, sendId?: string}} change */
export async function reviewItem(site, key, { reviewer, unreviewer, who = 'claude', sendId }) {
  const list = readReviewerList();
  const named = (words) => (words === undefined ? [] : String(words).split(',').map((w) => reviewerNamed(list, w.trim())));
  const add = named(reviewer);
  const drop = named(unreviewer);
  const defaults = await defaultReviewers(site);
  const { added, removed } = await editItem(site, key, (item) => {
    if (defaults && owesFill(item)) fillReviewers(item, defaults);
    const before = item.extra_reviewers || [];
    const after = [...new Set([...before.filter((id) => !drop.some((r) => r.id === id)), ...add.map((r) => r.id)])];
    keepReviewers(item, after);
    return { added: list.filter((r) => after.includes(r.id) && !before.includes(r.id)), removed: list.filter((r) => before.includes(r.id) && !after.includes(r.id)) };
  }, [...add, ...drop].map((r) => reviewerPart(r.id)));
  if (!added.length && !removed.length) return null;
  for (const r of removed) await line(site, key, 'reviewer-removed', r, { who, sendId });
  for (const r of add.filter((r) => added.includes(r))) await line(site, key, 'reviewer-added', r, { who, sendId });
  return { added: added.map((r) => r.name), removed: removed.map((r) => r.name) };
}

// edit(items) changes the items of each of the board's item files. → the keys it answers with the ids of
async function editEach(site, edit) {
  const keys = [];
  for (const { slug, file } of await itemSources(site)) {
    keys.push(...(await editJSON(file, (itemFile) => edit(itemFile.items || []).map((item) => `${slug}/${item.id}`))));
  }
  return keys;
}
const fillOpen = (items, defaults) => {
  const owing = defaults ? items.filter((it) => it.lane !== 'done' && owesFill(it)) : [];
  for (const item of owing) fillReviewers(item, defaults);
  return owing;
};

// Takes a reviewer {id, name} leaving the hub's list off every card that carries them, each with the owner's line. It runs
// while the board still picks them, so a card that only counts the picks loses them as one of its own. A card in the Done
// archive keeps the id, which names nobody once the list has dropped it.
export async function dropFromCards(site, reviewer) {
  const defaults = await defaultReviewers(site);
  const keys = await editEach(site, (items) => {
    fillOpen(items, defaults);
    const on = items.filter((it) => it.extra_reviewers?.includes(reviewer.id));
    for (const item of on) keepReviewers(item, item.extra_reviewers.filter((id) => id !== reviewer.id));
    return on;
  });
  for (const key of keys) await line(site, key, 'reviewer-removed', reviewer, { who: 'love' });
}

// The migration task-reviewers: each open card with a PR gets the board's picks as its own. → a line naming them
export async function fillTaskReviewers(site) {
  const defaults = await defaultReviewers(site);
  const keys = defaults ? await editEach(site, (items) => fillOpen(items, defaults)) : [];
  return keys.length ? [`stored the board's default reviewers on ${keys.join(', ')}`] : [];
}
