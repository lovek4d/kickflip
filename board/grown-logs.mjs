// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// Watches the logs that pages hold and that still grow, and says when one has something new for them. An agent, a script
// and the hub write their logs straight to a file, so no write tells the board. The file itself is watched, as a folder's
// watch is silent while a writer keeps a file open.
import fs from 'node:fs';
import { stepsSince } from '../shared/run-log.mjs';

// A burst of writes is looked at once, this many ms after its first.
const SETTLE_MS = 100;
// Pages ask of every log they show that still grows with each change to the board, so one none has asked of this long
// when another is, such as a closed task's, is shown no more and its watch ends.
const UNASKED_MS = 10 * 60_000;

// grew() is called when a watched log gained something a page draws: any bytes of an output, or a step of an agent's log,
// most of whose bytes are tool results no page shows. → {watch(logs), drop(file), close()}
// - watch([{file, kind, from}]): watches each from the byte `from`, or moves one already watched to it. kind is the run's,
//   and undefined for an output.
// - drop(file): stops watching a log that grows no more.
// read reads an agent's log, run-log.mjs stepsSince unless a test passes its own.
/** @param {() => void} grew @param {{read?: typeof stepsSince}} [options] */
export function grownLogs(grew, { read = stepsSince } = {}) {
  /** @type {Map<string, {kind?: string, output: boolean, from: number, asked: number, watcher: fs.FSWatcher, timer: NodeJS.Timeout | null}>} */
  const watched = new Map();
  function drop(file) {
    const log = watched.get(file);
    if (!log) return;
    watched.delete(file);
    clearTimeout(log.timer);
    log.watcher.close();
  }
  async function look(file, log) {
    // Before the read, so a write during it, which the read may miss, is looked at too.
    log.timer = null;
    const { from } = log;
    let news = true;
    if (!log.output) {
      const gained = await read(file, from, 1, log.kind).catch(() => null);
      news = !gained || gained.steps.length > 0;
      // A page's own read may have moved it on meanwhile.
      if (gained && log.from === from) log.from = gained.end;
    }
    if (news && watched.get(file) === log) grew();
  }
  function watch(logs) {
    const asked = performance.now();
    for (const { file, kind, output = false, from } of logs) {
      const known = watched.get(file);
      if (known) { Object.assign(known, { from, asked }); continue; }
      let watcher;
      try { watcher = fs.watch(file, { persistent: false }); } catch { continue; }
      const log = { kind, output, from, asked, watcher, timer: null };
      watched.set(file, log);
      watcher.on('change', (event) => {
        // Replaced or deleted: this watch hears no more of it, and the page's next ask watches what is there then.
        if (event === 'rename') { drop(file); grew(); return; }
        log.timer ??= setTimeout(() => look(file, log), SETTLE_MS);
      });
      watcher.on('error', () => drop(file));
    }
    if (logs.length) for (const [file, log] of watched) if (asked - log.asked > UNASKED_MS) drop(file);
  }
  return { watch, drop, close: () => { for (const file of [...watched.keys()]) drop(file); } };
}
