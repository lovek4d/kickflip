// docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md
// The hold on the Mac's idle sleep that goes with the host's turn. A stand-in for caffeinate on the PATH only stays up,
// and says when it is, in a file written whole (docs/adr/2026-12-24-0443-a-test-takes-a-value-from-a-whole-file.md);
// the real caffeinate is read from ps.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { holdingTurn } from './turn-line.mjs';
import { holdAwake } from '../hub/awake.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { ended, untilTestEnds, written } from '../shared/test-helpers.mjs';

const skip = process.platform !== 'darwin' && 'only macOS has caffeinate';

function home(t) {
  const dir = tempDir('turn-awake-');
  const { HOME, PATH } = process.env;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = HOME; process.env.PATH = PATH; });
  return dir;
}
// → the pids of the processes whose command line holds words.
const running = (words) => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  .filter((row) => row.includes(words)).map((row) => row.trim().split(' ')[0]);
// Puts the stand-in first on the PATH. Once up, each writes the arguments it was given to a file named by its pid.
// → asked(): the holds this process has started, each listed as it starts, before its stand-in is up. up(hold): waits
// for that one's file, and fails if it has died or wasn't given a hold's arguments.
function standIn(t, dir) {
  const said = path.join(dir, 'said');
  fs.mkdirSync(said);
  fs.writeFileSync(path.join(dir, 'caffeinate'), `#!/usr/bin/env node
const fs = require('node:fs');
const file = ${JSON.stringify(`${said}/`)} + process.pid;
fs.writeFileSync(file + '.part', JSON.stringify(process.argv.slice(2)));
fs.renameSync(file + '.part', file);
${untilTestEnds()};
`, { mode: 0o755 });
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  // What node's spawn starts its process through, which its types leave out.
  const spawns = t.mock.method(/** @type {any} */ (ChildProcess.prototype), 'spawn');
  return {
    asked: () => spawns.mock.calls.filter((c) => c.arguments[0].file === 'caffeinate').map((c) => /** @type {any} */ (c.this)),
    up: async (hold) => {
      const end = () => hold.exitCode ?? hold.signalCode;
      const gone = new Promise((resolve) => {
        const over = () => resolve({ code: end(), err: `the hold ${hold.pid} died` });
        if (end() === null) hold.once('exit', over); else over();
      });
      const args = JSON.parse(await written(path.join(said, String(hold.pid)), gone));
      assert.ok(pidAlive(hold.pid), `the hold ${hold.pid} died`);
      assert.deepEqual(args, ['-i', '-w', String(process.pid)]);
    },
  };
}
const pids = (holds) => holds.map((hold) => hold.pid);

test('the turn holds the Mac from idle sleep while its job runs, ending it as the job ends or fails; a waiting job holds nothing', { skip }, async (t) => {
  const { asked, up } = standIn(t, home(t));
  const started = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const over = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const first = holdingTurn('T-1', async () => { started.resolve(); await over.promise; });
  await started.promise;
  const held = asked();
  assert.equal(held.length, 1);
  await up(held[0]);
  const waits = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  let next = [];
  const second = holdingTurn('T-2', async () => { next = asked().slice(1); await Promise.all(next.map(up)); throw new Error('the job failed'); }, { onWait: () => waits.resolve() });
  await waits.promise;
  assert.equal(asked().length, 1, 'the waiting job holds nothing');
  assert.ok(pidAlive(held[0].pid), 'the running job keeps its hold while another waits');
  over.resolve();
  await first;
  await assert.rejects(second, /the job failed/);
  assert.equal(next.length, 1);
  await ended(pids([...held, ...next]));
});

test('a job inside a turn takes no second hold', { skip }, async (t) => {
  const { asked, up } = standIn(t, home(t));
  let held = [];
  await holdingTurn('T-1', () => holdingTurn('T-1', async () => { held = asked(); await Promise.all(held.map(up)); }));
  assert.equal(held.length, 1);
  await ended(pids(held));
});

test('a killed holder takes its hold with it', { skip }, async (t) => {
  home(t);
  const code = `import { holdingTurn } from ${JSON.stringify(new URL('./turn-line.mjs', import.meta.url).href)};
    await holdingTurn('T-1', () => new Promise(() => { console.log('held'); setInterval(() => {}, 1000); }));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise((resolve) => child.stdout.once('data', resolve));
  const held = running(`caffeinate -i -w ${child.pid}`);
  assert.equal(held.length, 1);
  child.kill('SIGKILL');
  await ended(held);
});

test('a platform without caffeinate holds nothing', () => {
  const release = holdAwake(process.pid, { platform: 'linux', spawn: () => assert.fail('spawned') });
  release();
});
