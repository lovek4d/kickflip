// The links between a board's tasks, whichever of the two stores each. Lines are posted in threads from what these find, so
// a file that can't be read stops them: a link in it would read as gone, or as new once it can be read.
import { itemSources, readJSON } from './files.mjs';
import { depCards, depKey } from './cards.mjs';
import { sureRead } from '../shared/sure-read.mjs';

const UNKNOWN = "the task's links aren't known";

// The cards card key is linked with, whichever card stores the link: its Parent and children, its Related to, and the
// tasks it waits on or blocks.
export const linkedWith = (site, key) => sureRead(UNKNOWN, async () => {
  const linked = new Set();
  for (const entry of await itemSources(site)) {
    for (const it of (await readJSON(entry.file, null))?.items || []) {
      const own = `${entry.slug}/${it.id}`;
      const out = [...[it.parent, ...it.related || []].filter(Boolean).map((r) => depKey(entry.slug, r)), ...depCards(entry.slug, it.deps)];
      if (own === key) out.forEach((k) => linked.add(k));
      else if (out.includes(key)) linked.add(own);
    }
  }
  return linked;
});

// docs/adr/2026-11-06-1130-linking-two-cards-posts-a-keyed-line-in-both-threads.md
// The links card key has, whichever card stores them: the cards it is Related to and its Parent (keys).
export const linksOf = (site, key) => sureRead(UNKNOWN, async () => {
  const related = new Set();
  let parent = null;
  for (const entry of await itemSources(site)) {
    for (const it of (await readJSON(entry.file, null))?.items || []) {
      const own = `${entry.slug}/${it.id}`;
      const stored = (it.related || []).map((r) => depKey(entry.slug, r));
      if (own === key) { stored.forEach((r) => related.add(r)); if (it.parent) parent = depKey(entry.slug, it.parent); }
      else if (stored.includes(key)) related.add(own);
    }
  }
  return { related, parent };
});
