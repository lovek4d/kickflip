// A built board with the hub's side added: whether the board's orchestrator hears it, which changes outside the board's
// data, so the server reads it each time rather than into the build it shares.
import { actionNeeded, needsSummary } from './needs.mjs';
import { requestedAt } from './board-checks.mjs';
import { needsOrchestrator } from './domain.mjs';
import { orchestratorWaits } from './wait-order.mjs';

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: a listen state that isn't listening, or
// a session that is idle (busy false), thinks about nothing: each New ask and the topic's thread messages read waiting,
// its own line held with --keep nothing, and the topic's card its wait or nothing
// (docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md); the shared build,
// which pulls and waits read, keeps its marks. A listen the caller didn't name leaves the build as built.
const notListening = (listen, busy) => (Boolean(listen) && listen !== 'listening') || busy === false;
export const ASK_WAITS =({ since, ...ask }) => ({ ...ask, state: ask.state === 'working' ? 'waiting' : ask.state });
const NOT_WORKING = ({ keptAt, ...it }) => ({ ...it, working: false, workingSince: null, ...(it.ask ? { ask: ASK_WAITS(it.ask) } : {}) });
// docs/adr/2026-12-22-1617-waking-up-is-only-an-orchestrator-that-isnt-running.md
// The first wait the orchestrator takes up, {key, kind, since}, while it thinks about nothing: a card's in its own order
// (wait-order.mjs orchestratorWaits), then another board's question. null while it thinks, while nothing waits on it, or
// while nothing wakes it: its board stopped listening, or its start is held (hub/sessions.mjs wakeHeld).
function firstWait(items, boardAsks, listen, held) {
  if (held || !['asleep', 'starting', 'listening'].includes(listen)) return null;
  if (items.some((it) => it.working) || boardAsks.some((a) => a.state === 'working')) return null;
  const asked = boardAsks.map((a) => ({ key: a.id, kind: 'board-ask', since: a.sent }));
  return [...orchestratorWaits({ items }).filter(needsOrchestrator), ...asked][0] || null;
}
// While the orchestrator isn't running, that wait's own lines read state starting, and its card carries waking, all of
// which the page words "waking up"; everything behind it, and every wait of a running orchestrator, keeps waiting….
const STARTS = (x) => (x.state === 'waiting' ? { ...x, state: 'starting' } : x);
const startsLine = (wait) => (m) => (String(m.ts) === wait.since || m.wait === wait.kind ? STARTS(m) : m);
const wakingCard = (it, wait) => ({ ...it, waking: true, ...(it.ask && wait.kind === 'intake' ? { ask: STARTS(it.ask) } : {}) });

/**
 * listen (hub/boards.mjs listenState) names the watcher's state, and held says whether something keeps the orchestrator
 * from waking (hub/sessions.mjs wakeHeld). wakingSince is when the wait that reads waking up began, and waitingSince
 * when the first wait a running orchestrator hasn't taken up did, each null with none.
 * @param {any} built
 * @param {{ listen?: string, busy?: boolean, held?: boolean, now?: number }} [hub]
 */
export function withHub(built, { listen, busy, held = false, now = Date.now() } = {}) {
  const quiet = notListening(listen, busy);
  let items = quiet ? built.items.map((it) => (it.working || it.ask?.state === 'working' ? NOT_WORKING(it) : it)) : built.items;
  let boardAsks = quiet ? built.boardAsks.map(ASK_WAITS) : built.boardAsks;
  const topic = quiet && built.items.find((it) => it.working)?.key;
  let threadViews = topic ? { ...built.threadViews, [topic]: built.threadViews[topic].map((/** @type {any} */ { keptAt, ...m }) => (m.state === 'working' ? ASK_WAITS(m) : m)) } : built.threadViews;
  const wait = firstWait(items, boardAsks, listen, held);
  const waking = listen === 'listening' ? null : wait;
  if (waking?.kind === 'board-ask') boardAsks = boardAsks.map((a) => (a.id === waking.key ? STARTS(a) : a));
  else if (waking) {
    items = items.map((it) => (it.key === waking.key ? wakingCard(it, waking) : it));
    threadViews = { ...threadViews, [waking.key]: threadViews[waking.key].map(startsLine(waking)) };
  }
  return { ...built, items, boardAsks, threadViews, wakingSince: waking?.since ?? null, waitingSince: (!waking && wait?.since) || null, needsSummary: needsSummary(built.needs), actionNeeded: actionNeeded(items, built.reviews), checks: { ...built.checks, watcher: { listening: 'running', asleep: 'asleep', starting: 'starting' }[listen] || 'stopped', requested: requestedAt(built.checks.requested, now) } };
}
