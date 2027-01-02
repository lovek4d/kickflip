// The site list every board's sidebar shows, and what `/` opens (docs/adr/2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md):
// each site's one status ([The sidebar is one card per board](../docs/adr/2026-12-31-1640-the-sidebar-is-one-card-per-board.md)),
// the hub's health, and the board a first visit opens.
import { siteIcon } from './icons.mjs';
import { contextFull } from './usage.mjs';
import { JOIN_STATES } from '../board/page-enums.mjs';

const count = (n) => (Number.isInteger(n) && n > 0 ? n : 0);

// One site's GET /_claude/needs body as the hub keeps it, or null when it isn't the contract
// (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md). lanes, working, building, thinking, waking,
// waiting and orchestrator are optional, and so is when each but lanes and orchestrator began, how many things building,
// thinking, waking and waiting are about, which a board on older code leaves out, and heldBy, 'busy' or
// 'paused' while the busy host or a pause keeps something there from running. count is the site's Action needed: its own actionNeeded,
// which a board makes without its open questions (board/needs.mjs), or every item of a site that makes no such count.
export function readNeeds(body) {
  const { items, actionNeeded, working, summary, lanes, building, thinking, waking, waiting, orchestrator, workingSince, buildingSince, thinkingSince, wakingSince, waitingSince, buildingCount, thinkingCount, wakingCount, waitingCount, heldBy } = body || {};
  if (!Array.isArray(items)) return null;
  const kinds = [...new Set(items.map((i) => String(i?.kind || '').trim()).filter(Boolean))];
  const laneOk = lanes && typeof lanes === 'object' && ['review', 'progress', 'todo'].every((k) => lanes[k] === undefined || (Number.isInteger(lanes[k]) && lanes[k] >= 0));
  return {
    count: actionNeeded === undefined ? items.length : count(actionNeeded),
    working: count(working),
    summary: typeof summary === 'string' && summary.trim() ? summary.trim() : items.length ? `${items.length} waiting${kinds.length ? `: ${kinds.join(', ')}` : ''}` : '',
    lanes: laneOk ? { review: count(lanes.review), progress: count(lanes.progress), todo: count(lanes.todo) } : null,
    building: building === true, thinking: thinking === true, waking: waking === true, waiting: waiting === true,
    ...(typeof orchestrator === 'string' ? { orchestrator } : {}),
    ...(isTime(workingSince) ? { workingSince } : {}), ...(isTime(buildingSince) ? { buildingSince } : {}), ...(isTime(thinkingSince) ? { thinkingSince } : {}),
    ...(isTime(wakingSince) ? { wakingSince } : {}), ...(isTime(waitingSince) ? { waitingSince } : {}),
    ...(count(buildingCount) ? { buildingCount } : {}), ...(count(thinkingCount) ? { thinkingCount } : {}),
    ...(count(wakingCount) ? { wakingCount } : {}), ...(count(waitingCount) ? { waitingCount } : {}),
    ...(heldBy === 'busy' || heldBy === 'paused' ? { heldBy } : {}),
  };
}
const isTime = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));

// A row's status as {shape, colour, word, since?}, the shape and colour from board/public/ui-icon-text.js's enums, which
// draws them, and since the start its row counts from (docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md).
const status = (colour, word, from, shape = 'dot') => ({ shape, colour, word, ...(from ? { since: from } : {}) });
// A board's live status, which carries how many things it is about too: count, each an `of`, 'agent' or 'task'; neither
// with no count sent ([The hub stays at the sidebar's top](../docs/adr/2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md)).
const live = (colour, word, from, n, of) => ({ ...status(colour, word, from, 'pulse'), ...(n ? { count: n, of } : {}) });

