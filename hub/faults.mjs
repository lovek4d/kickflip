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

// sites: home.mjs sidebarSites' rows. heardSince: when each board's listen state began (a Map by route; hub.mjs
// boardLinks). servers: the routes whose server the hub restarted and that still doesn't answer (hub.mjs watchHung).
// → the faults, a logged-out Claude first, which stands for its boards' own not listening, then the boards':
//   {kind: 'login', boards, since}   boards: the title of every board it stopped
//   {kind: 'down', route, title, since}   its server isn't running
//   {kind: 'server', route, title}
//   {kind: 'orchestrator', route, title, restarted, error}   its start failed (error) or never listened; restarted, the
//                                          hub first stopped a session that wasn't listening
//   {kind: 'context', route, title, since}   it stopped listening with its context full
//   {kind: 'listening', route, title, since}   an event has waited since then
//   {kind: 'main', repo, branch, workflow, failure, url}   failure: the run's first failing test, or null
//   {kind: 'slack', why}
/** @param {{sites: {route: string, title: string, board: boolean, state: string, since: string | null, listen?: string}[], heardSince: Map<string, string | null>, servers: string[], now: number}} state */
export function hubFaults({ sites, heardSince, servers, now }) {
  const wakes = readJSON(resumeStateFile(), {});
  const deaf = readJSON(deafStateFile(), {});
  const boards = sites.filter((s) => s.board);
  /** @type {{kind: string, [field: string]: any}[]} */
  const faults = [];
  const loggedOut = boards.filter((s) => s.listen === 'logged-out');
  if (loggedOut.length) faults.push({ kind: 'login', boards: loggedOut.map((s) => s.title), since: loggedOut.map((s) => heardSince.get(s.route)).filter(Boolean).sort()[0] ?? null });
  for (const { route, title, state, since, listen } of boards) {
    if (state === 'down') faults.push({ kind: 'down', route, title, since });
    else if (servers.includes(route)) faults.push({ kind: 'server', route, title });
    if (listen !== 'deaf' && listen !== 'full') continue;
    const wake = routeRecord(wakes, route);
    const waited = routeRecord(deaf, route);
    if (wake?.lost_at) faults.push({ kind: 'orchestrator', route, title, restarted: Boolean(wake.restarted), error: wake.error ?? null });
    else if (listen === 'full') faults.push({ kind: 'context', route, title, since: heardSince.get(route) ?? null });
    else if (waited) faults.push({ kind: 'listening', route, title, since: waited.since });
  }
  for (const { repo, branch, workflow, failure, url } of Object.values(readJSON(mainCIFile(), {}))) faults.push({ kind: 'main', repo, branch, workflow, failure, url });
  const slack = slackStatus();
  if (slack.down_since && now - Date.parse(slack.down_since) >= SLACK_DOWN_MS) faults.push({ kind: 'slack', why: SLACK_UNREACHABLE[slack.error] || slack.error });
  return faults;
}
