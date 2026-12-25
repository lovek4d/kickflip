// [A stopping board takes no new work and has 15 seconds to finish](../docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md)
// The one way the hub ends a site's server (hub.mjs), its own child or one a hub before it left: SIGTERM to the server
// alone, so a git or gh it waits on finishes, then to its process group once it has exited. One still running after
// STOP_CAP is killed with its group, and what it still ran is logged and, for a board, written to the board's audit
// (call server-stop), where the forced stops are counted.
import { setTimeout as sleep } from 'node:timers/promises';
import { audit, boardAudit } from '../shared/audit.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { isBoardSite } from './boards.mjs';

export const STOP_CAP = 15_000;
// How long the board has to say what it still runs, once its time is up.
const SAY_WITHIN = 1000;
// The longest the hub's own stop waits (hub.mjs shutdown): a server's, with its last words, and a second for the hub's
// own end. launchd kills a hub that is still there 20 seconds after its SIGTERM.
export const STOP_WITHIN = STOP_CAP + SAY_WITHIN + 1000;
// How long a server's group has to end once the server has: nothing waits on what is left in it.
const GROUP_GRACE = 5000;

const send = (pid, signal) => { try { process.kill(pid, signal); } catch { /* it is gone */ } };

// What the board on port still runs, by name, or null when it doesn't say.
/** @param {number} port @returns {Promise<string[] | null>} */
async function runningOn(port) {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/_claude/running`, { signal: AbortSignal.timeout(SAY_WITHIN) });
    return (await answer.json()).running;
  } catch { return null; }
}

// Resolves once pid has exited, for a server that is no child of this process.
/** @param {number} pid */
export async function gone(pid) { while (pidAlive(pid)) await sleep(50); }

// pid: the server's, which leads its group; exited: a promise of its exit; cap: STOP_CAP but in a test. Resolves once
// it has exited.
/** @param {{pid: number, exited: Promise<any>, route: string, site: any, log: (...parts: any[]) => void, cap?: number, now?: () => number}} stop */
export async function stopServer({ pid, exited, route, site, log, cap = STOP_CAP, now = Date.now }) {
  const began = performance.now();
  let out = false;
  const exit = exited.then(() => { out = true; });
  const time = new AbortController();
  send(pid, 'SIGTERM');
  await Promise.race([exit, sleep(cap, undefined, { signal: time.signal }).catch(() => {})]);
  time.abort();
  if (!out) {
    const running = isBoardSite(site) ? await runningOn(site.port) : null;
    if (!out) {
      send(-pid, 'SIGKILL');
      const waited = Math.round(performance.now() - began);
      const still = running?.length ? `still running: ${running.join(', ')}` : running ? 'nothing named was still running' : "it didn't say what was still running";
      log(`${route} (pid ${pid}) didn't stop within ${cap / 1000} s, so it was killed, ${still}`);
      if (isBoardSite(site)) audit(boardAudit(site.dir), { call: 'server-stop', result: 'forced', reason: `The board's server didn't stop within ${cap / 1000} seconds, ${still}.`, inputs: { route, pid, waited, running } }, { now: new Date(now()) });
      await exit;
      return;
    }
  }
  send(-pid, 'SIGTERM');
}

// Resolves once the process group pgid has no member and port answers nothing (probe): a server's group outlives its
// leader while a child still holds the port. A group still there after GROUP_GRACE is sent SIGKILL; after twice that the
// wait ends and the start's port check names whoever still holds the port.
/** @param {number} pgid @param {number} port @param {(port: number) => Promise<boolean>} probe */
export async function groupExit(pgid, port, probe) {
  const start = performance.now();
  let killed = false;
  while (pidAlive(-pgid) || await probe(port)) {
    const waited = performance.now() - start;
    if (waited >= 2 * GROUP_GRACE) return;
    if (waited >= GROUP_GRACE && !killed) { killed = true; send(-pgid, 'SIGKILL'); }
    await sleep(50);
  }
}
