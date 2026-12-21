import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { HOST_BUSY, TEST_TURN, affectedRun, failingOnBase, landTurn, nodeTests, onCheckout, passTests, repoRun, testArgs, testConcurrency } from './test-runs.mjs';
import { setLandTests } from '../shared/hub-settings.mjs';
import { machineFile } from '../shared/machine-gate.mjs';
import { manualClock } from './manual-clock.mjs';
import { until } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-11-05-0725-land-suites-run-side-by-side-under-a-time-limit.md
function home(t) {
  const dir = tempDir('suite-run-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  return dir;
}
const MANUAL_CLOCK = new URL('./manual-clock.mjs', import.meta.url).href;
// The test files a run starts take a manual clock for their per-file limit (manual-clock.mjs).
function manualFileTimers(t) {
  const old = { NODE_OPTIONS: process.env.NODE_OPTIONS, KICKFLIP_TEST_MANUAL_TIMERS: process.env.KICKFLIP_TEST_MANUAL_TIMERS };
  process.env.NODE_OPTIONS = `${old.NODE_OPTIONS ?? ''} --import=${MANUAL_CLOCK}`;
  process.env.KICKFLIP_TEST_MANUAL_TIMERS = '1';
  t.after(() => {
    for (const [name, value] of Object.entries(old)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md
// The file blocks its own event loop, so its per-file limit can't end it and only the run's cutoff does. The cutoff
// is a trigger, pulled once the hung file has started its child, the quick file's result is in and its process is gone,
// not a time limit. A file's result can be heard while its process is still exiting, when ps would name it as hung too.
test('a suite still running at the run cutoff is killed with its whole process group, and the land refuses naming the file that hung, saving the partial output and the processes left', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(path.join(tree, 'board'), { recursive: true });
  const pidFifo = path.join(dir, 'grandchild.pid');
  execFileSync('mkfifo', [pidFifo]);
  fs.writeFileSync(path.join(tree, 'board', 'hang.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
test('hangs', () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  fs.writeFileSync(${JSON.stringify(pidFifo)}, String(child.pid));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
});
`);
  const quickFifo = path.join(dir, 'quick.fifo');
  execFileSync('mkfifo', [quickFifo]);
  fs.writeFileSync(path.join(tree, 'a-quick.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
test('quick', () => { fs.openSync(${JSON.stringify(quickFifo)}, 'w'); });
`);
  // Reading the FIFO waits for the hung file to open and close its write end.
  const grandchild = fs.promises.readFile(pidFifo, 'utf8').then(Number);
  // The quick file never closes its write end, so this read ends as its process exits.
  const quickExit = fs.promises.readFile(quickFifo);
  const said = [];
  await assert.rejects(
    passTests(tree, { say: (l) => said.push(l), runTests: (d) => nodeTests(d, { cutoff: ({ heard }) => Promise.all([grandchild, quickExit, heard(/^ok \d+ - quick$/m)]) }), outcome: 'nothing landed' }),
    (e) => {
      const [first, logLine] = e.message.split('\n');
      assert.equal(first, 'tests hung past 15 minutes in board/hang.test.mjs; nothing landed');
      const log = logLine.match(/^Full test output: (.+)$/)?.[1];
      assert.equal(path.dirname(log), path.join(dir, '.claude', 'kickflip', 'logs'));
      const saved = fs.readFileSync(log, 'utf8');
      assert.match(saved, /^TAP version 13\n/);
      assert.match(saved, /ok \d+ - quick/);
      assert.match(saved, /# processes still running at the cutoff\n(.*\n)*.*board\/hang\.test\.mjs/);
      return true;
    });
  assert.deepEqual(said, []);
  const pid = await grandchild;
  await until(() => !alive(pid), "the hung file's own child never died with its group");
});

test('a test that runs past the per-test limit fails as timed out, and the rest of the suite still runs', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'slow.test.mjs'), "import test from 'node:test';\ntest('slow', () => new Promise((r) => setTimeout(r, 4000)));\n");
  fs.writeFileSync(path.join(tree, 'after.test.mjs'), "import test from 'node:test';\ntest('after', () => {});\n");
  // The limit is long enough for the other file to start under load: on Node 22 it covers the file's start too.
  assert.ok(testArgs(2000, ['slow.test.mjs']).includes('--test-timeout=2000'));
  const r = await nodeTests(tree, { testLimit: 2000 });
  assert.equal(r.ok, false);
  assert.equal(r.pass, 1);
  assert.equal(r.hung, undefined);
  assert.equal(r.failures.length, 1);
  // Node 22 times out the whole file and names it; Node 26 times out the one test and names it.
  assert.match(r.failures[0], /^(slow|\S*slow\.test\.mjs)\n.*slow\.test\.mjs:\d+:\d+\n  test timed out after 2000ms/);
});

// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
test('a test file gone the per-file limit with no test finishing, held open after its tests, stuck in one or before any, fails by name with what holds it and the test it is in, and the rest of the suite still passes', async (t) => {
  const dir = home(t);
  manualFileTimers(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  // Each stuck file moves its own clock past the limit once it is where it stays.
  const moveOn = 'setImmediate(() => advanceTimers(4000))';
  fs.writeFileSync(path.join(tree, 'held.test.mjs'), `import test from 'node:test';\ntest('done', () => { ${moveOn}; });\nsetInterval(() => {}, 1000);\n`);
  fs.writeFileSync(path.join(tree, 'stalls.test.mjs'), `import test from 'node:test';\ntest('first', () => {});\ntest('waits', () => new Promise(() => { setInterval(() => {}, 1000); ${moveOn}; }));\n`);
  fs.writeFileSync(path.join(tree, 'stuck.test.mjs'), `import test from 'node:test';\n${moveOn};\nawait new Promise(() => setInterval(() => {}, 1000));\ntest('never', () => {});\n`);
  fs.writeFileSync(path.join(tree, 'fine.test.mjs'), "import test from 'node:test';\ntest('fine', () => {});\n");
  // The run's clock never moves, so only the per-file limit can end a file.
  const r = await nodeTests(tree, { fileLimit: 4000, limit: 30000, clock: manualClock() });
  assert.equal(r.ok, false);
  assert.equal(r.hung, undefined);
  assert.equal(r.pass, 3);
  assert.deepEqual(r.failedFiles, ['held.test.mjs', 'stalls.test.mjs', 'stuck.test.mjs']);
  const failures = r.failures.filter((f) => /^\S*\.test\.mjs\n/.test(f)).toSorted();
  assert.equal(failures.length, 3);
  const said = (name, words) => new RegExp(`^\\S*${name}\\.test\\.mjs\\n.*${name}\\.test\\.mjs:\\d+:\\d+\\n  Error: test file still running ${words}, held open by .*Timeout`);
  assert.match(failures[0], said('held', '4 seconds after its last finished test'));
  assert.match(failures[1], said('stalls', '4 seconds after its last finished test, in "waits"'));
  assert.match(failures[2], said('stuck', 'after 4 seconds'));
});

// docs/adr/2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md
// A file and a run whose tests keep finishing run past both limits: each limit counts from the last finished test.
// Each step moves its file's clock, then connects here and waits. The test moves the run's clock, once it has counted
// the step before, and lets the step finish. Each move is under a limit, and all of them together over it.
test('a test file and a run still finishing tests past their limits are cut off by neither', async (t) => {
  const dir = home(t);
  manualFileTimers(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const clock = manualClock();
  let counted;
  const gate = net.createServer(async (step) => {
    await counted;
    clock.advance(5000);
    counted = clock.refreshed();
    step.end();
  });
  await new Promise((resolve) => gate.listen(0, '127.0.0.1', resolve));
  t.after(() => gate.close());
  fs.writeFileSync(path.join(tree, 'steady.test.mjs'), `import test from 'node:test';
import net from 'node:net';
for (const n of [1, 2, 3]) test(\`step \${n}\`, () => new Promise((resolve) => {
  advanceTimers(5000);
  net.connect(${gate.address().port}, '127.0.0.1').on('end', resolve).resume();
}));
`);
  assert.deepEqual(await nodeTests(tree, { fileLimit: 7000, limit: 7000, clock }), { ok: true, pass: 3, fail: 0 });
});

// One real process shows exit-with-run.mjs wires the per-file limit: a ps that never answers is cut short, so the file
// still fails at its limit, by what holds it.
test('a test file whose ps never answers still fails at its per-file limit, by what holds it', (t) => {
  const dir = home(t);
  const ps = path.join(dir, 'slow-ps.mjs');
  fs.writeFileSync(ps, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const file = path.join(dir, 'held.test.mjs');
  fs.writeFileSync(file, 'setInterval(() => {}, 1000);\nsetImmediate(() => advanceTimers(4000));\n');
  const r = spawnSync(process.execPath, [`--import=${MANUAL_CLOCK}`, `--import=${new URL('./exit-with-run.mjs', import.meta.url).pathname}`, file], {
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '', NODE_TEST_CONTEXT: 'child-v8', KICKFLIP_TEST_RUN: String(process.pid), KICKFLIP_TEST_FILE_LIMIT: '4000', KICKFLIP_TEST_MANUAL_TIMERS: '1', KICKFLIP_PS: ps },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Error: test file still running after 4 seconds, held open by [^\n]*Timeout\n$/);
  assert.doesNotMatch(r.stderr, /waiting on/);
});

test('a suite that passes resolves with its counts and saves no log', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'a.test.mjs'), "import test from 'node:test';\ntest('a', () => {});\ntest('b', () => {});\n");
  assert.deepEqual(await nodeTests(tree), { ok: true, pass: 2, fail: 0 });
  assert.equal(fs.existsSync(path.join(dir, '.claude', 'kickflip', 'logs')), false);
});

test('a child a passing test left running is killed as the run exits', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const pidFile = path.join(dir, 'child.pid');
  fs.writeFileSync(path.join(tree, 'leaves.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
test('leaves a child running', () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  child.unref();
  fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
});
`);
  assert.deepEqual(await nodeTests(tree), { ok: true, pass: 1, fail: 0 });
  const child = Number(fs.readFileSync(pidFile, 'utf8'));
  await until(() => !alive(child), 'the child the test left never died');
});

test("a suite's tests get a failing tailscale stub, so no hub they start reaches the host's Tailscale", async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'env.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { tailscaleDaemon } from ${JSON.stringify(new URL('../shared/tailscale.mjs', import.meta.url).href)};
test('stub', () => assert.deepEqual(tailscaleDaemon(), { kind: 'cli', cli: '/usr/bin/false' }));
`);
  assert.deepEqual(await nodeTests(tree), { ok: true, pass: 1, fail: 0 });
});

test('a suite run starts at most half the cores of test files at once, and at least two', () => {
  assert.equal(testConcurrency(), Math.max(2, Math.floor(os.availableParallelism() / 2)));
  assert.ok(testArgs(1000, ['a.test.mjs']).includes(`--test-concurrency=${testConcurrency()}`));
});

// docs/adr/2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md
test('land test runs sharing the host split the half of the cores one run takes, each at least one file at a time', () => {
  const half = Math.max(2, Math.floor(os.availableParallelism() / 2));
  assert.equal(testConcurrency(1), half);
  assert.equal(testConcurrency(2), Math.max(1, Math.floor(half / 2)));
  assert.equal(testConcurrency(99), Math.max(1, Math.floor(half / 99)));
  assert.ok(testArgs(1000, ['a.test.mjs'], 1).includes('--test-concurrency=1'));
});

// A test that passes only when the runner that started it runs one file at a time.
const ONE_AT_A_TIME = `import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
test('one at a time', () => assert.match(execFileSync('ps', ['-ww', '-o', 'args=', '-p', String(process.ppid)], { encoding: 'utf8' }), /--test-concurrency=1 /));
`;

test("a run's concurrency reaches the node runner, in a land's affected run and its rerun on the base", async (t) => {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@t');
  git('commit', '--quiet', '--allow-empty', '-m', 'base');
  git('switch', '--quiet', '-c', 'change');
  fs.writeFileSync(path.join(repo, 'one.test.mjs'), ONE_AT_A_TIME);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'change');
  const run = await repoRun({ base: 'main', nodeRun: affectedRun('main', () => {}) })(repo, { concurrency: 1 });
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual((await failingOnBase(repo, 'change', ['one.test.mjs'], { concurrency: 1 })).failedFiles, []);
});

