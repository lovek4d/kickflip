// Which previews stop while the Mac is busy, and the ones that did (try.mjs).
// [A busy Mac stops previews nobody is using](../docs/adr/2026-12-31-2209-a-busy-mac-stops-previews-nobody-is-using.md)
export const IDLE_MS = 10 * 60_000;

// Of runs, those whose server may stop now, the longest unused first: up, with no connection open through its relay
// (try-relay.mjs, which keeps open and used), and unused for IDLE_MS. An app's build is never up with a server.
export const idlePreviews = (runs, now) => runs
  .filter((run) => run.ready && !run.stopped && !run.ending && !run.open && now - run.used >= IDLE_MS)
  .sort((a, b) => a.used - b.used);

// Whether a process other than this hub is connected to the app's own port, as a run or a test on this host is.
export async function connectedTo(port, exec) {
  let listed;
  try { listed = (await exec('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-Fpn'], { encoding: 'utf8' })).stdout; }
  // lsof exits 1 when it lists nothing.
  catch (e) { if (e.code === 1) return false; throw e; }
  let pid;
  return listed.split('\n').some((line) => {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    return pid !== process.pid && line.startsWith('n') && line.includes('->') && line.endsWith(`:${port}`);
  });
}

// The preview of runs to stop now, or undefined. held(run): whether work under way leaves it for now.
export async function idlest(runs, { now, exec, held, log }) {
  for (const run of idlePreviews(runs, now())) {
    if (held(run)) continue;
    try { if (await connectedTo(run.port, exec)) { run.used = now(); continue; } }
    catch (e) { log(`build /${run.board.route} ${run.key}: ${e.message}`); continue; }
    // A visit or a Kill may have come while its port was read.
    if (idlePreviews([run], now()).length) return run;
  }
}

// The previews stopped for a busy Mac: each keeps its try port, where its relay says it is starting and a page's visit
// starts it. open and close: a run's try port (try-open.mjs). wake(preview): starts it again. waits(preview): what that
// start waits on, if anything.
export function sleepingPreviews({ open, close, wake, waits, idOf, log }) {
  const asleep = new Map(); // run id → preview
  return {
    values: () => [...asleep.values()],
    // The preview of key, made here if it has none, its port not yet open (listen).
    add(board, key, worktree) {
      const id = idOf(board, key);
      if (!asleep.has(id)) {
        const preview = { board, key, worktree, asleep: true, ready: true, stopped: false, left: new AbortController(), waking: false };
        asleep.set(id, Object.assign(preview, { wake: () => wake(preview), waits: () => waits(preview) }));
      }
      return asleep.get(id);
    },
    // Opens preview's port, once, unless it has been ended since it was added. One that fails is tried again.
    async listen(preview) {
      if (asleep.get(idOf(preview.board, preview.key)) !== preview) return;
      preview.opening ||= open(preview).catch((e) => {
        preview.opening = null;
        log(`build /${preview.board.route} ${preview.key}: ${e.message}`);
      });
      await preview.opening;
    },
    // Forgets the preview under id, if any, and closes its relay. keepPort: its build holds the port now.
    async end(id, { keepPort = false } = {}) {
      const preview = asleep.get(id);
      if (!preview) return;
      asleep.delete(id);
      preview.stopped = true;
      preview.keepPort = keepPort;
      await close(preview);
    },
  };
}
