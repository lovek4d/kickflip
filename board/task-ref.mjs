// [Another board's task is always drawn from a stored ref](../docs/adr/2026-12-24-2040-another-boards-task-is-always-drawn-from-a-stored-ref.md)
// The stored ref of a task on one of this hub's boards (shared/refs.mjs TASK): made here, and readied here for the page.
import path from 'node:path';
import { readJSON, readManifest, samePath } from '../hub/boards.mjs';
import { currentRoute, routeRecord } from '../hub/routes.mjs';
import { TASK, longForm, refUrl } from '../shared/refs.mjs';

// The title of the board at site, its route while it has none.
export const boardTitle = (site) => readJSON(path.join(site, 'board.json'), {}).title || path.basename(site);
// Task key of the board at site, which goes by ref there.
export const taskRef = (site, key, ref) => ({ type: TASK, route: path.basename(site), key, ref, board: boardTitle(site) });

// Whose an entry of a line of the host's is ({card, site, key, board}: turn-line.mjs, land-queue.mjs), as the board at
// home says it: its card's name on its own board and for an entry that is no task's, else the task's ref. No home is
// outside every board. An entry written before entries kept their board's title goes by its card.
/** @param {{card: string, site?: any, key?: any, board?: string}} entry @param {any} [home] */
export const whose = ({ card, site, key, board }, home) => (!site || !key || !board || (home && samePath(home, site)) ? card
  : { type: TASK, route: path.basename(site), key, ref: card, board });

// A task's ref with what the page draws of it: shown, its words, and url, where it opens, null when its board is gone.
export const drawnRef = (ref, gone = false) => ({ ...ref, shown: longForm(ref), url: gone ? null : refUrl(ref) });

// How the board at site draws what its files store of other boards' tasks, by the hub's boards now: a renamed board's
// task opens at its route now, a gone board's nowhere.
export function tasksDrawn(site) {
  const { sites } = readManifest();
  const here = path.basename(site);
  const placeOf = (route) => { const now = currentRoute(route); return { route: now, gone: !routeRecord(sites, now) }; };
  const ref = (r) => {
    if (r?.type !== TASK) return r;
    const { route, gone } = placeOf(r.route);
    // One that names a task of this board, as its own page names it.
    return route === here ? { ...r, route, here: true } : drawnRef({ ...r, route }, gone);
  };
  return {
    ref,
    // A thread line as stored, itself when it names no task.
    line: (m) => (m.refs?.some((r) => r?.type === TASK) ? { ...m, refs: m.refs.map(ref) } : m),
    // An event as stored, its from the board, and maybe the task, that sent it.
    event: (e) => (typeof e.data?.from?.route === 'string' ? { ...e, data: { ...e.data, from: { ...e.data.from, ...placeOf(e.data.from.route) } } } : e),
  };
}
