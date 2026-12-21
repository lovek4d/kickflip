// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tempDir } from './temp-dir.mjs';

const script = `import { tempDir } from ${JSON.stringify(new URL('./temp-dir.mjs', import.meta.url).href)};
console.log(tempDir('signalled-'));
setInterval(() => {}, 1000);
`;

// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
// A test process as one run by hand is: its TMPDIR no run folder, and its HOME this test's, so nothing reaches the account's.
test('a test process run by hand makes its temp dirs in a run folder of its pid, which goes with it, and a killed one leaves only that', async () => {
  const home = tempDir('by-hand-');
  const start = async () => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HOME: home, TMPDIR: home } });
    const dir = await new Promise((resolve) => child.stdout.setEncoding('utf8').once('data', (d) => resolve(d.trim())));
    const run = path.dirname(dir);
    assert.equal(path.dirname(run), path.join(home, '.claude', 'kickflip', 'tmp'));
    assert.ok(path.basename(run).startsWith(`run-${child.pid}-`));
    return { run, end: (signal) => new Promise((resolve) => { child.once('exit', resolve); child.kill(signal); }) };
  };
  const ended = await start();
  await ended.end('SIGTERM');
  assert.equal(fs.existsSync(ended.run), false);
  const killed = await start();
  await killed.end('SIGKILL');
  assert.ok(fs.existsSync(killed.run));
  assert.deepEqual(fs.readdirSync(home), ['.claude'], 'nothing is straight in the temp dir');
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`a process ended by ${signal} removes the temp dirs it made, and still ends by that signal`, async () => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    const dir = await new Promise((resolve) => child.stdout.setEncoding('utf8').once('data', (d) => resolve(d.trim())));
    assert.ok(fs.existsSync(dir));
    const ended = new Promise((resolve) => child.once('exit', (code, sig) => resolve(sig)));
    child.kill(signal);
    assert.equal(await ended, signal);
    assert.equal(fs.existsSync(dir), false);
  });
}
