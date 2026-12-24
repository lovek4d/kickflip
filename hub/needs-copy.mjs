// The hub's one copy of each board's GET /_claude/needs answer, which the sidebar, /_hub/needs.json and the badge totals
// all read (docs/adr/2026-11-11-1500-a-board-row-keeps-its-last-needs-answer-and-greys-when-stale.md). The 15-second look
// (shared/polls.mjs sidebar-refresh) and a board's change signal replace it.
import { holdNeeds, readNeeds } from './home.mjs';

// A read asks for itself only past this age, which a copy the looks replace never reaches: it does with no page open.
const LOOK_MS = 15_000;
const NEEDS_TIMEOUT = 1500;

// → home.mjs readNeeds' answer, or null when the site doesn't serve it, errs or takes over NEEDS_TIMEOUT.
async function fetchNeeds(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/_claude/needs`, { signal: AbortSignal.timeout(NEEDS_TIMEOUT) });
    if (!r.ok) return null;
    return readNeeds(await r.json());
  } catch { return null; }
}

// → waitingCounts(rows, {fresh, look}), a Map by route of what each row with an owning session shows. look is the
// 15-second look, which asks every board; fresh asks again for every board (true) or those routes (a Set). A look or a
// plain read shares the ask under way; a fresh one asks anew, since that ask may have left before the change. A board
// that isn't up is not asked, and reads as a failed ask.
export function needsCopies({ clock = Date.now } = {}) {
  const copies = new Map(); // route → {at, asking, reply}: reply is a promise of fetchNeeds' answer, asking until it is in
  const held = new Map(); // route → home.mjs holdNeeds' {good, misses, needs}

  function ask(route, port) {
    const copy = { at: clock(), asking: true, reply: fetchNeeds(port).finally(() => { copy.asking = false; }) };
    copies.set(route, copy);
    return copy;
  }

  function replyOf(r, { fresh, look }) {
    if (r.state !== 'up') { copies.delete(r.route); return null; }
    const copy = copies.get(r.route);
    const again = !copy || fresh === true || fresh?.has?.(r.route) || (!copy.asking && (look || clock() - copy.at >= LOOK_MS));
    return (again ? ask(r.route, r.port) : copy).reply;
  }

  return async function waitingCounts(rows, { fresh = false, look = false } = {}) {
    const owned = rows.filter((r) => r.owner && r.port);
    const replies = await Promise.all(owned.map((r) => replyOf(r, { fresh, look })));
    return new Map(owned.map((r, i) => {
      const next = holdNeeds(held.get(r.route), replies[i], look);
      held.set(r.route, next);
      return [r.route, next.needs];
    }));
  };
}
