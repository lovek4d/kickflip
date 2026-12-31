// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// The hub's one queue order, which every capped queue on the host follows: build slots (board/build-turns.mjs), the
// test turn and the land lock (board/land-queue.mjs). A waiter is {site, first, ...}: site the board it is for (null for
// none, which counts as one board named ''), first its task's rank (board/public/ui-order.js rankOf). An older kickflip
// wrote true or the bump's time there, and a build slot's holds when a bumped card was readied: each reads as bumped.

const siteOf = (waiter) => waiter.site ?? '';
const rankOfWaiter = ({ first }) => (typeof first === 'number' ? first : Number(Boolean(first)));

// [Force run is a group of its own, one step above a bump](../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
// list by each entry's rank, the highest first, in the order given within a rank: the one way a rank orders a list.
export const byRank = (list, rankOf) => list.toSorted((a, b) => rankOf(b) - rankOf(a));

// waiters, each board's in its own order, and last the board the last turn went to. → the waiters in the order the
// next free places go to them: the forced ones, then the bumped ones, each in the order given whichever board each is on,
// then round the boards in order of site from the one after last, one each per turn, a board with nothing left giving its
// turn up.
export function inTurns(waiters, last = null) {
  const ranked = byRank(waiters.filter((x) => x.first), rankOfWaiter);
  const boards = new Map();
  for (const x of waiters.filter((x) => !x.first)) boards.set(siteOf(x), [...(boards.get(siteOf(x)) || []), x]);
  const sites = [...boards.keys()].sort();
  const order = last === null ? sites : [...sites.filter((s) => s > last), ...sites.filter((s) => s <= last)];
  const out = [...ranked];
  for (let turn = 0; out.length < waiters.length; turn++) {
    for (const site of order) if (boards.get(site)[turn]) out.push(boards.get(site)[turn]);
  }
  return out;
}

// The board the turns stand at once the waiters taken, from the head of inTurns, have their places: the last one's
// that is neither forced nor bumped, since those move no turn, else last.
export function turnAfter(taken, last = null) {
  const turn = taken.filter((x) => !x.first).at(-1);
  return turn ? siteOf(turn) : last;
}
