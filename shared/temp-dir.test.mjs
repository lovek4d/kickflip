// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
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

// What a process that takes a temp dir reads of its HOME: the usage gate, and the name git commits under.
const reads = `import { execFileSync } from 'node:child_process';
import ${JSON.stringify(new URL('./temp-dir.mjs', import.meta.url).href)};
import { readUsageGate } from ${JSON.stringify(new URL('./usage-gate.mjs', import.meta.url).href)};
const author = execFileSync('git', ['var', 'GIT_AUTHOR_IDENT'], { encoding: 'utf8' });
console.log(JSON.stringify({ home: process.env.HOME, paused: readUsageGate().paused, author }));
`;

// docs/adr/2026-12-24-1822-a-test-process-has-a-home-of-its-own.md
test('a test process that takes a temp dir has a HOME of its own, so no usage or setting of the account reaches it, and one a test starts keeps the HOME the test names', () => {
  const account = tempDir('account-');
  const kickflip = path.join(account, '.claude', 'kickflip');
  fs.mkdirSync(kickflip, { recursive: true });
  const five_hour = { used_percentage: 99, resets_at: new Date(Date.now() + 3600_000).toISOString() };
  fs.writeFileSync(path.join(kickflip, 'usage.json'), JSON.stringify({ claude: { five_hour, at: new Date().toISOString() } }));
  fs.writeFileSync(path.join(kickflip, 'settings.json'), JSON.stringify({ paused_until: 'forever' }));
  fs.writeFileSync(path.join(account, '.gitconfig'), '[user]\n\tname = the account\n\temail = account@example.invalid\n');
  const read = (more) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', reads], { env: { ...process.env, HOME: account, ...more }, encoding: 'utf8' }));

  const own = read({ KICKFLIP_TEST_HOME: undefined });
  assert.notEqual(own.home, account);
  assert.equal(own.paused, false);
  assert.match(own.author, /^kickflip test <test@example\.invalid>/);

  const named = read({});
  assert.deepEqual([named.home, named.paused], [account, true]);
  assert.match(named.author, /^the account <account@example\.invalid>/);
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
