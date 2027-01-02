// A built board with the hub's side added: whether the board's orchestrator hears it, which changes outside the board's
// data, so the server reads it each time rather than into the build it shares.
import { actionNeeded, needsSummary } from './needs.mjs';
import { needsOrchestrator } from './domain.mjs';
import { orchestratorWaits } from './wait-order.mjs';
import { CACHE_TTL } from '../hub/session-activity.mjs';

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: a listen state that isn't listening, or
// a session that is idle (busy false), thinks about nothing: each New ask and the topic's thread messages read waiting,
// its own line held with --keep nothing, and the topic's card its wait or nothing, with no agent briefing in its thread
// (docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md); the shared build,
// which pulls and waits read, keeps its marks. A listen the caller didn't name leaves the build as built.
const notListening = (listen, busy) => (Boolean(listen) && listen !== 'listening') || busy === false;
export const ASK_WAITS =({ since, ...ask }) => ({ ...ask, state: ask.state === 'working' ? 'waiting' : ask.state });
const NOT_WORKING = ({ keptAt, ...it }) => ({ ...it, working: false, workingSince: null, ...(it.ask ? { ask: ASK_WAITS(it.ask) } : {}) });
// docs/adr/2026-12-22-1617-waking-up-is-only-an-orchestrator-that-isnt-running.md
// The waits the orchestrator takes up, [{key, kind, since}], the next one first, while it thinks about nothing: the cards'
// in its own order (wait-order.mjs orchestratorWaits), then other boards' questions. None while it thinks, or while
// nothing wakes it: its board stopped listening, its Claude is logged out or at the usage limit.
function waitsToTake(items, boardAsks, listen, held) {
  if (held || !['asleep', 'starting', 'listening'].includes(listen)) return [];
  if (items.some((it) => it.working) || boardAsks.some((a) => a.state === 'working')) return [];
  const asked = boardAsks.map((a) => ({ key: a.id, kind: 'board-ask', since: a.sent }));
  return [...orchestratorWaits({ items }).filter(needsOrchestrator), ...asked];
}
// While the orchestrator isn't running, that wait's own lines read state starting, and its card carries waking, all of
// which the page words "waking up"; everything behind it, and every wait of a running orchestrator, keeps waiting….
const STARTS = (x) => (x.state === 'waiting' ? { ...x, state: 'starting' } : x);
const startsLine = (wait) => (m) => (String(m.ts) === wait.since || m.wait === wait.kind ? STARTS(m) : m);
const wakingCard = (it, wait) => ({ ...it, waking: true, ...(it.ask && wait.kind === 'intake' ? { ask: STARTS(it.ask) } : {}) });

// [One status says how the orchestrator is, in the sidebar too](../docs/adr/2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md)
// The orchestrator's state, which the board's header, menu and sheet and the hub's sidebar all read: 'waking' while a wait
// (waitsToTake) starts one that isn't running, 'asleep' and 'starting' as listen says, 'deaf' for one that hears nothing;
// while it listens 'working' on a task, else 'asleep' once its last turn is over CACHE_TTL old with nothing to take up
// and no step under way, else 'awake'. At Claude's usage limit any of them but 'deaf', which the reset doesn't end, is
// 'paused' ([The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)).
// While Claude is logged out (held) every one of them is 'loggedout', since only a login ends it
// ([The orchestrator's waits are in its one sheet](../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)).
function orchestratorState({ listen, busy, held, wait, working, lastTurn, limitResets, now }) {
  if (held) return 'loggedout';
  if (limitResets && listen !== 'deaf') return 'paused';
  if (listen !== 'listening') return wait ? 'waking' : ['asleep', 'starting'].includes(listen) ? listen : 'deaf';
  if (working) return 'working';
  return !wait && !busy && lastTurn != null && now - lastTurn > CACHE_TTL ? 'asleep' : 'awake';
}

/**
 * listen (hub/boards.mjs listenState) names the watcher's state, held says whether a logged-out Claude keeps the
 * orchestrator from working, so it thinks about nothing and starts for nothing, limitResets is when Claude's usage limit resets while it is reached, else null
 * (shared/usage-gate.mjs limit_resets_at), and lastTurn is its session's (hub/session-activity.mjs), null when unread.
 * orchestrator is its state (orchestratorState). wakingSince is when the wait that reads waking up began, and waitingSince
 * when the first wait a running orchestrator hasn't taken up did, each null with none; wakingCount and waitingCount are
 * how many wait then. heldBy, what keeps something here from running
 * (board-hold.mjs), is 'paused' too while the usage limit keeps the orchestrator from what waits on it. neverSignedIn
 * says the login that holds it was never made (hub/claude-login.mjs), so the page asks for a sign-in, not a Reauth.
 * @param {any} built
 * @param {{ listen?: string, busy?: boolean, held?: boolean, neverSignedIn?: boolean, limitResets?: string | null, lastTurn?: number | null, now?: number }} [hub]
 */
export function withHub(built, { listen, busy, held = false, neverSignedIn = false, limitResets = null, lastTurn = null, now = Date.now() } = {}) {
  const quiet = held || Boolean(limitResets) || notListening(listen, busy);
  let items = quiet ? built.items.map((it) => (it.working || it.ask?.state === 'working' ? NOT_WORKING(it) : it)) : built.items;
  let boardAsks = quiet ? built.boardAsks.map(ASK_WAITS) : built.boardAsks;
  const topic = quiet && built.items.find((it) => it.working)?.key;
  let threadViews = topic ? { ...built.threadViews, [topic]: built.threadViews[topic].filter((/** @type {any} */ m) => m.brief !== 'briefing').map((/** @type {any} */ { keptAt, ...m }) => (m.state === 'working' ? ASK_WAITS(m) : m)) } : built.threadViews;
  const waits = waitsToTake(items, boardAsks, listen, held || Boolean(limitResets));
  const wait = waits[0] ?? null;
  const waking = listen === 'listening' ? null : wait;
  if (waking?.kind === 'board-ask') boardAsks = boardAsks.map((a) => (a.id === waking.key ? STARTS(a) : a));
  else if (waking) {
    items = items.map((it) => (it.key === waking.key ? wakingCard(it, waking) : it));
    threadViews = { ...threadViews, [waking.key]: threadViews[waking.key].map(startsLine(waking)) };
  }
  const orchestrator = orchestratorState({ listen, busy, held, wait, working: items.some((it) => it.working), lastTurn, limitResets, now });
  const heldBy = built.heldBy ?? (limitResets && waitsToTake(items, boardAsks, listen, held).length ? 'paused' : null);
  return { ...built, items, boardAsks, threadViews, orchestrator, neverSignedIn, limitResets, heldBy, wakingSince: waking?.since ?? null, wakingCount: waking ? waits.length : 0,
    waitingSince: (!waking && wait?.since) || null, waitingCount: waking ? 0 : waits.length, needsSummary: needsSummary(built.needs), actionNeeded: actionNeeded(items) };
}
