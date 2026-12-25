// The edits (files.mjs editJSON) of a stored task, a run's record and the board's questions.
import { loadToChange, ownerFile, parseKey } from './cards.mjs';
import { fail } from './checks.mjs';
import { editJSON } from './files.mjs';

/** @typedef {import('./stored.d.ts').RunRecord} RunRecord */
/** @typedef {import('./stored.d.ts').OwnerFile} OwnerFile */

// edit(item) changes the item at key as the file holds it now; one that has left the file is refused. → edit's answer
/** @param {string} site @param {string} key @param {(item: any) => any} edit */
export async function editItem(site, key, edit) {
  const { source } = await loadToChange(site, key);
  const { id } = parseKey(key);
  return editJSON(source.file, (itemFile) => edit(itemFile.items.find((it) => it.id === id) || fail(`item file "${source.slug}" has no item "${id}"`)));
}

// edit(record) changes the run's record at file (runs.mjs builderFile), {} when it has none yet. → edit's answer
/** @param {string} file @param {(record: RunRecord) => any} edit */
export const editRecord = (file, edit) => editJSON(file, edit);

// edit(owner) changes the board's questions, data/owner.json, its topics and items lists there from the first. → edit's
// answer
/** @param {string} site @param {(owner: OwnerFile) => any} edit */
export const editOwner = (site, edit) => editJSON(ownerFile(site), (owner) => {
  owner.topics ??= [];
  owner.items ??= [];
  return edit(owner);
});
