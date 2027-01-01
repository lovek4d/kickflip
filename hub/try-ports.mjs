// The try ports a try manager hands out (try.mjs): each board's Main keeps one, saved as main_port in its try.json, and
// each card serve holds one while it is up.
import path from 'node:path';
import { readJSON } from './boards.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';
import { TRY_PORTS, isTryPort } from './try-state.mjs';

export function createTryPorts() {
  const mains = new Map(); // board dir → port
  const cards = new Map(); // run id → port
  // The boards whose saved Main port isn't known: their try.json can't be read and hasn't been since the hub started.
  let unknown = [];
  // The lowest port no Main or card holds, or with fromTop the highest.
  function freePort(fromTop) {
    const used = new Set([...mains.values(), ...cards.values()]);
    const step = fromTop ? -1 : 1;
    let port = fromTop ? TRY_PORTS.last : TRY_PORTS.first;
    while (used.has(port)) port += step;
    if (!isTryPort(port)) throw new Error(`No try ports available (${TRY_PORTS.first}–${TRY_PORTS.last}). Kill another task’s build, then build again.`);
    return port;
  }
  // Why the board's Main can't be given a port yet: it has none, and any free one may be saved for a board in unknown.
  const mainWaits = (dir) => mains.has(dir) || !unknown.length ? undefined
    : `Main gets no port until ${path.join(unknown[0], 'data', 'try.json')} can be read, since any port may be the one saved there.`;
  return {
    mainWaits,
    // Takes up the saved Main port of every board, open or closed, keeping the one known for a board that can't be read.
    reserve(manifest) {
      const sites = [...Object.values(manifest?.sites || {}), ...Object.values(manifest?.closed || {}).map((entry) => entry.site)];
      unknown = [];
      for (const site of sites) {
        if (!site?.dir) continue;
        try {
          const port = sureRead('its Main port isn’t known', () => readJSON(path.join(site.dir, 'data', 'try.json'), {})).main_port;
          if (isTryPort(port)) mains.set(site.dir, Number(port));
        } catch (e) {
          if (!isFailedRead(e)) throw e;
          if (!mains.has(site.dir)) unknown.push(site.dir);
        }
      }
    },
    keepMain(dir, port) { mains.set(dir, port); },
    keepCard(id, port) { cards.set(id, port); },
    main(dir) {
      const waits = mainWaits(dir);
      if (waits) throw new Error(waits);
      if (!mains.has(dir)) mains.set(dir, freePort(false));
      return mains.get(dir);
    },
    // A Main's port is the lowest free one when it is chosen, so while one isn't known a card takes the highest.
    card(id) {
      if (!cards.has(id)) cards.set(id, freePort(unknown.length > 0));
      return cards.get(id);
    },
    dropCard(id) { cards.delete(id); },
  };
}
