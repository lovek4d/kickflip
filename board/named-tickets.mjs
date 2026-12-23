// The tickets a board's tasks already name, so the issue pull files each issue once.
import path from 'node:path';
import { itemSources, readJSON } from './files.mjs';
import { fail } from './checks.mjs';
import { archiveFile } from './cards.mjs';

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md):
// an issue named only in a file that couldn't be read would look new and be filed again, so a read that fails is refused.
const refuse = (file, e) => fail(`${path.basename(file)} can't be read, so the issues tasks already name aren't known: ${e.message}`);

// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
// The tickets a task on the board names, in any lane, its Done archive included: each stored ticket and #n for a
// GH-<n> id. → a Set
export async function namedTickets(site) {
  const named = new Set();
  const add = (item) => {
    if (item?.ticket) named.add(String(item.ticket));
    const n = /^GH-([1-9]\d*)$/.exec(String(item?.id ?? ''))?.[1];
    if (n) named.add(`#${n}`);
  };
  for (const entry of await itemSources(site, refuse)) for (const item of (await readJSON(entry.file, {}, refuse)).items || []) add(item);
  for (const entry of (await readJSON(archiveFile(site), {}, refuse)).cards || []) add(entry.item);
  return named;
}
