// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { sweepRunDirs, sweepUserTemp } from './temp-sweep.mjs';
import { makeRunDir, tmpHome } from '../shared/run-dir.mjs';
import { home } from '../shared/scratch-home.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { nodeWrites, untilTestEnds, written } from '../shared/test-helpers.mjs';

const TEMP_DIR = JSON.stringify(new URL('../shared/temp-dir.mjs', import.meta.url).href);
const TEST_RUNS = JSON.stringify(new URL('../board/test-runs.mjs', import.meta.url).href);
const firstLine = (child) => new Promise((resolve) => child.stdout.setEncoding('utf8').once('data', (d) => resolve(d.trim())));
const killed = (child) => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGKILL'); });

test("a test run killed outright leaves its folder, and the next sweep removes it, leaving a live run's", async () => {
  const tree = tempDir('tree-');
  // The run's test writes the folder it made in this file.
  const made = path.join(tree, 'made');
  fs.writeFileSync(path.join(tree, 'hold.test.mjs'), `import test from 'node:test';
import { tempDir } from ${TEMP_DIR};
test('holds', () => {
  ${nodeWrites(made, "tempDir('left-')")}
  return new Promise(() => setInterval(() => {}, 1 << 30));
});
`);
  const starter = spawn(process.execPath, ['--input-type=module', '-e', `import { nodeTests } from ${TEST_RUNS};
await nodeTests(${JSON.stringify(tree)});`], { stdio: ['ignore', 'ignore', 'inherit'] });
  const left = await written(made);
  const run = path.dirname(left);
  assert.equal(path.dirname(run), tmpHome());
  assert.ok(path.basename(run).startsWith(`run-${starter.pid}-`));
  const live = makeRunDir();

  assert.deepEqual(await sweepRunDirs(), { removed: [], failed: [] }, 'a run still going keeps its folder');
  await killed(starter);
  assert.ok(fs.existsSync(left), 'a run killed outright leaves its folder');
  assert.deepEqual(await sweepRunDirs(), { removed: [run], failed: [] });
  assert.equal(fs.existsSync(run), false);
  assert.ok(fs.existsSync(live));
});

const DAY = 86400_000;
const NOW = Date.now();
const age = (dir, days) => { const t = new Date(NOW - days * DAY); fs.utimesSync(dir, t, t); };

test("the sweep of the user temp folder removes kickflip's old folders no process holds, and once none is left, never looks again", async (t) => {
  const userTemp = tempDir('user-temp-');
  const old = (name, days = 2) => { const dir = path.join(userTemp, name); fs.mkdirSync(path.join(dir, 'in'), { recursive: true }); age(dir, days); return dir; };
  const gone = ['kr-abc123', 'board-AbC123', 'hub-test-abcdef', 'shared-chrome-abcdef', 'kickflip-base-123-abcdef', 'kickflip-base-abcdef', 'kickflip-offer-abcdef'].map((name) => old(name));
  const foreign = ['TemporaryDirectory.abcdef', 'com.google.Chrome.abcdef', 'tmp.abcdefghij', 'keyboard-abcdef', 'board-abcdefg', 'someone-abcdef'].map((name) => old(name));
  const file = path.join(userTemp, 'kr-afile1');
  fs.writeFileSync(file, '');
  age(file, 2);
  // Names of this run's own: the sweep looks for a folder's name in every process, another run of this test included.
  const [byEnv, byFile] = [1, 2].map(() => old(`kr-${randomBytes(3).toString('hex')}`));
  const young = old('kr-young1', 0.5);
  const holders = [
    spawn(process.execPath, ['-e', `console.log('up'); ${untilTestEnds()}`], { env: { ...process.env, TMPDIR: byEnv }, stdio: ['ignore', 'pipe', 'inherit'] }),
    spawn(process.execPath, ['-e', `console.log('up'); ${untilTestEnds()}`], { cwd: path.join(byFile, 'in'), stdio: ['ignore', 'pipe', 'inherit'] }),
  ];
  t.after(() => holders.forEach((h) => h.kill('SIGKILL')));
  await Promise.all(holders.map(firstLine));

  const first = await sweepUserTemp({ userTemp });
  assert.deepEqual(first.removed.sort(), gone.sort());
  assert.deepEqual(first.failed, []);
  for (const dir of [...foreign, file, byEnv, byFile, young]) assert.ok(fs.existsSync(dir), `${path.basename(dir)} stays`);

  await Promise.all(holders.map(killed));
  age(young, 2);
  assert.deepEqual((await sweepUserTemp({ userTemp })).removed.sort(), [byEnv, byFile, young].sort(), 'those it kept go on a later sweep');
  const after = old('kr-after1');
  assert.deepEqual((await sweepUserTemp({ userTemp })).removed, [], 'the one that left nothing was the last');
  assert.ok(fs.existsSync(after));
});

test("a hub under another HOME, a test's or a copy, leaves the user temp folder alone", async () => {
  assert.equal(process.env.HOME, home);
  assert.deepEqual(await sweepUserTemp(), { removed: [], failed: [] });
});
