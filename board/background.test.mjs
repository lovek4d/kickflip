import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { backgroundArgv, onPath, priorityArgv, scopeOptions, userScopes } from './background.mjs';
import { launchAgent } from './agents.mjs';
import { nodeTests, repoRun } from './test-runs.mjs';
import { runInTurn } from './turn.mjs';
import { fakeWrapper, wrapper } from './wrapper-fixture.mjs';
import { setBuildersNormalPriority, setTestsNormalPriority, settingsFile } from '../shared/hub-settings.mjs';
import { untilTestEnds } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// A launch links kickflip under HOME (shared/board-cli.mjs kickflipBinDir), so this file runs in a scratch one.
process.env.HOME = tempDir('background-home-');

// docs/adr/2026-11-18-0400-builds-run-at-background-priority.md
const argv = ['claude', '-p', 'Build it.'];
const scopes = (starts) => async () => starts && ['--expand-environment=no'];

test('on macOS a build runs under taskpolicy -b, at background priority', async () => {
  assert.deepEqual(await backgroundArgv(argv, { platform: 'darwin', scopes: scopes(true) }), ['taskpolicy', '-b', ...argv]);
});

test('on Linux where a systemd user scope starts, a build runs in its own scope at a fifth of the CPU and IO weight', async () => {
  assert.deepEqual(await backgroundArgv(argv, { platform: 'linux', scopes: scopes(true) }),
    ['systemd-run', '--user', '--scope', '-q', '--expand-environment=no', '-p', 'CPUWeight=20', '-p', 'IOWeight=20', ...argv]);
});

// [A systemd scope passes a command's arguments as they are](../docs/adr/2026-12-21-2105-a-systemd-scope-passes-a-commands-arguments-as-they-are.md)
test('a scope is asked to leave arguments as they are where systemd-run takes that, and asked nothing where it does not', async () => {
  const host = (accepts) => async (options) => accepts.some((a) => a.join() === options.join());
  assert.deepEqual(await scopeOptions(host([['--expand-environment=no'], []])), ['--expand-environment=no']);
  assert.deepEqual(await scopeOptions(host([[]])), [], 'a systemd before 254 refuses the flag, and expands nothing in a scope');
  assert.equal(await scopeOptions(host([])), false, 'no user scope starts');
});

test("on Linux where a user scope doesn't start, and elsewhere, a build runs at the lowest nice", async () => {
  assert.deepEqual(await backgroundArgv(argv, { platform: 'linux', scopes: scopes(false) }), ['nice', '-n', '19', ...argv]);
  assert.deepEqual(await backgroundArgv(argv, { platform: 'freebsd', scopes: scopes(true) }), ['nice', '-n', '19', ...argv]);
});

test('a host without systemd-run starts no user scope', { skip: process.platform === 'linux' && 'a Linux host may have one' }, async () => {
  assert.equal(await userScopes(), false);
});

