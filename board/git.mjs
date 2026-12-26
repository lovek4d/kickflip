// git run in a folder, for the board and the hub: git() holding the event loop while it runs, gitApart() and gitAsync()
// not.
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { spawnAndWait } from '../shared/waiting-command.mjs';

const execFileAsync = promisify(execFile);
// A file list or a diff grows with the repo, past Node's 1 MiB default. This caps the output; only what git prints is
// held.
const maxBuffer = 256 * 1024 * 1024;

// core.commentChar=';' keeps a message line starting with # (an older "#N: ..." subject, or a ref wrapped to a line's
// start): git's default cleanup strips such lines when it rewrites a message.
const argsIn = (cwd, args) => ['-C', cwd, '-c', 'core.commentChar=;', ...args];
// → {ok, out, err: its error's first line, whole: its whole error}
const answerOf = (r) => {
  const whole = (r.error?.message || r.stderr || '').trim() || killedWords(r);
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: whole.split('\n')[0], whole };
};
export const git = (cwd, ...args) => answerOf(spawnAndWait('git', argsIn(cwd, args), { encoding: 'utf8', maxBuffer }));
// git in its own process group, so a signal to its caller's group passes it by: the hub's SIGTERM to a board server's
// group, stopping it for new code, never cuts off the worktree a start is making
// (docs/adr/2026-12-11-1925-a-stopping-board-server-starts-nothing-and-holds-a-start-it-cut-off.md). It holds no event
// loop. → a promise of git()'s answer
export const gitApart = (cwd, ...args) => new Promise((resolve) => {
  const child = spawn('git', argsIn(cwd, args), { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  child.once('error', (error) => resolve(answerOf({ status: null, error })));
  child.once('close', (status, signal) => resolve(answerOf({ status, signal, stdout, stderr })));
});
// A git killed by a signal writes nothing: its error is the signal, as node saw it, or as a shell's exit code over 128
// gives it.
const killedWords = ({ signal, status }) => {
  const name = signal ?? Object.keys(os.constants.signals).find((s) => os.constants.signals[s] === status - 128);
  return name ? `git killed by ${name}` : '';
};

// The line of a failed push's whole error that says why, for its thread line: git's rejected line, its error: or fatal:
// line or the remote's, or ssh's own. A push also prints where it pushed ("To <url>"), hints, and "failed to push some
// refs", which say nothing; with none of the others it says so, over the whole error folded.
const PUSH_REASON = /^\s*! \[|^(remote: )?(error|fatal): (?!failed to push some refs)|^ssh: |Permission denied/i;
export const pushReason = (whole) => {
  const lines = whole.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => PUSH_REASON.test(l)) ?? (lines.length === 1 && !lines[0].startsWith('To ') ? lines[0] : 'git gave no reason');
};

// git as git() runs it, without holding the event loop while it runs, stopped if signal aborts first.
// → a promise of {ok, out, err, stopped: whether signal stopped it}
/** @param {AbortSignal | undefined} signal @param {string} cwd @param {string[]} args */
export async function gitUnless(signal, cwd, ...args) {
  const r = await execFileAsync('git', argsIn(cwd, args), { encoding: 'utf8', maxBuffer, signal }).then((x) => ({ ...x, ok: true, stopped: false }),
    (e) => ({ ok: false, stdout: e.stdout, stderr: e.stderr || e.message, stopped: e.name === 'AbortError' }));
  return { ok: r.ok, out: (r.stdout || '').trim(), err: (r.stderr || '').trim().split('\n')[0], stopped: r.stopped };
}
// gitUnless with nothing to stop it, for what never leaves this host. → a promise of {ok, out, err}
export async function gitAsync(cwd, ...args) {
  const { ok, out, err } = await gitUnless(undefined, cwd, ...args);
  return { ok, out, err };
}

// Whether the repo at dir has an origin, which a land on its base branch then pushes to. → a promise of true or false
export const hasOrigin = async (dir) => (await gitAsync(dir, 'remote', 'get-url', 'origin')).ok;
