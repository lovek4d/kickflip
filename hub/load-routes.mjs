// Host load's routes (hub.mjs serves them; the sheet is board/public/sidebar.js openLoad):
//   /_hub/load.json    GET what a device keeps of the host's load: {at, load, cores, busy, memory, samples}
//                      (machine-load.mjs hostLoad), with ?since=<a sample's at> only the samples after it. No process is
//                      in it ([Host load comes with each minute's reading](../docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md))
//   /_hub/machine.json GET the same with the groups of processes loading this Mac (machineLoad), from one ps call
//   /_hub/machine/stop POST {pid} (application/json) ends a process that still looks orphaned and its children →
//                      {stopped}, 409 {error} for any other, 503 {error} when ps gave no answer (stopOrphan)
import { hostLoad, machineLoad, stopOrphan } from './machine-load.mjs';

// owners() → {builders, sessions}, whose processes machineLoad names. → handle(req, res, url, sendJSON): answers one of
// the routes above and returns true, else false.
export function loadRoutes({ owners, readJSONBody }) {
  const answer = async (req, url) => {
    const at = `${req.method} ${url.pathname}`;
    if (at === 'GET /_hub/load.json') return [200, await hostLoad({ since: url.searchParams.get('since') ?? '' })];
    if (at === 'GET /_hub/machine.json') return [200, await machineLoad(owners())];
    if (at === 'POST /_hub/machine/stop') {
      try { return [200, await stopOrphan(Number((await readJSONBody(req)).pid), owners())]; }
      catch (e) { return [e.status || 400, { error: e.message }]; }
    }
    return null;
  };
  return async (req, res, url, sendJSON) => {
    const answered = await answer(req, url);
    if (!answered) return false;
    sendJSON(...answered);
    return true;
  };
}
