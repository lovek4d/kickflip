// The site list every board's sidebar shows, and what `/` opens (docs/adr/2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md):
// each site's status word and lane chips (docs/adr/2026-10-29-1639-the-hub-home-shows-status-not-descriptions.md), the hub's
// health, and the board a first visit opens.
import { siteIcon } from './icons.mjs';
import { contextFull } from './usage.mjs';

const count = (n) => (Number.isInteger(n) && n > 0 ? n : 0);

// One site's GET /_claude/needs body as the hub keeps it, or null when it isn't the contract
// (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md). lanes and building are optional,
// and so are workingSince and buildingSince, when each began. count is the site's Action needed: its own actionNeeded,
// which a board makes without its open questions (board/needs.mjs), or every item of a site that makes no such count.
export function readNeeds(body) {
  const { items, actionNeeded, working, summary, lanes, building, workingSince, buildingSince } = body || {};
  if (!Array.isArray(items)) return null;
  const kinds = [...new Set(items.map((i) => String(i?.kind || '').trim()).filter(Boolean))];
  const laneOk = lanes && typeof lanes === 'object' && ['review', 'progress', 'todo'].every((k) => lanes[k] === undefined || (Number.isInteger(lanes[k]) && lanes[k] >= 0));
  return {
    count: actionNeeded === undefined ? items.length : count(actionNeeded),
    working: count(working),
    summary: typeof summary === 'string' && summary.trim() ? summary.trim() : items.length ? `${items.length} waiting${kinds.length ? `: ${kinds.join(', ')}` : ''}` : '',
    lanes: laneOk ? { review: count(lanes.review), progress: count(lanes.progress), todo: count(lanes.todo) } : null,
    building: building === true,
    ...(isTime(workingSince) ? { workingSince } : {}), ...(isTime(buildingSince) ? { buildingSince } : {}),
  };
}
const isTime = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));

// The most urgent thing a site is doing (Action needed is a red chip first in the lane chips, see statusLine), or null when it is calm. state is the hub's process state; listen is a board's
// boards.mjs listenState, or 'full' for a deaf board whose context is full (usage.mjs contextFull), and undefined for a
// site that isn't a board. lessons is a course page's lesson count (new-course.mjs courseLessons), which reads green
// once there is one. mainRed is the open fault of a failed run on the board's main (main-ci.mjs mainRedRoutes), else undefined.
// since is when state began and heardSince when listen did (listenSince), each null when nothing stored says.
// → {shape, colour, word, since?}, the shape and colour from board/public/ui-icon-text.js's enums, which draws them, and
// since the start its row counts from (docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md).
/** @param {{ state?: string, since?: string | null, working?: number | boolean, workingSince?: string, building?: boolean, buildingSince?: string, listen?: string, heardSince?: string | null, lessons?: number, mainRed?: { branch: string, workflow: string, failure: string | null, since?: string }, [more: string]: any }} [site] */
export function siteStatus({ state, since, working, workingSince, building, buildingSince, listen, heardSince, lessons, mainRed } = {}) {
  const status = (colour, word, from, shape = 'dot') => ({ shape, colour, word, ...(from ? { since: from } : {}) });
  if (state === 'down') return status('red', 'down', since);
  if (listen === 'logged-out') return status('red', 'logged out: tap Reauth on the hub page', heardSince);
  if (listen === 'full') return status('red', 'context full', heardSince);
  if (listen === 'deaf') return status('red', 'not listening', heardSince);
  if (mainRed) return status('red', `${mainRed.branch} failed ${mainRed.workflow}${mainRed.failure ? `: ${mainRed.failure}` : ''}`, mainRed.since);
  if (state === 'starting') return status('orange', 'starting', since);
  if (state === 'stopped') return status('grey', 'stopped', since);
  if (working) return status('orange', 'working', workingSince, 'pulse');
  if (listen === 'starting') return status('orange', 'starting', heardSince);
  if (listen === 'asleep') return status('grey', 'asleep');
  if (building) return status('orange', 'implementing', buildingSince);
  if (lessons) return status('green', `${lessons} lesson${lessons === 1 ? '' : 's'}`);
  return null;
}

// When a board's listenState began, from what the hub stored: its logged-out episode (logged-out.mjs), or its outage
// record in resume-state.json (sessions.mjs), a board no outage started being new, from when its session joined. null
// when neither has it.
/** @param {string} listen @param {{owner?: {since?: string}}} board @param {{wake?: any, loggedOut?: {since?: string}}} stored */
export function listenSince(listen, board, { wake, loggedOut }) {
  if (listen === 'logged-out') return loggedOut?.since ?? null;
  if (listen === 'deaf') return wake?.deaf_since ?? wake?.down_since ?? null;
  return listen === 'starting' ? wake?.started_at ?? board.owner?.since ?? null : null;
}

// A chip per lane but Done, in the board's order, each its count and the lane's own name in lowercase, which
// board/public/sidebar.css draws in the lane's colour. null when the site reports no lanes; [] when every lane is empty.
export function laneChips(lanes) {
  if (!lanes) return null;
  return [['review', 'in review'], ['progress', 'in progress'], ['todo', 'todo']]
    .filter(([k]) => lanes[k] > 0).map(([lane, word]) => ({ lane, text: `${lanes[lane]} ${word}` }));
}

