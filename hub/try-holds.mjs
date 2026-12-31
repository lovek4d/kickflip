// The boards the try manager holds while their folders are deleted or moved (try.mjs whileStopped), and the work under
// way on each board, which a hold waits out.
export function boardHolds() {
  const held = new Set();
  // board.dir → the promises of its work under way
  const under = new Map();
  return {
    hold: (dir) => held.add(dir),
    release: (dir) => held.delete(dir),
    has: (dir) => held.has(dir),
    // → work, counted as under way on the board in dir until it settles
    of(dir, work) {
      if (!under.has(dir)) under.set(dir, new Set());
      const own = under.get(dir);
      own.add(work);
      const done = () => own.delete(work);
      work.then(done, done);
      return work;
    },
    under: (dir) => [...under.get(dir) ?? []],
  };
}