// [Waking up is only an orchestrator that isn't running](../docs/adr/2026-12-22-1617-waking-up-is-only-an-orchestrator-that-isnt-running.md)
// A board's status from its readNeeds answer, null for a board that has never answered, and its site's state and since:
// down while its server is, else logged out or not listening while its
// orchestrator is (board/with-hub.mjs orchestratorState), else working while any agent runs
// on it, else thinking while anything on it reads thinking…, else waking up while anything on it does, else waiting
// while its running orchestrator has yet to take something up, else paused or asleep while its orchestrator is, each in
// the board menu's own colour and word, else idle.
/** @param {any} needs @param {{state?: string, since?: string | null}} [site] */
export function boardStatus(needs, { state, since } = {}) {
  if (state === 'down') return status('red', 'down', since);
  if (needs?.orchestrator === 'loggedout' || needs?.orchestrator === 'deaf') return joinStatus(needs.orchestrator);
  if (needs?.building) return live('orange', 'working', needs.buildingSince, needs.buildingCount, 'agent');
  if (needs?.thinking) return live('blue', 'thinking', needs.thinkingSince, needs.thinkingCount, 'task');
  if (needs?.waking) return live('grey', 'waking up', needs.wakingSince, needs.wakingCount, 'task');
  if (needs?.waiting) return live('grey', 'waiting', needs.waitingSince, needs.waitingCount, 'task');
  if (needs?.orchestrator === 'paused') return joinStatus('paused');
  if (needs?.orchestrator === 'asleep') return joinStatus('asleep');
  return status('grey', 'idle');
}
const joinStatus = (state) => status(JOIN_STATES[state].colour, JOIN_STATES[state].word.toLowerCase());

// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
// What a board is doing, which the logo's arrows show (board/public/ui-sidebar.js logoState): 'fault' while its server is
// down or its orchestrator isn't listening, else 'busy' or 'paused' while that keeps something from running, else
// 'working', 'thinking' or 'idle', by the fields its row's status reads. A stale answer is no live one: idle.
const FAULTS = ['deaf', 'full', 'logged-out'];
/** @param {any} needs @param {{state?: string, listen?: string}} site */
export function boardDoing(needs, { state, listen }) {
  if (state === 'down' || FAULTS.includes(listen)) return 'fault';
  if (!needs || needs.stale) return 'idle';
  return needs.heldBy ?? (needs.building ? 'working' : needs.thinking ? 'thinking' : 'idle');
}

// The most urgent thing a site that isn't a board is doing, or null when it is calm. state is the hub's process state;
// listen is a course page's 'asleep' or 'starting' while its session is down or coming back; lessons is its lesson count
// (new-course.mjs courseLessons), which reads green once there is one. since is when state began and heardSince when
// listen did, each null when nothing stored says.
/** @param {{ state?: string, since?: string | null, working?: number | boolean, workingSince?: string, building?: boolean, buildingSince?: string, listen?: string, heardSince?: string | null, lessons?: number, [more: string]: any }} [site] */
export function pageStatus({ state, since, working, workingSince, building, buildingSince, listen, heardSince, lessons } = {}) {
  if (state === 'down') return status('red', 'down', since);
  if (state === 'starting') return status('orange', 'starting', since);
  if (state === 'stopped') return status('grey', 'stopped', since);
  if (working) return status('orange', 'working', workingSince, 'pulse');
  if (listen === 'starting') return status('orange', 'starting', heardSince);
  if (listen === 'asleep') return status('grey', 'asleep');
  if (building) return status('orange', 'working', buildingSince);
  if (lessons) return status('green', `${lessons} lesson${lessons === 1 ? '' : 's'}`);
  return null;
}

// When a board's listening fault began (faults.mjs), from what the hub stored: its logged-out episode (logged-out.mjs) or
// its outage record in resume-state.json (sessions.mjs). null when neither has it, or when its listen state is no fault.
/** @param {string} listen @param {{wake?: any, loggedOut?: {since?: string}}} stored */
export function listenSince(listen, { wake, loggedOut }) {
  if (listen === 'logged-out') return loggedOut?.since ?? null;
  return listen === 'deaf' ? wake?.deaf_since ?? wake?.down_since ?? null : null;
}

// A card's one status as data, which board/public/ui-sidebar.js draws: {status, stale}, status boardStatus' or
// pageStatus' answer and stale whether it is a last answer kept; null when there is nothing to say. chips is for a page
// still on code from before the cards, which draws lane chips and throws on a row without the field.
export const statusLine = (status, stale) => (status ? { status, stale, chips: null } : null);

// A board's needs read against what was held: a good answer replaces the last and clears its misses; a failed one (null)
// keeps the last good answer, and counts a miss when the 15-second look read it. Two misses mark it stale.
// → {good, misses, needs: what the row shows}
export function holdNeeds(held, read, look) {
  const good = read || held?.good || null;
  const misses = read ? 0 : (held?.misses || 0) + (look ? 1 : 0);
  return { good, misses, needs: good && misses >= 2 ? { ...good, stale: true } : good };
}

