// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { tapFailures } from '../board/tap-failures.mjs';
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

// docs/adr/2026-12-25-1108-no-test-starts-the-real-claude-or-reaches-the-clone.md
// Runs a test file of its own, whose one test holds body, as the node test runner does, with nothing of this test's
// stand-in in its env but a PATH and HOME that hold an "account's" claude, itself a stand-in.
const sessions = new URL('../hub/sessions.mjs', import.meta.url);
function runTest(name, body, more = {}) {
  const account = tempDir('account-');
  const bin = path.join(account, '.local', 'bin');
  const real = path.join(account, 'real-ran');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\n: > '${real}'\n`, { mode: 0o755 });
  const file = path.join(account, `${name}.test.mjs`);
  fs.writeFileSync(file, `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import ${JSON.stringify(new URL('./temp-dir.mjs', import.meta.url).href)};
import { claudeBin } from ${JSON.stringify(sessions.href)};
test('starts what it starts', () => { ${body} });
`);
  const { NODE_TEST_CONTEXT: _, KICKFLIP_CLAUDE: __, KICKFLIP_TEST_HOME: ___, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { cwd: account, encoding: 'utf8',
    env: { ...env, HOME: account, PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`, ...more } });
  return { status: r.status, out: r.stdout, failures: tapFailures(r.stdout, account), real: fs.existsSync(real) };
}

test("a test that starts claude with no stand-in of its own never reaches the account's, and fails by its file's name though its own checks pass", () => {
  for (const [name, start] of [
    ['through-claude-bin', "spawnSync(claudeBin(), ['-p', 'hi'])"],
    ['by-name', "spawnSync('claude', ['-p', 'hi'])"],
    ['unset', "delete process.env.KICKFLIP_CLAUDE; spawnSync(claudeBin(), ['-p', 'hi'])"],
    ['from-a-child', `spawnSync(process.execPath, ['-e', "require('node:child_process').spawnSync('claude')"])`],
  ]) {
    const r = runTest(name, `${start};`);
    assert.equal(r.real, false, name);
    assert.notEqual(r.status, 0, name);
    assert.match(r.out, /^ *ok 1 - starts what it starts$/m, name);
    assert.ok(r.failures.some((f) => f.text.includes(`${name}.test.mjs started claude with no stand-in of its own`)), r.out);
  }
});

test('a test that starts no claude passes, as does one with a stand-in of its own', () => {
  assert.equal(runTest('starts-none', 'assert.notEqual(claudeBin(), "claude");').status, 0);
  assert.equal(runTest('own', 'assert.equal(spawnSync(claudeBin()).status, 0);', { KICKFLIP_CLAUDE: '/usr/bin/true' }).status, 0);
});

for (const signal of['SIGTERM', 'SIGINT']) {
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
