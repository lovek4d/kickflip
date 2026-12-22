// A built board with the hub's side added: whether the board's orchestrator hears it, which changes outside the board's
// data, so the server reads it each time rather than into the build it shares.
import { actionNeeded, needsSummary } from './needs.mjs';
import { requestedAt } from './board-checks.mjs';

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: a listen state that isn't listening, or
// a session that is idle (busy false), thinks about nothing: each New ask and the topic's thread messages read waiting,
// and the topic's card its wait or nothing
// (docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md); the shared build,
// which pulls and waits read, keeps its marks. A listen the caller didn't name leaves the build as built.
const notListening = (listen, busy) => (Boolean(listen) && listen !== 'listening') || busy === false;
export const ASK_WAITS =({ since, ...ask }) => ({ ...ask, state: ask.state === 'working' ? 'waiting' : ask.state });
const NOT_WORKING = ({ workingWord, ...it }) => ({ ...it, working: false, workingSince: null, ...(it.ask ? { ask: ASK_WAITS(it.ask) } : {}) });
// docs/adr/2026-12-21-2231-a-task-reads-waking-up-while-its-orchestrator-starts.md
// Listen 'starting' (hub/boards.mjs listenState): whatever waits on the orchestrator reads state starting, and each card
// with a wait carries waking, all of which the page words "waking up…".
const STARTS = (x) => (x.state === 'waiting' ? { ...x, state: 'starting' } : x);
const WAKING = (it) => ({ ...it, ...(it.ask ? { ask: STARTS(it.ask) } : {}), ...(it.waits?.length ? { waking: true } : {}) });
const wakingThreads = (views) => Object.fromEntries(Object.entries(views).map(([key, thread]) => [key, thread.map(STARTS)]));

/**
 * listen (hub/boards.mjs listenState) names the watcher's state.
 * @param {any} built
 * @param {{ listen?: string, busy?: boolean, now?: number }} [hub]
 */
export function withHub(built, { listen, busy, now = Date.now() } = {}) {
  const quiet = notListening(listen, busy);
  const waited = quiet ? built.items.map((it) => (it.working || it.ask?.state === 'working' ? NOT_WORKING(it) : it)) : built.items;
  let boardAsks = quiet ? built.boardAsks.map(ASK_WAITS) : built.boardAsks;
  const topic = quiet && built.items.find((it) => it.working)?.key;
  let threadViews = topic ? { ...built.threadViews, [topic]: built.threadViews[topic].map((m) => (m.state === 'working' ? ASK_WAITS(m) : m)) } : built.threadViews;
  let items = waited;
  if (listen === 'starting') {
    items = waited.map(WAKING);
    boardAsks = boardAsks.map(STARTS);
    threadViews = wakingThreads(threadViews);
  }
  return { ...built, items, boardAsks, threadViews, needsSummary: needsSummary(built.needs), actionNeeded: actionNeeded(items, built.reviews), checks: { ...built.checks, watcher: { listening: 'running', asleep: 'asleep', starting: 'starting' }[listen] || 'stopped', requested: requestedAt(built.checks.requested, now) } };
}
