// The page a question's url or a thread's --link names: how a question's is stored, and that the board serves it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fail, PROTOTYPE_PAGE, VISUAL_PAGE } from './checks.mjs';
import { readPrototypes } from './prototypes.mjs';
import { boardAt } from '../hub/boards.mjs';
import { hubPath } from '../shared/tailnet.mjs';

// [An install's address is made when it is used](../docs/adr/2026-12-31-2359-an-installs-address-is-made-when-it-is-used.md)
// A question's url as it is stored: a full address of one of the hub's own pages loses its host, and one of this board's
// own prototype or visual pages reads as the board's pages do. Any other is as given.
export async function ownPage(site, url) {
  const own = await hubPath(url);
  if (own === url) return url;
  const route = boardAt(site)?.route;
  const page = own.startsWith(`/${route}/`) ? own.slice(route.length + 2) : '';
  return PROTOTYPE_PAGE.test(page) || VISUAL_PAGE.test(page) ? page : own;
}

// Refuses a thread --link or question url naming a visuals or prototype page the board server would 404: a visual's
// file must be in the site's public folder, a prototype's page a recorded prototype's or a hand-written file there.
// An http(s) link is not the board's to check.
export async function pageServed(site, link, name) {
  if (/^https?:/.test(link)) return;
  const page = link.replace(/[?#].*$/, '');
  const file = path.join(site, 'public', page);
  if (VISUAL_PAGE.test(page)) {
    if (!(await fs.stat(file).then((st) => st.isFile(), () => false))) fail(`${name} names ${page}, which the board does not serve: no file at ${file}; save the page there (board.mjs visual add places it)`);
  } else if (PROTOTYPE_PAGE.test(page)) {
    const topic = page.slice('prototype-'.length, -'.html'.length);
    if ((await readPrototypes(site)).some((p) => p.topic === topic) || (await fs.stat(file).then((st) => st.isFile(), () => false))) return;
    fail(`${name} names ${page}, which the board does not serve: no recorded prototype ${topic} and no file at ${file}`);
  }
}
