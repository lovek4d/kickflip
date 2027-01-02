// What the sidebar and the hub's page read of whether each board hears its events, and its links to the hub.
import { linksOf, listenState, readJSON, resumeStateFile } from './boards.mjs';
import { loggedOutEpisodes, neverSignedIn } from './claude-login.mjs';
import { listenSince } from './home.mjs';
import { liveSessions } from './live.mjs';
import { routeRecord } from './routes.mjs';

const LINKS_TTL = 20_000;

// → a read of boards: a promise of {links, listens, heardSince, running}, each route's linksOf, listenState (boards.mjs)
// and home.mjs listenSince, and liveSessions' Map. A board's listen state is read on every call, since a session's watcher
// starts and exits underneath, and its links are kept for LINKS_TTL or until that state, which the events link follows,
// changes. ps answers for every board (one-check.mjs sharedPs).
export function boardLinksReader({ clock, ps, log }) {
  const kept = new Map(); // route → {at, listen, links}
  return async function boardLinks(boards) {
    const links = new Map();
    const listens = new Map();
    const heardSince = new Map();
    const running = await liveSessions({ ps });
    const wakes = readJSON(resumeStateFile(), {});
    const episodes = loggedOutEpisodes();
    const never = neverSignedIn();
    for (const b of boards) {
      try {
        const loggedOut = routeRecord(episodes, b.route);
        const listen = loggedOut || never ? 'logged-out' : await listenState(b, { running, wakes, ps });
        listens.set(b.route, listen);
        heardSince.set(b.route, listenSince(listen, { wake: routeRecord(wakes, b.route), loggedOut }));
        let c = kept.get(b.route);
        if (!c || c.listen !== listen || clock() - c.at >= LINKS_TTL) {
          c = { at: clock(), listen, links: linksOf(b, { listen }) };
          kept.set(b.route, c);
        }
        links.set(b.route, c.links);
      } catch (e) { log(`links of ${b.route} failed:`, e.message); links.set(b.route, []); }
    }
    return { links, listens, heardSince, running };
  };
}
