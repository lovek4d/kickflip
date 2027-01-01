// What a caller of the try manager awaits instead of reading try.json again and again (try.mjs): settled() once every run
// is ready or has ended and no start, kill, tick, pull, probe, stop or run's end is under way; next(key, state) once key's
// entry next moves into state on any board. Each waiter is checked as try.json is written and as work under way ends.
import { entryOf } from './try-state.mjs';

// live(): the manager's runs. boards(): each board's state as it holds it (try-state.mjs tryStates), by folder.
export function managerWaits({ live, boards }) {
  let underWay = 0;
  const waiters = new Set();
  // Counts promise as work under way until it settles. → it
  const track = (promise) => {
    underWay += 1;
    return promise.finally(() => { underWay -= 1; notify(); });
  };
  function notify(board) {
    for (const waiter of waiters) if (waiter.check(board)) { waiters.delete(waiter); waiter.resolve(); }
  }
  const isSettled = () => !underWay && live().every((run) => run.ready || run.finished);
  function settled() {
    if (isSettled()) return Promise.resolve();
    return new Promise((resolve) => waiters.add({ check: isSettled, resolve }));
  }
  function next(key, wanted) {
    const seen = new Map([...boards()].map(([dir, { state }]) => [dir, entryOf(state, key)?.state]));
    const check = (board) => {
      if (!board) return false;
      const at = entryOf(boards().get(board.dir).state, key)?.state;
      if (at === seen.get(board.dir)) return false;
      seen.set(board.dir, at);
      return at === wanted;
    };
    return new Promise((resolve) => waiters.add({ check, resolve }));
  }
  // Resolves once is(key's entry) holds on any board, at once when it does already.
  const when = (key, is) => /** @type {Promise<void>} */ (new Promise((resolve) => {
    const check = () => [...boards().values()].some(({ state }) => entryOf(state, key) && is(entryOf(state, key)));
    if (check()) resolve(); else waiters.add({ check, resolve });
  }));
  return { track, notify, settled, next, when };
}