test('onPath finds a command by name on PATH or as an executable path, and nothing for a missing or non-executable file', () => {
  const dir = tempDir('on-path-');
  try {
    const tool = path.join(dir, 'tool');
    fs.writeFileSync(tool, '#!/bin/sh\n', { mode: 0o755 });
    const plain = path.join(dir, 'plain');
    fs.writeFileSync(plain, '', { mode: 0o644 });
    assert.equal(onPath('tool', `/no/such:${dir}`), tool);
    assert.equal(onPath(tool, ''), tool);
    assert.equal(onPath('plain', dir), null);
    assert.equal(onPath(plain, ''), null);
    assert.equal(onPath('missing', dir), null);
    assert.equal(onPath(path.join(dir, 'missing'), ''), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a launched agent starts through the background wrapper, and its pid is the agent', async (t) => {
  const wrapped = fakeWrapper(t);
  const dir = tempDir('agent-background-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'claude');
  const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' });
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(init)});\n${untilTestEnds()};\n`, { mode: 0o755 });
  const { pid, sessionId } = await launchAgent({ kind: 'claude', bin, model: 'opus', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'A1.log'), sessionWait: Infinity });
  assert.equal(sessionId, 's1');
  assert.deepEqual(wrapped().map((line) => line.split(' ')[0]), [wrapper]);
  assert.ok(wrapped()[0].includes(`${bin} -p x`));
  assert.match(execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }), /claude -p x/, 'the pid is the agent, not its wrapper');
  await assert.rejects(launchAgent({ kind: 'claude', bin: path.join(dir, 'missing'), model: 'opus', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'A2.log') }), /ENOENT/,
    'a missing agent still fails its launch, not just its wrapper');
});

test("a land's test run starts through the background wrapper", async (t) => {
  const wrapped = fakeWrapper(t);
  const dir = tempDir('tests-background-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'one.test.mjs'), "import test from 'node:test';\ntest('runs', () => {});\n");
  assert.deepEqual(await nodeTests(dir), { ok: true, pass: 1, fail: 0 });
  assert.deepEqual(wrapped().map((line) => line.split(' ')[0]), [wrapper]);
  assert.match(wrapped()[0], /--test .*one\.test\.mjs/);
});

// A scratch HOME for a test that changes Hub settings. → its path
function scratchHome(t) {
  const dir = tempDir('priority-home-');
  const oldHome = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = oldHome; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

// docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md
test('a Claude agent takes the Agents priority, and a Codex one that of Builds and test suites, at either setting', async (t) => {
  const wrapped = fakeWrapper(t);
  const dir = scratchHome(t);
  execFileSync('git', ['init', '--quiet', dir]);
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }))});\n`, { mode: 0o755 });
  let launches = 0;
  // → how many of the launch went through the background wrapper
  const launch = async (kind) => {
    const before = wrapped().length;
    await launchAgent({ kind, bin, model: 'opus', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, `A${launches++}.log`), sessionWait: Infinity });
    return wrapped().length - before;
  };
  for (const agents of ['background', 'normal']) {
    for (const builds of ['background', 'normal']) {
      await setBuildersNormalPriority(agents, dir);
      await setTestsNormalPriority(builds, dir);
      assert.deepEqual([await launch('claude'), await launch('codex')], [agents === 'normal' ? 0 : 1, builds === 'normal' ? 0 : 1],
        `Agents ${agents}, Builds and test suites ${builds}`);
    }
  }
});

// docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md
test('a turn command and a benchmark, waiting or now, take the Builds and test suites priority, whatever Agents says', async (t) => {
  const wrapped = fakeWrapper(t);
  const dir = scratchHome(t);
  t.mock.method(console, 'error', () => {});
  const run = async (flags) => {
    const before = wrapped().length;
    await runInTurn(null, [process.execPath, '-e', ''], { dir, ...flags });
    // A shell line, which the wrapper starts as sh.
    await runInTurn(null, [':'], { dir, ...flags });
    return wrapped().length - before;
  };
  const kinds = [{}, { quiet: true }, { now: true }];
  for (const builds of ['background', 'normal']) {
    await setTestsNormalPriority(builds, dir);
    await setBuildersNormalPriority(builds === 'normal' ? 'background' : 'normal', dir);
    for (const flags of kinds) assert.equal(await run(flags), builds === 'normal' ? 0 : 2, `${builds}, ${JSON.stringify(flags)}`);
  }
  // A Codex builder's: launched at this priority already, as its sandbox refuses the lift.
  await setTestsNormalPriority('background', dir);
  process.env.KICKFLIP_TEST_AT_LAUNCH_PRIORITY = '1';
  t.after(() => { delete process.env.KICKFLIP_TEST_AT_LAUNCH_PRIORITY; });
  assert.equal(await run({}), 0, 'it starts bare');
});

// docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
test("with Builds and test suites at Normal, a board's test script and a node test run start without the background wrapper", async (t) => {
  const wrapped = fakeWrapper(t);
  const dir = scratchHome(t);
  fs.mkdirSync(path.join(dir, '.kickflip'));
  fs.writeFileSync(path.join(dir, '.kickflip', 'test'), '#!/bin/sh\necho ran\n', { mode: 0o755 });
  const script = repoRun({ say: () => {} });
  assert.equal((await script(dir)).ok, true);
  fs.writeFileSync(path.join(dir, 'one.test.mjs'), "import test from 'node:test';\ntest('runs', () => {});\n");
  assert.deepEqual(await nodeTests(dir), { ok: true, pass: 1, fail: 0 });
  assert.deepEqual(wrapped().map((line) => line.split(' ')[0]), [wrapper, wrapper], 'Background: both are wrapped');
  await setTestsNormalPriority('normal', dir);
  assert.equal((await script(dir)).ok, true);
  assert.deepEqual(await nodeTests(dir), { ok: true, pass: 1, fail: 0 });
  assert.equal(wrapped().length, 2, 'Normal: neither is');
});

