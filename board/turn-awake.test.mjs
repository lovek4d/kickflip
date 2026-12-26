// docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md
// The hold on the Mac's idle sleep that goes with the host's turn. A stand-in for caffeinate on the PATH only stays up,
// so ps lists the holds there are; the real `caffeinate -w <pid>` returns once a process has ended.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { holdingTurn } from './turn-line.mjs';
import { holdAwake } from '../hub/awake.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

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
const ended = (pids) => Promise.all(pids.map((pid) => promisify(execFile)('/usr/bin/caffeinate', ['-w', pid])));
// Puts the stand-in first on the PATH. → the pids of the holds this process has through it.
function standIn(dir) {
  const stand = path.join(dir, 'caffeinate');
  fs.writeFileSync(stand, '#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n', { mode: 0o755 });
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  return () => running(`${stand} -i -w ${process.pid}`);
}

test('the turn holds the Mac from idle sleep while its job runs, ending it as the job ends or fails; a waiting job holds nothing', { skip }, async (t) => {
  const holds = standIn(home(t));
  const started = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const over = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const first = holdingTurn('T-1', async () => { started.resolve(); await over.promise; });
  await started.promise;
  const held = holds();
  assert.equal(held.length, 1);
  const waits = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  let next = [];
  const second = holdingTurn('T-2', async () => { next = holds().filter((pid) => !held.includes(pid)); throw new Error('the job failed'); }, { onWait: () => waits.resolve() });
  await waits.promise;
  assert.deepEqual(holds(), held, 'the waiting job holds nothing');
  over.resolve();
  await first;
  await assert.rejects(second, /the job failed/);
  assert.equal(next.length, 1);
  await ended([...held, ...next]);
});

test('a job inside a turn takes no second hold', { skip }, async (t) => {
  const holds = standIn(home(t));
  let held = [];
  await holdingTurn('T-1', () => holdingTurn('T-1', async () => { held = holds(); }));
  assert.equal(held.length, 1);
  await ended(held);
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