// docs/adr/2026-12-05-2330-a-land-runs-the-changes-own-tests-first.md
// A repo on main with a shared module and a test of it that leaves a mark once it runs, and a branch that edits the
// module and adds its own test, failing or passing.
function ownFirstRepo(t, ownPasses) {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  const mark = path.join(dir, 'other-ran');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@t');
  fs.writeFileSync(path.join(repo, 'shared.mjs'), 'export const n = 1;\n');
  fs.writeFileSync(path.join(repo, 'other.test.mjs'), `import test from 'node:test';\nimport fs from 'node:fs';\nimport { n } from './shared.mjs';\ntest('other', () => { fs.writeFileSync(${JSON.stringify(mark)}, String(n)); });\ntest('other two', () => {});\n`);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'base');
  git('switch', '--quiet', '-c', 'change');
  fs.writeFileSync(path.join(repo, 'shared.mjs'), 'export const n = 2;\n');
  fs.writeFileSync(path.join(repo, 'own.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { n } from './shared.mjs';\ntest('own', () => assert.equal(n, ${ownPasses ? 2 : 3}));\n`);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'change');
  return { repo, mark };
}
const recorder = () => {
  const lines = [];
  const words = (kind) => async (w) => { lines.push([kind, w]); };
  return { lines, report: { start: words('start'), update: words('update'), end: words('end') } };
};

test("a land runs the test files its change adds or edits first, and stops there when they fail, the other files never starting", async (t) => {
  const { repo, mark } = ownFirstRepo(t, false);
  const said = [];
  const { lines, report } = recorder();
  const run = await affectedRun('main', (l) => said.push(l))(repo, { report, concurrency: 1 });
  assert.equal(run.ok, false);
  assert.deepEqual(run.failedFiles, ['own.test.mjs']);
  assert.deepEqual(run.touched, ['other.test.mjs', 'own.test.mjs']);
  assert.equal(fs.existsSync(mark), false);
  assert.deepEqual(said, ["testing the change's 1 own test files first"]);
  assert.deepEqual(lines.filter(([kind]) => kind === 'start'), [['start', 'own tests, 1 test files']]);
});

test('a passing own stage goes on to the other test files the change affects, and the two runs answer as one', async (t) => {
  const { repo, mark } = ownFirstRepo(t, true);
  const said = [];
  const { lines, report } = recorder();
  const run = await affectedRun('main', (l) => said.push(l))(repo, { report, concurrency: 1 });
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual([run.pass, run.fail], [3, 0]);
  assert.deepEqual(run.touched, ['other.test.mjs', 'own.test.mjs']);
  assert.equal(fs.existsSync(mark), true);
  assert.deepEqual(said, ["testing the change's 1 own test files first", 'testing the other 1 test files the change affects']);
  assert.deepEqual(lines.filter(([kind]) => kind === 'start'), [['start', 'own tests, 1 test files'], ['start', 'other tests, 1 test files']]);
});

// [A land runs the repo-wide checks with the change's own tests first](../docs/adr/2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md)
// ownFirstRepo with check.test.mjs, a check its test map names that the change doesn't reach.
function checksRepo(t, { checkPasses, ownPasses = true }) {
  const { repo, mark } = ownFirstRepo(t, ownPasses);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('switch', '--quiet', 'main');
  fs.mkdirSync(path.join(repo, 'board'));
  fs.writeFileSync(path.join(repo, 'board/test-map.json'), '{"checks":["check.test.mjs"]}\n');
  fs.writeFileSync(path.join(repo, 'check.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('check', () => assert.ok(${checkPasses}));\n`);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'check');
  git('switch', '--quiet', 'change');
  git('rebase', '--quiet', 'main');
  return { repo, mark };
}

test("a land runs the repo's checks with the change's own tests first, and a failing check stops it before the other files", async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: false });
  const said = [];
  const { lines, report } = recorder();
  const run = await affectedRun('main', (l) => said.push(l))(repo, { report, concurrency: 1 });
  assert.equal(run.ok, false);
  assert.deepEqual(run.failedFiles, ['check.test.mjs']);
  assert.equal(fs.existsSync(mark), false);
  assert.deepEqual(said, ["testing the repo's checks and the change's own tests first, 2 test files"]);
  assert.deepEqual(lines.filter(([kind]) => kind === 'start'), [['start', 'checks and own tests, 2 test files']]);
});

