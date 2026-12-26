// The hub restarts itself once the code it runs is whole on disk
// (docs/adr/2026-11-06-0010-the-hub-restarts-itself-on-a-done-signal-from-whatever-brought-the-code.md). A clone's
// restarter() → {check(), restartNow()}: check() restarts when HEAD has moved since the hub started, no git operation is
// running in the clone, and the hub's code files match HEAD, so a pull or rebase in progress and hand edits never restart
// it. restartNow() is the npm side: the hub's own `kickflip update --no-restart` finished. Either first takes its turn
// in the host's line, where turn is given, one entry whatever newer code arrives meanwhile
// (docs/adr/2026-12-24-0230-a-hub-restart-for-new-code-takes-its-turn-in-the-line.md). Holding it, it waits while idle()
// names what holds it, saying so once per reason, and each check restarts once nothing does
// (docs/adr/2026-11-16-1500-new-code-restarts-on-a-busy-board-once-no-land-is-landing.md). Each
// restarts once per new code; a restart that fails logs why once and leaves the Hub row's Restart hub.
import fs from 'node:fs';
import path from 'node:path';
import { gitAsync } from '../board/git.mjs';

const OPERATION_MARKERS = ['index.lock', 'MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];

// git's output for args in root; it rejects when git fails.
const gitIn = (root) => async (...args) => {
  const { ok, out, err } = await gitAsync(root, ...args);
  if (!ok) throw new Error(err);
  return out;
};

// → a promise, once it has read the HEAD the hub started on, of {check(), restartNow(), close()}; check and restartNow resolve once they have restarted or not, or wait in the line.
// close() takes a waiting entry out of the line and ends the restarting → release(), which lets a held turn go. files:
// the hub's code files from root (boards.mjs hubCode); restart(why) → null | why it failed, where why is the stop's for
// the hub's audit; turn({signal, onWait(words)}) → {release()} once the turn is this restart's; idle() → what holds a
// restart, or null.
export async function restarter({ root, files, restart, turn = null, idle = async () => null, log = /** @type {(line: string) => void} */ (() => {}), git = gitIn(root) }) {
  const clone = fs.existsSync(path.join(root, '.git'));
  let unreadable = false;
  // HEAD, or null when git can't say; that is logged once and the hub carries on without restarting itself.
  async function head() {
    try { const sha = (await git('rev-parse', 'HEAD')).trim(); unreadable = false; return sha; } catch (e) {
      if (!unreadable) log(`self-restart can't read HEAD: ${e.message.split('\n')[0]}`);
      unreadable = true;
      return null;
    }
  }
  const startedAt = clone ? await head() : null;
  let attempted = null;

  function attempt({ code, why, stop }) {
    if (attempted === code) return;
    attempted = code;
    log(`restarting the hub: ${why}`);
    const failure = restart(stop);
    if (failure) { log(`hub restart failed: ${failure}`); leave(); }
  }

  const gitBusy = () => OPERATION_MARKERS.some((m) => fs.existsSync(path.join(root, '.git', m)));
  const filesMatchHead = async () => {
    try { await git('diff', '--quiet', 'HEAD', '--', ...files); return true; } catch { return false; }
  };

  // The new code a restart is due for, {code, why, stop}, or null: why for hub.log, stop for the hub's audit.
  let installed = null;
  async function due() {
    if (installed) return installed;
    if (!clone || gitBusy()) return null;
    const now = await head();
    // A git operation that began while these ran holds the restart, as one before them does.
    if (now === null || startedAt === null || now === startedAt || !await filesMatchHead() || gitBusy()) return null;
    return { code: now, why: `HEAD moved to ${now.slice(0, 7)} and the hub's files match it`, stop: `new code at ${now.slice(0, 7)}` };
  }

  // This restart's entry in the line, {left, release}: release is null while it waits.
  let place = null;
  let closed = false;
  async function leave() {
    const mine = place;
    place = null;
    mine?.left.abort();
    await mine?.release?.();
  }
  function join() {
    const mine = place = { left: new AbortController(), release: null };
    turn({ signal: mine.left.signal, onWait: (words) => log(`new hub code waits to restart, ${words}`) })
      .then(({ release }) => {
        if (place !== mine) return release();
        mine.release = release;
        return check();
      })
      .catch(async (e) => {
        if (place !== mine) return;
        await leave();
        log(`hub restart could not take its turn: ${e.message}`);
      });
  }

  let waitedFor = null;
  async function check() {
    const next = await due();
    if (closed) return;
    // Its turn came with nothing due, such as during a rebase: it holds up no one else's work.
    if (!next) { if (place?.release) await leave(); return; }
    if (attempted === next.code) return;
    if (turn && !place) return join();
    if (place && !place.release) return;
    const held = await idle();
    if (closed) return;
    if (held) {
      if (waitedFor !== held) log(`new hub code waits to restart, since ${held}`);
      waitedFor = held;
      return;
    }
    waitedFor = null;
    attempt(next);
  }

  function restartNow() {
    installed = { code: `npm-${Date.now()}`, why: 'kickflip update finished', stop: 'kickflip update finished' };
    return check();
  }

  function close() {
    closed = true;
    if (!place?.release) leave();
    return leave;
  }

  return { check, restartNow, close };
}