// The sidebar's site rows, from hub.mjs status() rows, each site's readNeeds answer (a Map by route), the set of
// routes that are boards and each board's boards.mjs listenState (a Map by route); courses is a course page's 'asleep' or
// 'starting' by route, while its session is down or coming back (hub.mjs). icon is HTML that board/public/ui-sidebar.js
// places as given, and sub is statusLine's data, which it draws. created is when the site joined the hub, null when the manifest has no time, which ui-sidebar.js
// switchKeys orders by. ctx is the board's owner session's context reading {window, percent, at} (usage.mjs) with its
// tone (ctxTone), else null. heardSince: when each course's listen state began (a Map by route). listen is the logo's
// and the faults' (faults.mjs): 'full' for a board that stopped listening with its context full (usage.mjs contextFull).
// doing is a board's boardDoing, null for a page. since is when state began, null while the site is up. A board whose server is down keeps its last answer's count; a page's is dropped.
export function sidebarSites(rows, waiting, boards, listens = new Map(), contexts = new Map(), courses = new Map(), heardSince = new Map()) {
  return rows.map((r) => {
    const board = boards.has(r.route);
    const needs = board || r.state === 'up' ? waiting.get(r.route) ?? null : null;
    const heard = board ? listens.get(r.route) ?? 'listening' : courses.get(r.route);
    const reading = contexts.get(r.route) ?? null;
    const ctx = reading && { ...reading, tone: ctxTone(reading.window) };
    const listen = contextFull(heard, ctx) ? 'full' : heard;
    const status = board ? boardStatus(needs, r) : pageStatus({ ...needs, state: r.state, since: r.since, listen, heardSince: heardSince.get(r.route), lessons: r.lessons });
    return {
      route: r.route, title: r.title, board, state: r.state, since: r.since ?? null, count: needs?.count || 0,
      changedAt: r.changedAt || 0, created: r.created || null, icon: siteIcon(r.route, r), sub: statusLine(status, r.state !== 'down' && needs?.stale === true), listen, doing: board ? boardDoing(needs, { state: r.state, listen }) : null, ctx,
    };
  });
}

// The colour of a board's context chip, from the percent of the model's whole window it has used.
const ctxTone = (window) => (window > 90 ? 'danger' : window > 80 ? 'notice' : null);

// The board a device opens at `/` when it has no last board: the one with the most Action needed, the most
// recently changed among equals; null with no board, since `/` opens only a board.
export function startRoute(sites) {
  return sites.filter((s) => s.board).sort((a, b) => b.count - a.count || b.changedAt - a.changedAt || a.route.localeCompare(b.route))[0]?.route ?? null;
}

// The hub's health from the sites' process states and each board's linksOf states (a Map by route)
// (docs/adr/2026-11-03-0501-the-hub-reads-healthy-degraded-or-a-site-down.md): red only while a site is down, amber degraded
// while a board link reads broken, else healthy, which reads alone. A link still settling doesn't count
// (docs/adr/2026-10-29-1639-hub-links-turn-red-only-after-a-grace-period.md). The hub running older code is no health state: the
// New hub version banner is its only sign (docs/adr/2026-11-16-0600-older-code-reads-only-as-the-new-server-version-banner.md).
// The Hub page's Health reads word and detail; the sidebar's Hub row reads the word alone, and Host load names the failing
// links, by each site's title ([The Hub row is one word, and Host load says the rest](../docs/adr/2026-12-30-1812-the-hub-row-is-one-word-and-host-load-says-the-rest.md)).
export function hubHealth(sites, linksByRoute = new Map()) {
  const down = sites.filter((s) => s.state === 'down').length;
  const failing = sites.flatMap((s) => (linksByRoute.get(s.route) || []).filter((l) => l.state === 'broken').map((l) => ({ site: s.title, link: l.link })));
  const up = sites.filter((s) => s.state === 'up').length;
  const n = failing.length;
  return {
    tone: down ? 'down' : n ? 'wait' : 'ok',
    word: down ? 'down' : n ? 'degraded' : 'healthy',
    detail: down || n ? `${up} of ${sites.length} site${sites.length === 1 ? '' : 's'} up${n ? ` · ${n} link${n === 1 ? '' : 's'} failing` : ''}` : '',
    failing,
  };
}
