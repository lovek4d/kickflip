// [A red line per hub fault tops every board](../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
// [The hub writes each fault line's words](../docs/adr/2026-12-21-2340-the-hub-writes-each-fault-lines-words.md)
// The faults that stand now and push nothing, read from what the hub stored of each. The sidebar's data carries them to
// every page, each with its line's words and tap, and each board draws one line per fault (board/public/ui-hub.js
// faultLines), red, or orange for one with warn: an integration that is on and not ready
// ([Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md)).
import { deafStateFile, readJSON, resumeStateFile } from './boards.mjs';
import { neverSignedIn } from './claude-login.mjs';
import { mainCIFile } from './main-ci.mjs';
import { routeRecord } from './routes.mjs';
import { slackOn, slackStatus } from './slack.mjs';
import { SLACK_UNREACHABLE } from './slack-connector.mjs';

// The claude.ai Slack server answers not-found while it is still connecting, so only an outage this long is a fault.
const SLACK_DOWN_MS = 10 * 60_000;

// A board's line taps through to the board.
const openBoard = (route, title) => ({ label: `Open ${title}`, href: `/${encodeURIComponent(route)}/` });

// sites: home.mjs sidebarSites' rows. heardSince: when each board's listen state began (a Map by route; hub.mjs
// boardLinks). servers: the routes whose server the hub restarted and that still doesn't answer (hub.mjs watchHung).
// → the faults, a logged-out Claude first, which stands for its boards' own not listening, then the boards'. Each has
// words: {head, says, tap: {label, href, out?: opens outside the hub}}, plain text the page draws whatever the kind; the
// page counts how long from since, on a fault that has one. exit: true marks one about the orchestrator, which its
// board's Exit ends; no other fault carries it.
//   {kind: 'login', boards, since}   boards: the title of every board it stopped; since is null
//                                     while Claude has never been signed in, which is no outage
//   {kind: 'down', route, title, since}   its server isn't running
//   {kind: 'server', route, title}
//   {kind: 'orchestrator', route, title, restarted, error, exit}   its start failed (error) or never listened; restarted, the
//                                          hub first stopped a session that wasn't listening
//   {kind: 'context', route, title, since, exit}   it stopped listening with its context full
//   {kind: 'listening', route, title, since, exit}   an event has waited since then
//   {kind: 'main', repo, branch, workflow, failure, url}   failure: the run's first failing test, or null
//   {kind: 'slack', why, warn: true}   last, so the orange line sits under the red ones; only while Slack is on
/** @param {{sites: {route: string, title: string, board: boolean, state: string, since: string | null, listen?: string}[], heardSince: Map<string, string | null>, servers: string[], now: number}} state */
export function hubFaults({ sites, heardSince, servers, now }) {
  const wakes = readJSON(resumeStateFile(), {});
  const deaf = readJSON(deafStateFile(), {});
  const boards = sites.filter((s) => s.board);
  /** @type {{kind: string, words: {head: string, says: string, tap: {label: string, href: string, out?: boolean}}, [field: string]: any}[]} */
  const faults = [];
  const loggedOut = boards.filter((s) => s.listen === 'logged-out');
  if (loggedOut.length) {
    const titles = loggedOut.map((s) => s.title);
    faults.push({ kind: 'login', boards: titles, since: loggedOut.map((s) => heardSince.get(s.route)).filter(Boolean).sort()[0] ?? null,
      words: neverSignedIn() ? { head: 'Claude isn’t signed in yet', says: `nothing runs on ${titles.join(', ')} until you sign in`, tap: { label: 'Sign in', href: '/_hub/' } }
        : { head: 'Claude is logged out', says: `it does nothing on ${titles.join(', ')}`, tap: { label: 'Reauth', href: '/_hub/' } } });
  }
  for (const { route, title, state, since, listen } of boards) {
    const tap = openBoard(route, title);
    if (state === 'down') faults.push({ kind: 'down', route, title, since, words: { head: `${title} is down`, says: 'its server isn’t running', tap } });
    else if (servers.includes(route)) faults.push({ kind: 'server', route, title, words: { head: `${title}’s server didn’t come back`, says: 'the hub restarted it and it still doesn’t answer', tap } });
    if (listen !== 'deaf' && listen !== 'full') continue;
    const wake = routeRecord(wakes, route);
    const waited = routeRecord(deaf, route);
    if (wake?.lost_at) {
      const restarted = Boolean(wake.restarted);
      const error = wake.error ?? null;
      const says = error ? `the hub couldn’t ${restarted ? 'restart' : 'start'} it: ${error}` : `the hub ${restarted ? 'restarted' : 'started'} it and it still isn’t listening`;
      faults.push({ kind: 'orchestrator', route, title, restarted, error, exit: true, words: { head: `${title}’s orchestrator didn’t come back`, says, tap } });
    } else if (listen === 'full') faults.push({ kind: 'context', route, title, since: heardSince.get(route) ?? null, exit: true, words: { head: `${title}’s context is full`, says: 'its orchestrator stopped listening', tap } });
    else if (waited) faults.push({ kind: 'listening', route, title, since: waited.since, exit: true, words: { head: `${title} isn’t listening`, says: 'an event has waited', tap } });
  }
  for (const { repo, branch, workflow, failure, url } of Object.values(readJSON(mainCIFile(), {}))) {
    faults.push({ kind: 'main', repo, branch, workflow, failure, url, words: { head: `${repo.split('/').at(-1)}’s ${branch} failed its ${workflow} run`,
      says: failure ? `first failing test: ${failure}` : 'its log names no failing test', tap: { label: 'Open run', href: url, out: true } } });
  }
  const slack = slackStatus();
  if (slackOn() && slack.down_since && now - Date.parse(slack.down_since) >= SLACK_DOWN_MS) {
    const why = SLACK_UNREACHABLE[slack.error] || slack.error;
    faults.push({ kind: 'slack', why, warn: true, words: { head: 'Slack is not ready', says: `Slack sends and reads wait until Claude’s connector answers: ${why}`, tap: { label: 'Open settings', href: '/_hub/#slack' } } });
  }
  return faults;
}
