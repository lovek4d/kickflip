// A request for the hub's own pages (hub.mjs hubRoute). A change its page sends by itself until it is in runs once and
// never undoes a newer one (board/page-changes.mjs).
// [A stopping board takes no new work and has 15 seconds to finish](../docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md)
// From the stop on, a change is turned away before anything reads it (shared/restarting.mjs), and the page sends it again
// to the next hub. One already begun is tracked, so the stop waits for it.
import { hubTimes, pageChanges } from '../board/page-changes.mjs';
import { changes, refuseRestarting } from '../shared/restarting.mjs';
import { bodyOf, refuseMcp } from './forward.mjs';
import { savedByOwner } from './settings-saves.mjs';

// Taken while the hub stops: the restart button asks for what is under way, and the other two only record something,
// sent by a hook and a service worker that don't send again.
const TAKEN = new Set(['/_hub/restart-hub', '/_hub/permission-denied', '/_hub/push/report']);
/**@type {ReturnType<typeof pageChanges> | null} */
let kept = null;

// → run()'s promise, run as the path's actor (settings-saves.mjs savedByOwner), or one that resolves once the request is
// turned away.
/**
 * @param {any} req @param {any} res @param {URL} url
 * @param {{stopping: boolean, track: (work: Promise<any>) => Promise<any>}} hub
 * @param {() => Promise<any>} run
 */
export function ownPage(req, res, url, { stopping, track }, run) {
  const answer = () => {
    kept ??= pageChanges(hubTimes());
    return kept.take(req, res, () => Promise.resolve(savedByOwner(url, run)));
  };
  if (!changes(req)) return url.pathname.startsWith('/_hub/api/') ? answer() : Promise.resolve(run());
  if (!stopping || TAKEN.has(url.pathname)) return track(answer());
  return turnAway(req, res, url.pathname);
}

async function turnAway(req, res, asked) {
  // A Kill is one try: the next hub may have started a build since. A 4xx with its reason is a refusal, which a page
  // sends no more (board/public/ui.js refusedWhy).
  if (asked === '/_hub/kill') {
    res.writeHead(409, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'The hub is restarting, so nothing was killed. Kill it again if it still runs.' }));
    req.resume();
    return;
  }
  if (asked === '/_hub/mcp') {
    try { refuseMcp(res, await bodyOf(req)); return; } catch { /* not JSON: refused as any other */ }
  }
  refuseRestarting(req, res);
}
