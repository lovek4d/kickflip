// The owner's Ready tap: it marks a task's draft PRs ready for review on GitHub
// ([One button says Ready on a draft, and Merge after](../docs/adr/2026-12-26-0530-one-button-says-ready-on-a-draft-and-merge-after.md)).
import { markReady } from '../hub/pr-report.mjs';
import { markedReady, prNames } from '../shared/card-prs.mjs';
import { blockWordsOf } from './block-words.mjs';
import { appendCommand, appendStatus, loadToChange, shownCard } from './cards.mjs';
import { fail } from './checks.mjs';
import { PR_STATE } from './domain.mjs';
import { editItem } from './edit-item.mjs';
import { itemSources, readJSON } from './files.mjs';
import { stillRuns } from './merge-card.mjs';
import { boardRepoOf } from './settings.mjs';

// The card's stored readying, {at, pid}, is there while process pid marks its drafts ready. A tap on a card with no
// draft left, or with its drafts being marked already, such as a resend, changes nothing. A block holds a draft as it
// holds a merge. → a function that marks them, its outcome a thread line, and never rejects, or null for nothing to do.
/** @param {string} site @param {string} key @param {{sendId?: string}} [opts] */
export async function tapReady(site, key, { sendId } = {}) {
  const card = await shownCard(site, key);
  const drafts = card.lane === 'done' ? [] : card.prs.filter((p) => p.status === PR_STATE.draft);
  if (!drafts.length) return null;
  const blocked = blockWordsOf(card);
  if (blocked) fail(`Not marked ready: blocked ${blocked}.`);
  const claimed = await editItem(site, key, (item) => {
    if (item.readying) return false;
    item.readying = { at: new Date().toISOString(), pid: process.pid };
    return true;
  });
  return claimed ? () => markDrafts(site, key, drafts, sendId).catch((e) => console.error(`Marking ${key} ready failed:`, e.message)) : null;
}

// Marks each draft, whatever GitHub answers for another. The card stores which ones it took, since the board reads its
// PRs from the hub's last check (card-prs.mjs ghOf).
async function markDrafts(site, key, drafts, sendId) {
  const at = new Date().toISOString();
  const marked = [], refused = [];
  const { itemFile } = await loadToChange(site, key);
  const repo = boardRepoOf(site, itemFile);
  try {
    for (const p of drafts) {
      try { await markReady({ repo: p.repo, pr: p.number }); marked.push(p); } catch (e) { refused.push({ p, e }); }
    }
    if (refused.length) {
      const said = (words) => refused.map(({ p, e }) => (drafts.length > 1 ? `${prNames([p], repo)} ${words(e)}` : words(e)));
      await appendStatus(site, key, 'ready-refused', { why: said((e) => e.message).join('; '), whole: said((e) => e.whole ?? e.message).join('\n') });
    } else await appendCommand(site, key, { who: 'love', command: 'pr-ready', sendId });
  } finally {
    await editItem(site, key, (item) => {
      delete item.readying;
      if (marked.length) item.prs = markedReady(item, marked, repo, at);
    });
  }
}

// Ends each marking of the board at site whose process is gone. A draft GitHub did take reads ready at the hub's next
// check.
/** @param {string} site */
export async function settleReadying(site) {
  for (const { slug, file } of await itemSources(site)) {
    const { items = [] } = await readJSON(file, {});
    for (const item of items.filter((it) => it.readying)) {
      if (await stillRuns(item.readying)) continue;
      const key = `${slug}/${item.id}`;
      await appendStatus(site, key, 'ready-refused', { why: 'the board stopped before GitHub answered' });
      await editItem(site, key, (it) => { delete it.readying; });
    }
  }
}
