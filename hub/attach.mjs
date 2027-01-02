// [kickflip attach opens any board's orchestrator, and no board is the hub board](../docs/adr/2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md)
// `kickflip attach <board>`: this terminal on the board's own orchestrator, which it starts first when none runs. It
// never makes the calling session the orchestrator.
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withKickflip } from '../shared/board-cli.mjs';
import { readUsageGate } from '../shared/usage-gate.mjs';
import { readManifest } from './boards.mjs';
import { SIGN_IN_FIRST } from '../shared/run-log.mjs';
import { NEVER_SIGNED_IN, claudeEnv, loggedOutRoutes } from './claude-login.mjs';
import { liveSessions } from './live.mjs';
import { SessionError, claudeBin, isLoggedOut, refuseLive, sessionOf, shortId } from './sessions.mjs';

// Runs `claude attach` on the background session with this short id, until the owner detaches. → {status}
function attachSession(short) {
  const env = claudeEnv();
  env.PATH = withKickflip(env.PATH);
  // A terminal's Ctrl-C or Ctrl-\ signals both processes; this one has to outlive claude to hand back its exit code.
  const ignore = () => {};
  process.on('SIGINT', ignore).on('SIGQUIT', ignore);
  const settle = () => process.off('SIGINT', ignore).off('SIGQUIT', ignore);
  return new Promise((resolve, reject) => {
    const child = spawn(claudeBin(), ['attach', short], { env, stdio: 'inherit' });
    child.on('error', (e) => { settle(); reject(new SessionError(e.message, 'failed')); });
    child.on('close', (code) => { settle(); resolve({ status: code ?? 1 }); });
  });
}

// Starts the route's orchestrator in a process of its own (attach-start.mjs), apart from this terminal's signals, so the
// start goes on and is recorded when this process ends first.
function startApart(route) {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('./attach-start.mjs', import.meta.url)), [route], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.on('message', (/** @type {{error?: string, reason?: string}} */ answer) => (answer.error === undefined ? resolve(undefined) : reject(new SessionError(answer.error, answer.reason))));
    child.on('error', (e) => reject(new SessionError(e.message, 'failed')));
    child.on('exit', (code, signal) => reject(new SessionError(`its start ended with no answer (${signal ?? `exit ${code}`})`, 'failed')));
  });
}

// Says "Waking up…" at once while run() goes, counting the seconds in place in a terminal. Ctrl-C ends the wait alone.
async function wakingUp(route, run, out = process.stdout) {
  const began = Date.now();
  const leave = () => {
    out.write(`${out.isTTY ? '\n' : ''}/${route}'s orchestrator is still starting; kickflip attach ${route} opens it\n`);
    process.exit(130);
  };
  // Ahead of the words, so a Ctrl-C on seeing them is always heard here.
  process.on('SIGINT', leave);
  out.write(out.isTTY ? 'Waking up…' : 'Waking up…\n');
  // poll: none (it only draws the seconds, and ends with the wait)
  const count = out.isTTY && setInterval(() => out.write(`\r\x1b[2KWaking up… ${Math.round((Date.now() - began) / 1000)} s`), 1000);
  try { await run(); } finally {
    process.off('SIGINT', leave);
    if (count) { clearInterval(count); out.write('\n'); }
  }
}

// What holds the start of route's orchestrator: the login is out, or Claude's usage limit is reached. → words, or null
function holdOf(route, loggedOut, gate) {
  if (loggedOut.has(NEVER_SIGNED_IN)) return SIGN_IN_FIRST;
  if (isLoggedOut({ route }, loggedOut)) return 'Claude is logged out. Reauth on the hub page logs it back in.';
  return gate.limit_resets_at ? `Claude's usage limit is reached until ${gate.limit_resets_at}.` : null;
}

// route is an open board's. Refuses one live in a terminal, and with none running, a held or failed start, by which it is.
// → `claude attach`'s {status}
/** @param {string} route @param {any} [options] */
export async function attachBoard(route, { live = liveSessions, start = startApart, attach = attachSession, waking = wakingUp, loggedOut = loggedOutRoutes(), gate = readUsageGate() } = {}) {
  const recorded = () => sessionOf(readManifest(), route);
  const rec = recorded();
  if (rec) {
    const record = (await live())?.get(rec.session);
    if (record?.kind === 'bg') return attach(record.jobId || shortId(rec.session));
    await refuseLive(rec, live);
  }
  const held = holdOf(route, loggedOut, gate);
  if (held) throw new SessionError(`/${route}'s orchestrator can't start. ${held}`, 'held');
  try { await waking(route, () => start(route)); } catch (e) {
    throw new SessionError(`/${route}'s orchestrator didn't start: ${e.message}`, e.reason);
  }
  return attach(shortId(recorded().session));
}
