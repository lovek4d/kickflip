// What the hub reads of a port site it only forwards to: 'starting' until the first probe, 'up' after any success,
// 'down' after MISSES probes in a row fail, and since when it has read that, in ms.
export const MISSES = 3;

export function createAnswering({ clock = Date.now } = {}) {
  // route -> {state, missed, since}
  const sites = new Map();
  return {
    record(route, ok) {
      const s = sites.get(route) || { state: 'starting', missed: 0, since: clock() };
      const missed = ok ? 0 : s.missed + 1;
      const state = ok ? 'up' : missed >= MISSES ? 'down' : s.state;
      sites.set(route, { state, missed, since: state === s.state ? s.since : clock() });
    },
    state: (route) => sites.get(route)?.state ?? 'starting',
    since: (route) => sites.get(route)?.since ?? null,
    routes: () => [...sites.keys()],
    forget: (route) => sites.delete(route),
  };
}
