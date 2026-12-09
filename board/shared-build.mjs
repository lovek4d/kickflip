// docs/adr/2026-12-09-2230-a-heartbeat-stops-rebuilding-the-board-and-close-rebuilds-coalesce.md
// The board's shared build (server.mjs sharedBoard) and what keys it.
import fs from 'node:fs/promises';

// What the board reads of data/watcher.json: the turn's marks (domain.mjs turnOf, and the since its activity reads), not
// the pid and the `checks` count each held pass of bin/wait-events.mjs rewrites, which show nowhere on the board.
export async function watcherStamp(file) {
  try {
    const { since, exited_at, woke_at } = JSON.parse(await fs.readFile(file, 'utf8'));
    return JSON.stringify([since, exited_at, woke_at]);
  } catch { return ''; }
}

// One build per key. A key that moves while a build runs does not start a second at once: callers wait for one build
// after it, which starts when it ends and reads the files then, so every change made meanwhile is in it. A failed build
// is forgotten, so the next call builds again.
// build(parts) starts a build; started(before, parts, built) sees each one begin.
export function createSharedBuild({ build, started = (_before, _parts, _built) => {} }) {
  let current = null;
  let queued = null;
  const start = (key, parts) => {
    const built = build(parts);
    started(current?.parts, parts, built);
    const entry = { key, parts, built, running: true };
    current = entry;
    const end = () => { entry.running = false; };
    built.then(end, () => { end(); if (current === entry) current = null; });
    return entry;
  };
  return (key, parts) => {
    if (queued?.key === key) return queued.built;
    if (current?.key === key) return current.built;
    if (!current?.running) return start(key, parts).built;
    if (!queued) {
      const slot = { key, parts, built: null };
      queued = slot;
      slot.built = current.built.then(() => {}, () => {}).then(() => { queued = null; return start(slot.key, slot.parts).built; });
    }
    queued.key = key;
    queued.parts = parts;
    return queued.built;
  };
}