test('a change with no tests of its own still runs the checks first', async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: false });
  execFileSync('git', ['-C', repo, 'rm', '--quiet', '--cached', 'own.test.mjs']);
  fs.rmSync(path.join(repo, 'own.test.mjs'));
  const said = [];
  const run = await affectedRun('main', (l) => said.push(l))(repo, { concurrency: 1 });
  assert.equal(run.ok, false);
  assert.equal(fs.existsSync(mark), false);
  assert.deepEqual(said, ["testing the repo's checks first, 1 test files"]);
});

test('passing checks and own tests go on to the other files', async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: true });
  const run = await affectedRun('main', () => {})(repo, { concurrency: 1 });
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual([run.pass, run.fail], [4, 0]);
  assert.equal(fs.existsSync(mark), true);
});

test("a check that fails on the base too is excused only after the other files have run", async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: false });
  const onBaseRun = (files) => failingOnBase(repo, 'main', files, { concurrency: 1 });
  const passed = await passTests(repo, { say: () => {}, runTests: affectedRun('main', () => {}), outcome: 'nothing landed', onBaseRun, wait: async () => {}, bumped: true });
  assert.deepEqual(passed, { failingOnBase: ['check.test.mjs'] });
  assert.equal(fs.existsSync(mark), true);
});

