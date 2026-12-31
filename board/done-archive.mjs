// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
// The Done archive's cards (cards.mjs readArchive): one read where it lies, one put back on the board, and what
// GET /api/done picks, before server.mjs builds their cards.
import { existsSync } from 'node:fs';
import { appendRecord, archiveFile, archiveRank, archiveWrite, editAskLinks, loadItemFile, parseKey, readArchive, writeArchive } from './cards.mjs';
import { causeNow } from './cause.mjs';
import { fail } from './checks.mjs';
import { DONE_KEPT, itemRefs, refsIn } from './domain.mjs';
import { editOwner } from './edit-item.mjs';
import { editJSON, itemSources, readJSON } from './files.mjs';

// [A read finds an archived task where it lies](../docs/adr/2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md)
// The card at key as cards.mjs loadToChange gives it, from its item file or else the archive, for what only reads it: it
// moves nothing. source and itemFile are its item file's either way.
/** @param {any} site @param {string} key */
export async function readItem(site, key) {
  const { file: slug, id } = parseKey(key);
  const loaded = await loadItemFile(site, slug);
  const item = loaded.itemFile.items.find((it) => it.id === id)
    ?? (site ? (await readArchive(site)).find((a) => a.key === key)?.item : undefined) ?? fail(`item file "${slug}" has no item "${id}"`);
  return { ...loaded, item };
}

// Each item file of the board with every task of it, archived ones too, by id: a task in neither place is gone from the
// board. The archive is read on both sides of the item files, so a task moving between them is never read as gone. items
// is null for a file that holds no item list, where nothing says which tasks are gone.
/** @param {any} site @returns {Promise<{source: {slug: string, dir: string, file: string}, items: Map<string, any> | null}[]>} */
export async function allTasks(site) {
  const before = await readArchive(site);
  const files = [];
  for (const source of await itemSources(site)) files.push({ source, items: (await readJSON(source.file, null))?.items });
  const archived = [...before, ...await readArchive(site)];
  return files.map(({ source, items }) => ({
    source,
    items: Array.isArray(items) ? new Map([...archived.filter((a) => a.file === source.slug).map((a) => a.item), ...items].map((it) => [it.id, it])) : null,
  }));
}

// Puts archived card key back in its item file, with its questions, for what changes it, and records on its thread what
// that was (cause.mjs) and who acted. → whether it was archived
/** @param {any} site @param {string} key */
export async function restoreArchived(site, key) {
  if (!site || !existsSync(archiveFile(site))) return false;
  const entry = await archiveWrite(site, () => putBack(site, key));
  if (!entry) return false;
  const inputs = { archived_at: entry.archived_at, closed_at: entry.closed_at };
  await appendRecord(site, key, { call: 'archive-restore', result: 'back on the board', reason: `Brought by ${causeNow() ?? 'nothing that names itself'}.`, inputs }, { once: false });
  return true;
}

// Run under archiveWrite. → the entry it put back, or null
async function putBack(site, key) {
  const entry = (await readArchive(site)).find((a) => a.key === key);
  const source = entry && (await itemSources(site)).find((s) => s.slug === entry.file);
  const placed = source && await editJSON(source.file, ({ items }) => {
    if (!Array.isArray(items)) return false;
    if (!items.some((it) => it.id === entry.item.id)) items.push(entry.item);
    return true;
  });
  if (!placed) return null;
  if (entry.questions?.length) await editOwner(site, ({ items }) => { items.push(...entry.questions.filter((q) => !items.some((had) => had.id === q.id))); });
  if (entry.asks?.length) await editAskLinks(site, (links) => { for (const id of entry.asks) if (links[id] === key) delete links[id]; });
  await writeArchive(site, (cards) => cards.filter((a) => a.key !== key));
  return entry;
}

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
