// git run in a folder, for the board and the hub: git() holding the event loop while it runs, gitAsync() not.
import os from 'node:os';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function git(cwd, ...args) {
  // core.commentChar=';' keeps a message line starting with # (an older "#N: ..." subject, or a ref wrapped to a line's
  // start): git's default cleanup strips such lines when it rewrites a message.
  const r = spawnSync('git', ['-C', cwd, '-c', 'core.commentChar=;', ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim().split('\n')[0] || killedWords(r) };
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
  const r = await execFileAsync('git', ['-C', cwd, '-c', 'core.commentChar=;', ...args], { encoding: 'utf8' }).then((x) => ({ ...x, ok: true }), (e) => ({ ok: false, stdout: e.stdout, stderr: e.stderr || e.message }));
  return { ok: r.ok, out: (r.stdout || '').trim(), err: (r.stderr || '').trim().split('\n')[0] };
}