test('after a check is excused, a failure among the other files still refuses', async (t) => {
  const { repo } = checksRepo(t, { checkPasses: false });
  fs.writeFileSync(path.join(repo, 'shared.mjs'), 'export const n = 2;\nexport const broken = true;\n');
  fs.appendFileSync(path.join(repo, 'other.test.mjs'), "import * as all from './shared.mjs';\ntest('other three', () => { if (all.broken) throw new Error('broken'); });\n");
  const onBaseRun = (files) => failingOnBase(repo, 'main', files, { concurrency: 1 });
  await assert.rejects(passTests(repo, { say: () => {}, runTests: affectedRun('main', () => {}), outcome: 'nothing landed', onBaseRun, wait: async () => {}, bumped: true }), /other three/);
});

// [A land skips a nested package's tests when its dependencies aren't installed](../docs/adr/2026-12-10-0915-a-land-skips-a-nested-packages-tests-when-its-dependencies-arent-installed.md)
test("a land running every test file passes over a nested package with no installed dependencies, saying it didn't test it", async (t) => {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'app'), { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@t');
  fs.writeFileSync(path.join(repo, 'root.test.mjs'), "import test from 'node:test';\ntest('root', () => {});\n");
  fs.writeFileSync(path.join(repo, 'app/package.json'), '{"devDependencies":{"not-installed-pkg":"1"}}\n');
  fs.writeFileSync(path.join(repo, 'app/app.test.mjs'), "import 'not-installed-pkg';\n");
  git('add', '-A');
  git('commit', '--quiet', '-m', 'base');
  git('switch', '--quiet', '-c', 'change');
  fs.writeFileSync(path.join(repo, 'loose.mjs'), 'export const x = 1;\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'change');
  const said = [];
  const run = await affectedRun('main', (l) => said.push(l))(repo, { concurrency: 1 });
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual(said, ["not testing app: its dependencies aren't installed in the worktree", 'testing every test file, as loose.mjs reaches no test']);
});

// docs/adr/2026-11-14-1530-a-land-reruns-an-untouched-failing-test-on-main.md
test('a failing run names the test files holding a failing test', async (t) => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, 'bad.test.mjs'), "import test from 'node:test';\ntest('bad', () => { throw new Error('boom'); });\n");
  fs.writeFileSync(path.join(dir, 'good.test.mjs'), "import test from 'node:test';\ntest('good', () => {});\n");
  const r = await nodeTests(dir, { files: ['bad.test.mjs', 'good.test.mjs'] });
  assert.deepEqual(r.failedFiles, ['bad.test.mjs']);
});

// docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md
test("a land passes a run whose failing files fail on the base too, each untouched or failing there the same way; one failing differently is main's to fix first; one main passes is the change's", async (t) => {
  home(t);
  const run = (failed, touched) => () => ({ ok: false, fail: Object.keys(failed).length, failedFiles: Object.keys(failed), signatures: failed, touched, failures: ['x'] });
  const said = [];
  const asked = [];
  const base = (failed) => async (files) => { asked.push(files); return { failedFiles: Object.keys(failed), signatures: failed }; };
  await passTests('/wt', { say: (l) => said.push(l), runTests: run({ 'x.test.mjs': ['a'] }, ['y.test.mjs']), outcome: 'nothing landed', onBaseRun: base({ 'x.test.mjs': ['b'] }) });
  assert.deepEqual(asked, [['x.test.mjs']]);
  assert.match(said[0], /x\.test\.mjs fail on the base too/);
  await passTests('/wt', { say: (l) => said.push(l), runTests: run({ 'y.test.mjs': ['a', 'b'] }, ['y.test.mjs']), outcome: 'nothing landed', onBaseRun: base({ 'y.test.mjs': ['b', 'a'] }) });
  assert.match(said[1], /y\.test\.mjs fail on the base too/, 'a touched file failing as it does on the base');
  await passTests('/wt', { say: (l) => said.push(l), runTests: run({ 'y.test.mjs': ['a'] }, undefined), outcome: 'nothing landed', onBaseRun: base({ 'y.test.mjs': ['a'] }) });
  assert.match(said[2], /y\.test\.mjs fail on the base too/, 'a full run touches every file');

  const differs = await passTests('/wt', { runTests: run({ 'y.test.mjs': ['a', 'new'] }, ['y.test.mjs']), outcome: 'nothing landed', onBaseRun: base({ 'y.test.mjs': ['a'] }) }).catch((e) => e);
  assert.match(differs.message, /tests failed in \/wt/);
  assert.deepEqual(differs.failsOnBase, ['y.test.mjs'], 'main fails it too, so it waits on main\'s fix');
  const own = await passTests('/wt', { runTests: run({ 'x.test.mjs': ['a'], 'y.test.mjs': ['a'] }, ['y.test.mjs']), outcome: 'nothing landed', onBaseRun: base({ 'y.test.mjs': ['a'] }) }).catch((e) => e);
  assert.match(own.message, /tests failed in \/wt/);
  assert.equal(own.failsOnBase, undefined, 'x.test.mjs passes on the base, so the change broke it');
  assert.deepEqual([differs.refusal, own.refusal], ['tests', 'tests'], 'the refusal says a lander can fix it');
  const hung = await passTests('/wt', { runTests: () => ({ ok: false, hung: { after: '5 min', files: ['x.test.mjs'] } }), outcome: 'nothing landed' }).catch((e) => e);
  assert.deepEqual([/^tests hung/.test(hung.message), hung.refusal], [true, undefined]);
});

// docs/adr/2026-12-10-0511-a-land-excuses-only-a-main-failure-whose-test-reached-its-checks.md
test('a failing run names the files that failed before their checks: a throw outside any test, a failed hook', async (t) => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, 'top.test.mjs'), "import test from 'node:test';\nthrow new Error('no tool');\ntest('a', () => {});\n");
  fs.writeFileSync(path.join(dir, 'hook.test.mjs'), "import { test, before } from 'node:test';\nbefore(() => { throw new Error('no tool'); });\ntest('a', () => {});\n");
  fs.writeFileSync(path.join(dir, 'check.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('a', () => { assert.equal(1, 2); });\ntest('b', () => { throw new TypeError('x'); });\n");
  const r = await nodeTests(dir, /** @type {any} */ ({ files: ['check.test.mjs', 'hook.test.mjs', 'top.test.mjs'] }));
  assert.deepEqual(r.failedFiles, ['check.test.mjs', 'hook.test.mjs', 'top.test.mjs']);
  assert.deepEqual(r.setupFiles, ['hook.test.mjs', 'top.test.mjs']);
});

