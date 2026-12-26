// docs/adr/2026-12-09-2230-a-heartbeat-stops-rebuilding-the-board-and-close-rebuilds-coalesce.md
// The board's shared build (server.mjs sharedBoard) and what keys it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BoardError } from './checks.mjs';
import { notingReads } from '../shared/sure-read.mjs';

// What the board reads of data/watcher.json: the turn's marks (domain.mjs turnOf, and the since its activity reads), not
// the pid and the `checks` count each held pass of bin/wait-events.mjs rewrites, which show nowhere on the board.
export async function watcherStamp(file) {
  try {
    const { since, exited_at, woke_at } = JSON.parse(await fs.readFile(file, 'utf8'));
    return JSON.stringify([since, exited_at, woke_at]);
  } catch { return ''; }
}

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
// A page draws a build made without a file that couldn't be read; a check that writes from it takes wholeBuild's, which
// refuses it as a failed read, so the check runs again. The next build, a minute on at most, reads the file again.
const missing = new WeakMap();
/** @template {object} T @param {() => Promise<T>} build @returns {Promise<T>} */
export async function notedBuild(build) {
  /** @type {{file: string, error: NodeJS.ErrnoException}[]} */
  const unread = [];
  const built = await notingReads(unread, build);
  if (unread.length) missing.set(built, unread[0]);
  return built;
}
/** @template {object} T @param {T} built @returns {T} */
export function wholeBuild(built) {
  const unread = missing.get(built);
  if (unread) throw Object.assign(new BoardError(`${path.basename(unread.file)} can't be read, so the board isn't whole and this check waits for its next try: ${unread.error.message}`), { code: unread.error.code });
  return built;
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
