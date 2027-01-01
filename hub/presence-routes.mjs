// What the app's pages tell the hub as the owner uses them (hub.mjs serves them):
//   /_hub/presence    POST {route?, jank?} from a shell page's tap, key or scroll, at most once a minute: the owner is
//                     present, seeing route (presence.mjs ownerTracker); coming back from away runs a check at once. jank
//                     is the page's jumps, slow taps and freezes since its last one, kept by jank.mjs → 204
//   /_hub/jank        POST {jank} the ones left as the page hides, and a stuck page at once, which says nothing of the
//                     owner being here → 204
import { keepJank } from './jank.mjs';

// beat(route) records the owner's presence, readJSONBody is the hub's. → handle(req, res, p): answers one of the routes
// above and returns true, else false.
export function presenceRoutes({ beat, readJSONBody }) {
  return async function handle(req, res, p) {
    if (req.method !== 'POST' || (p !== '/_hub/presence' && p !== '/_hub/jank')) return false;
    const { route, jank } = await readJSONBody(req);
    if (p === '/_hub/presence') beat(typeof route === 'string' ? route : undefined);
    keepJank(jank);
    res.writeHead(204, { 'cache-control': 'no-store' });
    res.end();
    return true;
  };
}
