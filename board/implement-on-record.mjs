// Whether an ask that reached the board with no sign-in (server.mjs, /_claude/events) carries a Start the owner
// gave, so its `quick` counts. Two senders post one on the owner's behalf, and each leaves a stored copy of the owner's
// own task to check it against: the hub's router files a request from the hub page's signed-in New task, still on its
// queue while it posts (../hub/router.mjs file), and an ask passed on, placed or moved from another board names that
// board's ask (asks.mjs passAsk and moveAsk, ../hub/router.mjs placeRow). The words must be the stored ones, so a
// process naming someone else's request can only file that same task again. A board's schedules write their asks
// themselves (schedules.mjs fireSchedules) and never come through here.
import { listBoards } from '../hub/boards.mjs';
import { currentRoute } from '../hub/routes.mjs';
import { queuedRequest } from '../hub/router.mjs';
import { readRouted } from '../hub/routed-log.mjs';
import { discussesFirst, implementAsk } from './ask-start.mjs';
import { fail } from './checks.mjs';
import { readEvents } from './files.mjs';
import { letStart } from './go-ahead.mjs';

const wordsOf = (text) => String(text ?? '').trim();

// Whether the board at route holds ask id with the owner's Start and text, as sent or as edited since.
async function boardHolds(route, id, text) {
  const board = listBoards().find((b) => b.route === currentRoute(route));
  if (!board) return false;
  const events = await readEvents(board.dir);
  const ask = events.find((e) => e.id === id && e.kind === 'ask' && e.data?.quick === true);
  if (!ask) return false;
  return [ask, ...events.filter((e) => e.kind === 'ask-edited' && e.data?.id === id)].some((e) => wordsOf(e.data.text) === wordsOf(text));
}

// Stores on item, the card ask event e is about to become, the Start e came with, if any: the owner's, or that of the
// schedule whose turn it is. item triage then stages the card by it. vetted: e's writer checked that Start, as the board
// server does. The hub writes an ask straight to the log of a board whose server is down, and any process could, so one
// read from there is checked now.
export async function takeStart(item, e, vetted) {
  if (e.data?.quick !== true || discussesFirst(e) || !(vetted || await implementOnRecord(e.data))) return;
  letStart(item, startedBy(e), e.ts);
}
// Refuses to file ask id as another task's from-ask when it came with its Start.
export async function refuseStarted(site, id) {
  if (implementAsk(await readEvents(site), id)) fail(`ask "${id}" came with the owner's Start, which stages its task: item triage stages its New card, never a --from-ask filing`);
}
// Whose Start ask event e came with.
export const startedBy = (e) => (e.data?.asked?.by === 'schedule' ? 'schedule' : 'tap');

export async function implementOnRecord({ text, routed, from }) {
  if (typeof routed?.id === 'string') {
    const queued = queuedRequest(routed.id);
    if (queued) return queued.fields?.quick === true && wordsOf(queued.text) === wordsOf(text);
    const entry = readRouted().find((r) => r.id === routed.id);
    return Boolean(entry) && boardHolds(entry.route, entry.eventId, text);
  }
  return typeof from?.route === 'string' && boardHolds(from.route, from.id, text);
}
