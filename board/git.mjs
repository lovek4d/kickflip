// git run in a folder, for the board and the hub: git() holding the event loop while it runs, gitAsync() not.
import os from 'node:os';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
// A file list or a diff grows with the repo, past Node's 1 MiB default. This caps the output; only what git prints is
// held.
const maxBuffer = 256 * 1024 * 1024;

export const git = (cwd, ...args) => run(cwd, args, {});
// git in its own process group, so a signal to its caller's group passes it by: the hub's SIGTERM to a board server's
// group, stopping it for new code, never cuts off the worktree a start is making
// (docs/adr/2026-12-11-1925-a-stopping-board-server-starts-nothing-and-holds-a-start-it-cut-off.md).
export const gitApart = (cwd, ...args) => run(cwd, args, { detached: true });
function run(cwd, args, options) {
  // core.commentChar=';' keeps a message line starting with # (an older "#N: ..." subject, or a ref wrapped to a line's
  // start): git's default cleanup strips such lines when it rewrites a message.
  const r = spawnSync('git', ['-C', cwd, '-c', 'core.commentChar=;', ...args], { encoding: 'utf8', maxBuffer, ...options });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.error?.message || r.stderr || '').trim().split('\n')[0] || killedWords(r) };
}
// A git killed by a signal writes nothing: its error is the signal, as node saw it, or as a shell's exit code over 128
// gives it.
const killedWords = ({ signal, status }) => {
  const name = signal ?? Object.keys(os.constants.signals).find((s) => os.constants.signals[s] === status - 128);
  return name ? `git killed by ${name}` : '';
};

// git as git() runs it, without holding the event loop while it runs, for the hub (hub/leftovers.mjs). → a promise of
// {ok, out, err}
export async function gitAsync(cwd, ...args) {
  const r = await execFileAsync('git', ['-C', cwd, '-c', 'core.commentChar=;', ...args], { encoding: 'utf8', maxBuffer }).then((x) => ({ ...x, ok: true }), (e) => ({ ok: false, stdout: e.stdout, stderr: e.stderr || e.message }));
  return { ok: r.ok, out: (r.stdout || '').trim(), err: (r.stderr || '').trim().split('\n')[0] };
}

// Whether the repo at dir has an origin, which a land on its base branch then pushes to. → a promise of true or false
export const hasOrigin = async (dir) => (await gitAsync(dir, 'remote', 'get-url', 'origin')).ok;
