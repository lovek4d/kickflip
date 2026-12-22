// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// The hub's one queue order, which every capped queue on the host follows: build slots (board/build-turns.mjs), the
// test turn and the land lock (board/land-queue.mjs). A waiter is {site, first, ...}: site the board it is for (null for
// none, which counts as one board named ''), first truthy when it is bumped.

const siteOf = (waiter) => waiter.site ?? '';

// [A bump says whether a task goes first, never where among the bumped](../docs/adr/2026-12-22-1213-a-bump-says-whether-a-task-goes-first-never-where.md)
// list's entries that are bumped, then the rest, each in the order given: the one way a bump orders a list.
export const bumpedFirst = (list, isBumped) => [...list.filter(isBumped), ...list.filter((e) => !isBumped(e))];

// waiters, each board's in its own order, and last the board the last turn went to. → the waiters in the order the
// next free places go to them: bumped ones first, in the order given whichever board each is on, then round the
// boards in order of site from the one after last, one each per turn, a board with nothing left giving its turn up.
export function inTurns(waiters, last = null) {
  const bumped = waiters.filter((x) => x.first);
  const boards = new Map();
  for (const x of waiters.filter((x) => !x.first)) boards.set(siteOf(x), [...(boards.get(siteOf(x)) || []), x]);
  const sites = [...boards.keys()].sort();
  const order = last === null ? sites : [...sites.filter((s) => s > last), ...sites.filter((s) => s <= last)];
  const out = [...bumped];
  for (let turn = 0; out.length < waiters.length; turn++) {
    for (const site of order) if (boards.get(site)[turn]) out.push(boards.get(site)[turn]);
  }
  return out;
}

// The board the turns stand at once the waiters taken, from the head of inTurns, have their places: the last unbumped
// one's, since a bump moves no turn, else last.
export function turnAfter(taken, last = null) {
  const turn = taken.filter((x) => !x.first).at(-1);
  return turn ? siteOf(turn) : last;
}
