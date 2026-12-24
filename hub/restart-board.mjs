// Restart on a board's row of the Hub page (docs/adr/2026-11-02-1736-a-board-restarts-from-its-row-on-the-hub-page.md).
import { listBoards, readManifest, withManifestLock, writeManifest } from './boards.mjs';
import { routeRecord, validRoute } from './routes.mjs';
import { clearOutage, sessionOf, stopSession, withSessionLock } from './sessions.mjs';

const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

// Whether the Hub page offers Restart for a site: a board whose server the hub runs from its `cmd`.
export const restartable = (site) => Boolean(Array.isArray(site?.cmd) && site.cmd.length && site.port);

const STARTING_LIMIT = 120_000;
const POLL = 1000;

// The hub's POST /_hub/restart-board: → [status, body]. read() is the request's body, restarting the routes under way,
// which the session wake waits out, and sessionCheck.running the check under way, let finish first.
export async function answerRestart(read, { restarting, sessionCheck, stream, log, serverUp, portUp }) {
  let route;
  try {
    route = (await read()).route;
    if (restarting.has(route)) return [409, { error: 'That board is already restarting.' }];
    restarting.add(route);
    try {
      await sessionCheck.running;
      const result = await restartBoard(route, { serverUp, portUp, onStarting: (title) => log(`restart /${route}: ${title}’s server is still starting`) });
      log(`restarted /${route}: server answers; its orchestrator starts when a wait needs one`);
      return [200, result];
    } finally {
      restarting.delete(route);
      stream.refresh();
    }
  } catch (e) {
    if (route) log(`restart /${route} failed: ${e.message}`);
    return [e.status || 400, { error: e.message }];
  }
}

// Under the board's session lock: stops its recorded session, ends its outage record (sessions.mjs clearOutage), sets
// its manifest entry's restart_at as `kickflip restart` does, so the hub restarts its server (hub.mjs keyOf), and waits for serverUp(route) (→ whether the new server answered). The start
// flow starts its orchestrator once a wait needs one
// (docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md). A server that hasn't answered
// by then is still starting: portUp(port) is polled (every POLL ms by sleep, counted by now, onStarting(title) said
// once) for STARTING_LIMIT ms, and only a port that stays silent past that is reported.
// → {route, title: as the Hub page's row names the board}
/** @param {string} route @param {any} [options] */
export async function restartBoard(route, { serverUp, portUp, live, stop, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onStarting } = {}) {
  if (!validRoute(route)) refuse('Choose a board route.');
  return withSessionLock(route, async () => {
    const manifest = readManifest();
    const board = listBoards(manifest).find((b) => b.route === route);
    if (!board) refuse('That board is not open.', 404);
    const site = routeRecord(manifest.sites, route);
    const title = site.title || route;
    if (!restartable(site)) refuse(`${title} has no server the hub runs.`, 409);
    const shared = site.owner?.session ? listBoards(manifest).filter((other) => other.route !== route && other.owner?.session === site.owner.session) : [];
    if (shared.length) refuse(`This session is also recorded by ${shared.map((other) => `${other.title} (/${other.route})`).join(', ')}; restart refused.`, 409);
    await stopSession(sessionOf(manifest, route), { live, stop });
    clearOutage(route);
    await withManifestLock(async () => {
      const m = readManifest();
      const current = routeRecord(m.sites, route);
      if (!current) refuse('That board is not open.', 404);
      current.restart_at = Date.now();
      await writeManifest(m);
    });
    const answered = await serverUp(route);
    if (!answered) {
      onStarting?.(title);
      const deadline = now() + STARTING_LIMIT;
      let up = false;
      while (!(up = await portUp(site.port)) && now() < deadline) await sleep(POLL);
      if (!up) refuse(`${title}’s server is still starting after 2 minutes. See kickflip logs ${route}.`, 504);
    }
    return { route, title };
  });
}
