// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
// Exit in a board's Orchestrator panel, and `kickflip join`'s restart of a board's session.
import { listBoards, markStart, readManifest, watchedCursors, withManifestLock, writeManifest } from './boards.mjs';
import { routeRecord, validRoute } from './routes.mjs';
import { clearOutage, sessionOf, settlePending, stopSession, withSessionLock } from './sessions.mjs';
import { tellBoard } from '../board/files.mjs';

const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

// The hub's POST /_hub/exit-orchestrator: → [status, body]. read() is the request's body, busyRoutes the routes an exit
// or a rename is under way on, which the session wake waits out, and sessionCheck.running the check under way, let
// finish first.
export async function answerExit(read, { busyRoutes, sessionCheck, stream, log }) {
  let route;
  try {
    route = (await read()).route;
    if (busyRoutes.has(route)) return [409, { error: 'Its orchestrator is already exiting, or the board is being renamed.' }];
    busyRoutes.add(route);
    try {
      await sessionCheck.running;
      const result = await exitOrchestrator(route);
      log(`exited /${route}'s orchestrator; the next wait starts a new one`);
      return [200, result];
    } finally {
      busyRoutes.delete(route);
      stream.refresh();
    }
  } catch (e) {
    if (route) log(`exit of /${route}'s orchestrator failed: ${e.message}`);
    return [e.status || 400, { error: e.message }];
  }
}

// Under the board's session lock: stops its recorded session, or a start's still pending (settlePending), takes it off the board's record, ends its outage record
// (sessions.mjs clearOutage) and tells the board, whose server runs on, so its open pages redraw. With no session
// recorded, the start flow starts a new one once a wait needs it, from the start mark (boards.mjs markStart): what the
// stopped session hadn't heard, and every line since the exit began
// ([A restart always starts a new session](../docs/adr/2026-12-24-1302-a-restart-always-starts-a-new-session.md),
// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md).
// → {route}
/** @param {string} route @param {any} [options] */
export async function exitOrchestrator(route, { live, stop, run } = {}) {
  if (!validRoute(route)) refuse('Choose a board route.');
  return withSessionLock(route, async () => {
    await settlePending(route, { live, run });
    const manifest = readManifest();
    const board = listBoards(manifest).find((b) => b.route === route);
    if (!board) refuse('That board is not open.', 404);
    const session = routeRecord(manifest.sites, route).owner?.session;
    const shared = session ? listBoards(manifest).filter((other) => other.route !== route && other.owner?.session === session) : [];
    if (shared.length) refuse(`This session is also recorded by ${shared.map((other) => `${other.title} (/${other.route})`).join(', ')}; exit refused.`, 409);
    const stopped = sessionOf(manifest, route);
    const mark = watchedCursors(board);
    await stopSession(stopped, { live, stop });
    clearOutage(route);
    if (stopped) {
      await withManifestLock(async () => {
        const m = readManifest();
        if (!routeRecord(m.sites, route)) refuse('That board is not open.', 404);
        markStart(board, { from: stopped.session, mark });
        forgetSession(m, route, stopped);
        await writeManifest(m);
      });
    }
    tellBoard(board.dir);
    return { route };
  });
}

// Takes the stopped session off route's records, keeping the folder the next one starts in: its site's owner, and its
// `starting` record, which stays beside the site until the board listens. A session that joined meanwhile stays.
function forgetSession(m, route, stopped) {
  const site = m.sites[route];
  if (!site.owner?.session || site.owner.session === stopped.session) site.owner = { repo: site.owner?.repo ?? stopped.repo };
  if (routeRecord(m.starting, route)?.session === stopped.session) delete m.starting[route];
}
