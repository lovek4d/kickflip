// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { sweepRunDirs } from './temp-sweep.mjs';
import { makeRunDir, tmpHome } from '../shared/run-dir.mjs';
import '../shared/scratch-home.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { nodeWrites, written } from '../shared/test-helpers.mjs';

const TEMP_DIR = JSON.stringify(new URL('../shared/temp-dir.mjs', import.meta.url).href);
const TEST_RUNS = JSON.stringify(new URL('../board/test-runs.mjs', import.meta.url).href);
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
