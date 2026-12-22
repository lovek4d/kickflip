// One edit of a stored task, read and written under its item file's lock.
import { loadItem, parseKey } from './cards.mjs';
import { editJSON } from './files.mjs';

/** @typedef {import('./stored.d.ts').Item} Item */

// edit(item) changes the item at key as the file holds it now. → edit's answer
/** @param {string} site @param {string} key @param {(item: any) => any} edit */
export async function editItem(site, key, edit) {
  const { source } = await loadItem(site, key);
  const { id } = parseKey(key);
  return editJSON(source.file, (itemFile) => edit(itemFile.items.find((it) => it.id === id)));
}
