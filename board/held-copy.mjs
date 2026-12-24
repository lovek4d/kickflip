// A test's hold on the copy of node_modules into a worktree (node-modules-clone.mjs).
import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { copies } from './node-modules-clone.mjs';

// Runs cp once a line arrives on stdin, so a line sent before the shell reads it still counts.
const HELD = 'read go && exec "$0" "$@"';

// Holds the next copy before its cp runs, so it can't finish before the test stops it, or lets it go on with goOn: no
// signal sent to a cp already running is sure to beat it, however small the folder. execFile starts its process through
// ChildProcess.prototype.spawn, which Node's types leave out. → a promise of the held process
export async function holdCopy(t) {
  const proto = /** @type {any} */ (ChildProcess.prototype);
  const { spawn } = proto;
  const held = t.mock.method(proto, 'spawn', function (options) {
    const copying = options.args.at(-1).includes('node_modules.cloning-');
    return spawn.call(this, copying ? { ...options, file: '/bin/sh', args: ['sh', '-c', HELD, options.file, ...options.args.slice(1)] } : options);
  });
  let listener;
  t.after(() => copies.off('copy', listener));
  const cp = await new Promise((resolve) => {
    listener = (started) => {
      held.mock.restore();
      t.after(() => started.kill('SIGKILL'));
      resolve(started);
    };
    copies.once('copy', listener);
  });
  assert.equal(cp.spawnfile, '/bin/sh', 'the copy is the held one');
  return cp;
}

export const goOn = (cp) => cp.stdin.end('go\n');
