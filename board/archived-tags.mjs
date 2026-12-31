// docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md
// The board's archived tags, data/tags.json {archived: [names]}: tags the Tags search no longer offers, still on their cards.
// Names match whatever their case; a tag no card carries can be archived too.
import path from 'node:path';
import { sameTag, tagName } from './cards.mjs';
import { editJSON, readJSON } from './files.mjs';

const tagsFile = (site) => path.join(site, 'data', 'tags.json');
export const readArchivedTags = async (site) => (await readJSON(tagsFile(site), { archived: [] })).archived || [];
// Archives tag name (archived true) or restores it. → true, or false when it already was so.
export function archiveTag(site, name, archived) {
  const tag = tagName(name);
  return editJSON(tagsFile(site), (file) => {
    const before = file.archived || [];
    if (before.some((t) => sameTag(t, tag)) === archived) return false;
    file.archived = archived ? [...before, tag] : before.filter((t) => !sameTag(t, tag));
    return true;
  });
}
