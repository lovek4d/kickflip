// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
// What GET /api/done picks from the Done archive's entries (cards.mjs readArchive), before server.mjs builds their cards.
import { archiveRank } from './cards.mjs';
import { DONE_KEPT, itemRefs, refsIn } from './domain.mjs';

// The entries holding every word, any case, in their title, as the page shows it (refs: domain.mjs itemRefs) or as
// stored, or in their key, id or ticket: the board search's match (public/ui-cards.js cardMatches) over what an entry
// holds. No words keeps every entry.
export const archiveMatching = (entries, words, refs = new Map()) => (!words.length ? entries : entries.filter((a) => {
  const title = a.item?.title ?? '';
  const hay = [refsIn(title, refs, a.file), title, a.key, a.item?.id, a.item?.ticket].filter(Boolean).join('\n').toLowerCase();
  return words.every((w) => hay.includes(w));
}));

// The entries a GET /api/done answers with, as {picked, left}: key= picks that one entry, or none, for a link to it
// (docs/adr/2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md); else the next
// DONE_KEPT entries older than the before= cursor holding every word of q, and how many more are left past them.
// built: the built board, whose cards' refs its titles show.
export function archivePage(entries, params, built) {
  const key = params.get('key');
  if (key !== null) return { picked: entries.filter((a) => a.key === key), left: 0 };
  const before = String(params.get('before') || '');
  const words = String(params.get('q') || '').toLowerCase().split(/\s+/).filter(Boolean);
  const older = archiveMatching(entries, words, itemRefs(built.items, built.offBoard)).filter((a) => !before || archiveRank(a) < before);
  return { picked: older.slice(0, DONE_KEPT), left: Math.max(0, older.length - DONE_KEPT) };
}