test("a land isn't excused by a file that fails on the base before its checks: it refuses as the change's own failure", async (t) => {
  home(t);
  const run = (setupFiles = []) => () => ({ ok: false, fail: 1, failedFiles: ['x.test.mjs'], signatures: { 'x.test.mjs': ['a'] }, setupFiles, touched: ['x.test.mjs'], failures: ['x'] });
  const base = (setupFiles = []) => async () => ({ failedFiles: ['x.test.mjs'], signatures: { 'x.test.mjs': ['a'] }, setupFiles });
  for (const [here, there] of [[[], ['x.test.mjs']], [['x.test.mjs'], ['x.test.mjs']], [['x.test.mjs'], []]]) {
    const e = await passTests('/wt', { say: () => assert.fail('excused'), runTests: run(here), outcome: 'nothing landed', onBaseRun: base(there), report: undefined, wait: undefined }).catch((err) => err);
    assert.match(e.message, /tests failed in \/wt/);
    assert.match(e.message, /x\.test\.mjs fails on the base too, but before its checks ran, so it doesn't excuse the change/);
    assert.equal(e.failsOnBase, undefined, "the land refuses as the change's own failure, not main's");
  }
});

test('a failing run keys each failure by its file, the same wherever the run is checked out: no location, duration or stack', async (t) => {
  const dir = home(t);
  const sigs = [];
  for (const where of ['one', 'two']) {
    const tree = path.join(dir, where);
    fs.mkdirSync(tree);
    fs.writeFileSync(path.join(tree, 'scan.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\n${where === 'two' ? '\n' : ''}test('scan', () => { assert.deepEqual([import.meta.dirname + ':3: bad'], [], 'use tempDir'); });\n`);
    sigs.push((await nodeTests(tree, { files: ['scan.test.mjs'] })).signatures);
  }
  assert.deepEqual(Object.keys(sigs[0]), ['scan.test.mjs']);
  assert.deepEqual(sigs[0], sigs[1]);
  assert.match(sigs[0]['scan.test.mjs'][0], /^scan\n/);
  assert.match(sigs[0]['scan.test.mjs'][0], /use tempDir/);
  assert.doesNotMatch(sigs[0]['scan.test.mjs'][0], /location|duration_ms|stack/);
});

test('failingOnBase runs the files on the base commit in a worktree of its own, and says which fail there and how', async (t) => {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@t');
  fs.writeFileSync(path.join(repo, 'bad.test.mjs'), "import test from 'node:test';\ntest('bad', () => { throw new Error('boom'); });\n");
  fs.writeFileSync(path.join(repo, 'good.test.mjs'), "import test from 'node:test';\ntest('good', () => {});\n");
  git('add', '-A');
  git('commit', '--quiet', '-m', 'base');
  const onBase = await failingOnBase(repo, 'main', ['bad.test.mjs', 'good.test.mjs']);
  assert.deepEqual(onBase.failedFiles, ['bad.test.mjs']);
  assert.match(onBase.signatures['bad.test.mjs'][0], /^bad\n/);
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1, 'the rerun worktree is removed');
});

test('a base checkout removes the checkouts a killed run left, and keeps one a live process holds', async (t) => {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@t');
  git('commit', '--quiet', '--allow-empty', '-m', 'base');
  const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
  const leftover = (name) => { const wt = path.join(dir, name); git('worktree', 'add', '--quiet', '--detach', wt, 'main'); return wt; };
  const killed = leftover(`.claude/kickflip/tmp/run-${deadPid}-QU77E9`);
  const live = leftover(`.claude/kickflip/tmp/run-${process.pid}-aB12cD`);
  const other = leftover(`run-${deadPid}-QU77E9`);
  let during;
  await onCheckout(repo, 'main', 'to test', async (wt) => { during = wt; });
  assert.ok(!fs.existsSync(killed), 'a leftover folder is removed');
  assert.ok(fs.existsSync(live) && fs.existsSync(other), 'a live process\'s and a foreign worktree stay');
  const listed = git('worktree', 'list', '--porcelain');
  assert.ok(!listed.includes(fs.realpathSync(path.dirname(killed)) + path.sep + path.basename(killed)) && !listed.includes(during), 'git forgets them');
  assert.ok(listed.includes(fs.realpathSync(live)) && listed.includes(fs.realpathSync(other)));
});

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
test('a test run waits while the host reads busy, saying so on its line, and starts once the host eases', async (t) => {
  const dir = home(t);
  const keep = (state) => { fs.mkdirSync(path.dirname(machineFile(dir)), { recursive: true }); fs.writeFileSync(machineFile(dir), JSON.stringify(state)); };
  keep({ state: 'busy', reason: 'memory pressure critical', since: '2026-11-14T10:00:00.000Z' });
  const steps = [];
  const report = { start: () => {}, end: () => {}, update: async (words) => { steps.push(`line: ${words}`); } };
  let reads = 0;
  // The host reads busy at the first recheck too, and eased at the second.
  const wait = async () => { steps.push('waited'); if (++reads === 2) keep({ state: 'normal' }); };
  const runTests = async () => { steps.push('ran'); return { ok: true, pass: 1 }; };
  await passTests('/wt', { say: (l) => steps.push(`said: ${l}`), runTests, outcome: 'nothing landed', report, wait });
  assert.deepEqual(steps, [`said: ${HOST_BUSY}`, `line: ${HOST_BUSY}`, 'waited', 'waited', 'ran', 'said: tests passed: 1']);
  assert.equal(HOST_BUSY, 'waiting: the host is busy');
  // docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md: a bumped card's land tests at once.
  keep({ state: 'busy', reason: 'memory pressure critical', since: '2026-11-14T10:00:00.000Z' });
  steps.length = 0;
  await passTests('/wt', { say: (l) => steps.push(`said: ${l}`), runTests, outcome: 'nothing landed', report, wait, bumped: true });
  assert.deepEqual(steps, ['ran', 'said: tests passed: 1']);
});

// docs/adr/2026-12-01-2334-a-land-runs-its-tests-one-at-a-time-and-reaches-fewer-tests.md
test("at the default setting one land runs its tests at a time: a second waits for the first's run to end, saying so once on its line", async (t) => {
  const dir = home(t);
  let release;
  const first = landTurn(() => new Promise((resolve) => { release = resolve; }), { home: dir, inTest: false });
  const steps = [];
  const report = { update: async (words, { busy }) => { steps.push(`line: ${words}${busy ? ', busy' : ''}`); } };
  let waits = 0;
  // The first run ends during the second's second wait.
  const wait = async () => { steps.push('waited'); if (++waits === 2) { release(); await first; } };
  await landTurn(async () => { steps.push('ran'); }, { home: dir, inTest: false, say: (l) => steps.push(`said: ${l}`), report, wait });
  assert.deepEqual(steps, [`said: ${TEST_TURN}`, `line: ${TEST_TURN}, busy`, 'waited', 'waited', 'ran']);
  assert.equal(TEST_TURN, 'waiting: another land is running its tests');
});

// docs/adr/2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md
// A land's run that holds its turn until released; started resolves with what the turn handed it.
function turnHeld(dir) {
  let release, begin;
  const started = new Promise((r) => { begin = r; });
  const done = landTurn((turn) => new Promise((resolve) => { release = resolve; begin(turn); }), { home: dir, inTest: false, wait: () => assert.fail('a free turn is taken at once') });
  return { started, release: () => release(), done };
}

test('with the setting at two, two lands run their tests at once on split cores and a third waits for either to end', async (t) => {
  const dir = home(t);
  await setLandTests(2, dir);
  const one = turnHeld(dir);
  const two = turnHeld(dir);
  for (const turn of [await one.started, await two.started]) assert.deepEqual(turn, { concurrency: testConcurrency(2) });
  const steps = [];
  let waits = 0;
  // The second run, not the first, ends during the third's second wait.
  const wait = async () => { steps.push('waited'); if (++waits === 2) { two.release(); await two.done; } };
  await landTurn(async () => { steps.push('ran'); }, { home: dir, inTest: false, say: (l) => steps.push(`said: ${l}`), wait });
  assert.deepEqual(steps, [`said: ${TEST_TURN}`, 'waited', 'waited', 'ran']);
  one.release();
  await one.done;
});

test("a turn whose holder is gone is taken over at once, whichever of the setting's turns it is", async (t) => {
  const dir = home(t);
  await setLandTests(2, dir);
  const one = turnHeld(dir);
  await one.started;
  const gone = path.join(dir, '.claude', 'kickflip', 'land-tests.2.lock');
  fs.mkdirSync(gone);
  fs.writeFileSync(path.join(gone, 'pid'), String(2 ** 22 + 1));
  const two = turnHeld(dir);
  await two.started;
  one.release();
  two.release();
  await Promise.all([one.done, two.done]);
});

test("a land's run and its rerun on the base take its turn's concurrency; a run with no turn takes the runner's own", async (t) => {
  const dir = home(t);
  await setLandTests(2, dir);
  const seen = [];
  const failing = { ok: false, fail: 1, failedFiles: ['x.test.mjs'], signatures: { 'x.test.mjs': ['a'] }, touched: [], failures: ['x'] };
  const runTests = async (_, { concurrency }) => { seen.push(concurrency); return failing; };
  const onBaseRun = async (_, { concurrency }) => { seen.push(concurrency); return failing; };
  await passTests('/wt', { say: () => {}, runTests, outcome: 'nothing landed', onBaseRun, bumped: true, turn: (fn) => landTurn(fn, { home: dir, inTest: false }) });
  await passTests('/wt', { say: () => {}, runTests, outcome: 'nothing landed', onBaseRun, bumped: true });
  assert.deepEqual(seen, [testConcurrency(2), testConcurrency(2), undefined, undefined]);
});

test("a land inside a test run takes no turn, since the run around it holds it", async (t) => {
  const dir = home(t);
  let release;
  const outer = landTurn(() => new Promise((resolve) => { release = resolve; }), { home: dir, inTest: false });
  let ran = false;
  await landTurn(async () => { ran = true; }, { home: dir, wait: () => assert.fail('nothing waits') });
  assert.ok(ran);
  release();
  await outer;
});

test('a land takes its turn before it waits for a busy host and runs its tests', async (t) => {
  home(t);
  const steps = [];
  const turn = async (fn) => { steps.push('turn'); const out = await fn(); steps.push('turn ends'); return out; };
  await passTests('/wt', { say: (l) => steps.push(l), runTests: async () => { steps.push('ran'); return { ok: true, pass: 1 }; }, outcome: 'nothing landed', turn });
  assert.deepEqual(steps, ['turn', 'ran', 'turn ends', 'tests passed: 1']);
});

test('a test run on a host that is not busy starts at once, without a waiting line', async (t) => {
  home(t);
  const steps = [];
  await passTests('/wt', { say: (l) => steps.push(l), runTests: async () => ({ ok: true, pass: 1 }), outcome: 'nothing landed', wait: () => assert.fail('nothing waits') });
  assert.deepEqual(steps, ['tests passed: 1']);
});

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Every process the run's test starts holds the write end of a FIFO open and writes its pid on it; the read end sees
// its end once every writer is gone.
test('a run whose starter is killed mid-test leaves none of its processes running, detached or not', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const fifo = path.join(dir, 'held');
  execFileSync('mkfifo', [fifo]);
  const stand = `const fs = require('node:fs'); fs.writeSync(fs.openSync(${JSON.stringify(fifo)}, 'w'), process.pid + '\\n'); setInterval(() => {}, 1 << 30);`;
  fs.writeFileSync(path.join(tree, 'hold.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
test('holds', () => {
  spawn(process.execPath, ['-e', ${JSON.stringify(stand)}], { detached: true, stdio: 'ignore' }).unref();
  spawn(process.execPath, ['-e', ${JSON.stringify(stand)} + "require('node:child_process').spawn(process.execPath, ['-e', " + ${JSON.stringify(JSON.stringify(stand))} + "], { detached: true, stdio: 'ignore' });"], { stdio: 'ignore' });
  fs.writeSync(fs.openSync(${JSON.stringify(fifo)}, 'w'), process.pid + '\\n');
  return new Promise(() => setInterval(() => {}, 1 << 30));
});
`);
  // The test's own write end keeps the read end from seeing an end before the run's writers open theirs.
  const reader = fs.createReadStream(fifo, 'utf8');
  const own = await fs.promises.open(fifo, 'w');
  let heard = '';
  const ended = new Promise((resolve) => reader.on('end', resolve));
  const pids = new Promise((resolve) => reader.on('data', (d) => { heard += d; if (heard.split('\n').length > 4) resolve(heard.trim().split('\n').map(Number)); }));
  const starter = spawn(process.execPath, ['--input-type=module', '-e', `import { nodeTests } from ${JSON.stringify(new URL('./test-runs.mjs', import.meta.url).href)}; await nodeTests(${JSON.stringify(tree)});`], { stdio: 'ignore' });
  // Should one survive, it is stopped, so its write end lets this file end.
  t.after(async () => { starter.kill('SIGKILL'); for (const pid of await pids) { try { process.kill(pid, 'SIGKILL'); } catch {} } });
  // The test file's process, the two it starts and the detached one the second starts.
  assert.equal((await pids).length, 4);
  starter.kill('SIGKILL');
  await own.close();
  await ended;
});

// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
test('a test run makes its temp dirs in a folder of its own, which goes as the run ends, with what a killed test file left there', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const made = path.join(dir, 'made.txt');
  const tempDirModule = new URL('../shared/temp-dir.mjs', import.meta.url).href;
  fs.writeFileSync(path.join(tree, 'killed.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { tempDir } from ${JSON.stringify(tempDirModule)};
test('killed', () => {
  fs.writeFileSync(${JSON.stringify(made)}, tempDir('killed-'));
  process.kill(process.pid, 'SIGKILL');
});
`);
  const result = await nodeTests(tree);
  assert.equal(result.ok, false);
  const run = path.dirname(fs.readFileSync(made, 'utf8'));
  assert.equal(path.dirname(run), path.join(dir, '.claude', 'kickflip', 'tmp'), "the run's folder is in kickflip's own");
  assert.ok(path.basename(run).startsWith(`run-${process.pid}-`), 'named by the process that started the run');
  assert.equal(fs.existsSync(run), false, "the run's folder went with the run");
});

test("a test the runner cancels counts as failed, so a failing run never reports 0 failed", async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree, { recursive: true });
  // A suite whose before hook throws has its tests cancelled, which the runner counts apart from "# fail".
  fs.writeFileSync(path.join(tree, 'cancelled.test.mjs'), `import { before, describe, test } from 'node:test';
describe('suite', () => {
  before(() => { throw new Error('no setup'); });
  test('cancelled', () => {});
});
`);
  const result = await nodeTests(tree);
  assert.equal(result.ok, false);
  assert.ok(result.fail >= 1, `fail is ${result.fail}`);
});

// docs/adr/2026-12-09-1430-an-upgrade-test-installs-the-last-npm-release-and-reads-its-board.md
test("a run's env option reaches its test files, and the process's own env is left as it was", async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, 'seen.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
test('sees it', () => assert.equal(process.env.KICKFLIP_SUITE_RUN_ENV_PROBE, '1'));
`);
  assert.equal(process.env.KICKFLIP_SUITE_RUN_ENV_PROBE, undefined);
  const result = await nodeTests(tree, { env: { KICKFLIP_SUITE_RUN_ENV_PROBE: '1' } });
  assert.equal(result.ok, true, JSON.stringify(result.failures));
  assert.equal(process.env.KICKFLIP_SUITE_RUN_ENV_PROBE, undefined);
});