// docs/adr/2026-12-05-1445-a-test-run-lifts-itself-out-of-its-builders-background-priority.md
test("a test run's argv is wrapped for background at Background; at Normal, on macOS it lifts itself out of background first, and elsewhere starts as itself", async () => {
  const run = (normal, platform) => priorityArgv(argv, { normal, platform, scopes: scopes(false) });
  assert.deepEqual(await run(false, 'darwin'), ['taskpolicy', '-b', ...argv]);
  assert.deepEqual(await run(false, 'linux'), ['nice', '-n', '19', ...argv]);
  assert.deepEqual(await run(true, 'linux'), argv);
  const lifted = await run(true, 'darwin');
  assert.deepEqual([lifted[0], lifted[1], lifted.slice(3)], ['/usr/bin/perl', '-e', argv]);
  assert.match(lifted[2], /syscall\(96, 4, 0, 0\)/, 'setpriority(PRIO_DARWIN_PROCESS, self, 0)');
});

// docs/adr/2026-12-17-2230-a-codex-build-names-its-worktrees-git-dir-writable.md
test('a test run under a launch made at its priority runs bare, with no wrapper and no lift, at either setting', async () => {
  for (const normal of [false, true]) for (const platform of /** @type {const} */ (['darwin', 'linux'])) {
    assert.deepEqual(await priorityArgv(argv, { normal, platform, scopes: scopes(true), atLaunchPriority: true }), argv);
  }
});

// Whether the process running this is in macOS's background priority: getpriority(PRIO_DARWIN_PROCESS, self), 1 or 0.
const IN_BACKGROUND = 'print syscall(100, 4, 0)';

test("on macOS a builder's own test runs take the Builds and test suites priority, whichever priority the builder has", { skip: process.platform !== 'darwin' && 'only macOS lifts a run out of its builder\'s priority' }, async (t) => {
  const dir = tempDir('priority-pairs-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const url = (file) => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, file)).href);
  // A line of JS writing the priority of the process it runs in to file.
  const probe = (file) => `fs.writeFileSync(${JSON.stringify(path.join(dir, file))}, execFileSync('/usr/bin/perl', ['-e', ${JSON.stringify(IN_BACKGROUND)}], { encoding: 'utf8' }));`;
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, '.kickflip'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.kickflip', 'test'), `#!/bin/sh\n/usr/bin/perl -e '${IN_BACKGROUND}' > ${JSON.stringify(path.join(dir, 'script'))}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(repo, 'one.test.mjs'), `import test from 'node:test';\nimport fs from 'node:fs';\nimport { execFileSync } from 'node:child_process';\ntest('probes', () => { ${probe('node')} });\n`);
  // The builder: a process at its own priority that runs the board's test script, then a node test run.
  const builder = path.join(dir, 'builder.mjs');
  fs.writeFileSync(builder, `import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { nodeTests, repoRun } from ${url('test-runs.mjs')};
${probe('builder')}
const results = [await repoRun({ say: () => {} })(${JSON.stringify(repo)}), await nodeTests(${JSON.stringify(repo)})];
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
`);
  const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
  for (const buildersNormal of [false, true]) {
    for (const testsNormal of [false, true]) {
      fs.mkdirSync(path.join(dir, '.claude', 'kickflip'), { recursive: true });
      fs.writeFileSync(settingsFile(dir), JSON.stringify({ testsNormalPriority: testsNormal }));
      // A Normal builder is lifted here too, as this file's own run may be in the background.
      const [command, ...args] = await (buildersNormal ? priorityArgv([process.execPath, builder], { normal: true }) : backgroundArgv([process.execPath, builder]));
      execFileSync(command, args, { env: { ...process.env, HOME: dir, NODE_TEST_CONTEXT: undefined } });
      const suites = testsNormal ? '0' : '1';
      assert.deepEqual([read('builder'), read('script'), read('node')], [buildersNormal ? '0' : '1', suites, suites],
        `builders ${buildersNormal ? 'normal' : 'background'}, test suites ${testsNormal ? 'normal' : 'background'}`);
    }
  }
});