// The row's sub line as data, which board/public/ui-sidebar.js draws: {status: siteStatus' answer or null, stale, chips},
// chips null when the site reports no lanes and [] when it has nothing open; null when there is nothing to say. needs is
// readNeeds' result or null; listen, lessons, mainRed, since and heardSince as siteStatus takes them.
/** @param {string} state @param {any} needs @param {string} [listen] @param {number} [lessons] @param {any} [mainRed] @param {{since?: string | null, heardSince?: string | null}} [began] */
export function statusLine(state, needs, listen, lessons, mainRed, { since, heardSince } = {}) {
  const status = siteStatus({ state, since, ...needs, listen, heardSince, lessons, mainRed });
  const lane = state === 'up' ? laneChips(needs?.lanes) : null;
  const chips = needs?.count ? [{ lane: 'action', text: `${needs.count} action needed` }, ...(lane || [])] : lane;
  if (!status && chips === null) return null;
  return { status, stale: needs?.stale === true, chips };
}

const NEEDS_STALE_MS = 15_000;
// A board's needs read against its last good answer: a failed read (null) keeps the last good one, marked stale from
// NEEDS_STALE_MS after that good read. → {good: {at, needs} or null, needs: what the row shows}
export function holdNeeds(good, read, readAt, now) {
  if (read) return { good: { at: readAt, needs: read }, needs: read };
  if (!good) return { good: null, needs: null };
  return { good, needs: now - good.at >= NEEDS_STALE_MS ? { ...good.needs, stale: true } : good.needs };
}

// The sidebar's site rows, from hub.mjs status() rows, each site's readNeeds answer (a Map by route), the set of
// routes that are boards and each board's boards.mjs listenState (a Map by route); courses is a course page's 'asleep' or
// 'starting' by route, while its session is down or coming back (hub.mjs). icon is HTML that board/public/ui-sidebar.js
// places as given, and sub is statusLine's data, which it draws. created is when the site joined the hub, null when the manifest has no time, which ui-sidebar.js
// switchKeys orders by. ctx is the board's owner session's context reading {window, percent, at} (usage.mjs) with its
// tone (ctxTone), else null. mainRed: main-ci.mjs mainRedRoutes, each board's fault of a failed run on its main.
// heardSince: when each board's listen state, or each course's, began (a Map by route).
export function sidebarSites(rows, waiting, boards, listens = new Map(), contexts = new Map(), courses = new Map(), mainRed = new Map(), heardSince = new Map()) {
  return rows.map((r) => {
    const needs = waiting.get(r.route) ?? null;
    const listen = boards.has(r.route) ? listens.get(r.route) ?? 'listening' : courses.get(r.route);
    const reading = contexts.get(r.route) ?? null;
    const ctx = reading && { ...reading, tone: ctxTone(reading.window) };
    const heard = contextFull(listen, ctx) ? 'full' : listen;
    return {
      route: r.route, title: r.title, board: boards.has(r.route), restart: boards.has(r.route) && r.restart === true, state: r.state, count: needs?.count || 0,
      changedAt: r.changedAt || 0, created: r.created || null, icon: siteIcon(r.route, r), sub: statusLine(r.state, needs, heard, r.lessons, mainRed.get(r.route), { since: r.since, heardSince: heardSince.get(r.route) }), listen: heard, ctx,
    };
  });
}

// The colour of a board's context chip, from the percent of the model's whole window it has used.
const ctxTone = (window) => (window > 90 ? 'danger' : window > 80 ? 'notice' : null);
// The Hub row reads busy once the host has been busy this long and no usage pause reads first.
const BUSY_MS = 60_000;

// The usage gate as the sidebar carries it: machine gains busy, from the host's busy-since and the clock here.
export function sidebarPause(gate, now) {
  const age = gate.machine.state === 'busy' ? now - Date.parse(gate.machine.since) : 0;
  const busy = age >= BUSY_MS && gate.state !== 'paused';
  return { ...gate, machine: { ...gate.machine, busy } };
}

// A board row under the hub's pause or its own (boardGate, the board's usage gate, else null) reads grey paused,
// unless its status is red: a fault keeps its word (AGENTS.md colour order). The row carries that gate as pause.
export function heldSite(site, hubPaused, boardGate) {
  const held = site.board && (hubPaused || boardGate?.state === 'paused') && site.sub?.status?.colour !== 'red';
  const out = boardGate ? { ...site, pause: boardGate } : site;
  return held ? { ...out, sub: { stale: false, chips: null, ...site.sub, status: { shape: 'dot', colour: 'grey', word: 'paused' } } } : out;
}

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
export function hubHealth(sites, linksByRoute = new Map()) {
  const down = sites.filter((s) => s.state === 'down').length;
  const failing = sites.reduce((n, s) => n + (linksByRoute.get(s.route) || []).filter((l) => l.state === 'broken').length, 0);
  const up = sites.filter((s) => s.state === 'up').length;
  return {
    tone: down ? 'down' : failing ? 'wait' : 'ok',
    word: down ? `${down} site${down === 1 ? '' : 's'} down` : failing ? 'degraded' : 'healthy',
    detail: down || failing ? `${up} of ${sites.length} site${sites.length === 1 ? '' : 's'} up${failing ? ` · ${failing} link${failing === 1 ? '' : 's'} failing` : ''}` : '',
  };
}
