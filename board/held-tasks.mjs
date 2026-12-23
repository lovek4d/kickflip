// What a board's tasks hold, for a decision that writes from it.
// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
import { itemSources, readJSON } from './files.mjs';
import { readArchive } from './cards.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// Every item file and the Done archive, read whole or not at all: a file that can't be read is refused with so, what then
// isn't known or done. → {files: [{slug, dir, file, itemFile}], archived: [{key, item, …}]}
export const heldTasks = (site, so) => sureRead(so, async () => ({
  files: await Promise.all((await itemSources(site)).map(async (source) => ({ ...source, itemFile: await readJSON(source.file, {}) }))),
  archived: site ? await readArchive(site) : [],
}));
