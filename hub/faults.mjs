// [A red line per hub fault tops every board](../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
// The faults that stand now and push nothing, read from what the hub stored of each. The sidebar's data carries them to
// every page, and each board draws one red line per fault (board/public/ui-hub.js faultLines).
import { deafStateFile, readJSON, resumeStateFile } from './boards.mjs';
import { mainCIFile } from './main-ci.mjs';
import { routeRecord } from './routes.mjs';
import { slackStatus } from './slack.mjs';
import { SLACK_UNREACHABLE } from './slack-connector.mjs';

// The claude.ai Slack server answers not-found while it is still connecting, so only an outage this long is a fault.
const SLACK_DOWN_MS = 10 * 60_000;

// boards: boards.mjs listBoards. listens: each board's listen state (a Map by route; hub.mjs boardLinks), 'logged-out'
// included. servers: the routes whose server the hub restarted and that still doesn't answer (hub.mjs watchHung).
// → the faults, the boards' first:
//   {kind: 'server', route, title}
//   {kind: 'orchestrator', route, title, loggedOut, restarted, error}   its start failed (error) or never listened;
//                                          restarted, the hub first stopped a session that wasn't listening
//   {kind: 'listening', route, title, since, loggedOut}   an event has waited since then
//   {kind: 'main', repo, branch, workflow, failure, url}   failure: the run's first failing test, or null
//   {kind: 'slack', why}
/** @param {{boards: {route: string, title: string}[], listens: Map<string, string>, servers: string[], now: number}} state */
export function hubFaults({ boards, listens, servers, now }) {
  const wakes = readJSON(resumeStateFile(), {});
  const deaf = readJSON(deafStateFile(), {});
  /** @type {{kind: string, [field: string]: any}[]} */
  const faults = boards.flatMap(({ route, title }) => {
    /** @type {{kind: string, [field: string]: any}[]} */
    const found = servers.includes(route) ? [{ kind: 'server', route, title }] : [];
    const loggedOut = listens.get(route) === 'logged-out';
    if (!loggedOut && listens.get(route) !== 'deaf') return found;
    const wake = routeRecord(wakes, route);
    const waited = routeRecord(deaf, route);
    if (wake?.lost_at) found.push({ kind: 'orchestrator', route, title, loggedOut, restarted: Boolean(wake.restarted), error: wake.error ?? null });
    else if (waited) found.push({ kind: 'listening', route, title, since: waited.since, loggedOut });
    return found;
  });
  for (const { repo, branch, workflow, failure, url } of Object.values(readJSON(mainCIFile(), {}))) faults.push({ kind: 'main', repo, branch, workflow, failure, url });
  const slack = slackStatus();
  if (slack.down_since && now - Date.parse(slack.down_since) >= SLACK_DOWN_MS) faults.push({ kind: 'slack', why: SLACK_UNREACHABLE[slack.error] || slack.error });
  return faults;
}
