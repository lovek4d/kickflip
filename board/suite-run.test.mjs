import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { HOST_BUSY, affectedRun, checksRun, failingOnBase, nodeTests, onCheckout, passTests, repoRun, testArgs, testConcurrency, testTurn, untilHostEases } from './test-runs.mjs';
import { runningNow } from './turn-line.mjs';
import { machineFile } from '../shared/machine-gate.mjs';
import { ended, nodeWrites, until, writeWhole, written } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { baseRepo, madeOnce } from './made-once.mjs';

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

// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// The file blocks its own event loop, so its per-file limit can't end it and only the run's watch does (test-watch.mjs,
// whose own tests cover when). The watch here stops it once the hung file has started its child, the quick file's
// result is in and its process is gone, not at a time limit. A file's result can be heard while its process is still
// exiting, when ps would name it as running too.
test('a suite its watch stops is killed with its whole process group, and the land refuses naming the file still running, saving the partial output and the processes left', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(path.join(tree, 'board'), { recursive: true });
  const pidFile = path.join(dir, 'grandchild.pid');
  fs.writeFileSync(path.join(tree, 'board', 'hang.test.mjs'), `import test from 'node:test';
import { spawn } from 'node:child_process';
test('hangs', () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  ${nodeWrites(pidFile, 'child.pid')}
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
});
`);
  fs.writeFileSync(path.join(tree, 'a-quick.test.mjs'), "import test from 'node:test';\ntest('quick', () => {});\n");
  const grandchild = written(pidFile).then(Number);
  const said = [];
  let stopped = null, running;
  const watch = {
    covers() {}, stopped: () => stopped,
    async attach(part) {
      // The runner writes the quick file's end once it sees its process exit.
      const quickEnded = () => /^ok \d+ - quick$/m.test(part.output()) && !part.running().includes('a-quick.test.mjs');
      await Promise.all([grandchild, until(quickEnded, 'the quick file never passed and ended')]);
      running = part.running();
      stopped = { after: '5 minutes', why: 'nobody answered in 15 minutes' };
      part.stop();
    },
  };
  await assert.rejects(
    passTests(tree, { say: (l) => said.push(l), runTests: (d) => nodeTests(d, { watch }), outcome: 'nothing landed' }),
    (e) => {
      assert.deepEqual(running, ['board/hang.test.mjs']);
      const [first, logLine] = e.message.split('\n');
      assert.equal(first, 'tests stopped past their time limit of 5 minutes in board/hang.test.mjs (nobody answered in 15 minutes); nothing landed');
      const log = logLine.match(/^Full test output: (.+)$/)?.[1];
      assert.equal(path.dirname(log), path.join(dir, '.claude', 'kickflip', 'logs'));
      const saved = fs.readFileSync(log, 'utf8');
      assert.match(saved, /^TAP version 13\n/);
      assert.match(saved, /ok \d+ - quick/);
      assert.match(saved, /# processes still running at the cutoff\n(.*\n)*.*board\/hang\.test\.mjs/);
      return true;
    });
  assert.deepEqual(said, []);
  await ended([await grandchild]);
});

test('a test that runs past the per-test limit fails as timed out, and the rest of the suite still runs', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'slow.test.mjs'), "import test from 'node:test';\ntest('slow', () => new Promise((r) => setTimeout(r, 4000)));\n");
  fs.writeFileSync(path.join(tree, 'after.test.mjs'), "import test from 'node:test';\ntest('after', () => {});\n");
  // The limit is long enough for the other file to start under load: on Node 22 it covers the file's start too.
  assert.ok(testArgs(2000, ['slow.test.mjs']).includes('--test-timeout=2000'));
  let part, covered;
  const watch = { attach: (p) => { part = p; }, covers: (files, of) => { covered = [files.toSorted(), of]; }, stopped: () => null };
  const r = await nodeTests(tree, { testLimit: 2000, watch });
  // What the run's watch is told, from each file's start and end, still there once the run's folder is gone. The other
  // file has seconds too when a loaded host takes one to start it.
  assert.deepEqual([covered, part.running()], [[['after.test.mjs', 'slow.test.mjs'], 2], []]);
  assert.ok(part.times()['slow.test.mjs'] >= 2);
  assert.equal(r.ok, false);
  assert.equal(r.pass, 1);
  assert.equal(r.hung, undefined);
  assert.equal(r.failures.length, 1);
  // Node 22 times out the whole file and names it; Node 26 times out the one test and names it.
  assert.match(r.failures[0], /^(slow|\S*slow\.test\.mjs)\n.*slow\.test\.mjs:\d+:\d+\n  test timed out after 2000ms/);
});

test('a test file whose process is killed outright counts as ended', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'killed.test.mjs'), "process.kill(process.pid, 'SIGKILL');\n");
  let part;
  const r = await nodeTests(tree, { watch: { attach: (p) => { part = p; }, covers() {}, stopped: () => null } });
  assert.equal(r.ok, false);
  assert.deepEqual(part.running(), []);
});

// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
test('a test file gone the per-file limit with no test finishing, held open after its tests, stuck in one or before any, fails by name with what holds it and the test it is in, and the rest of the suite still passes', async (t) => {
  const dir = home(t);
  manualFileTimers(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  // Each stuck file moves its own clock past the limit once it is where it stays. The runner's kill, a minute past the
  // limit, is on real time, so the limit is long enough for a loaded host to start each file.
  const moveOn = 'setImmediate(() => advanceTimers(600_000))';
  fs.writeFileSync(path.join(tree, 'held.test.mjs'), `import test from 'node:test';\ntest('done', () => { ${moveOn}; });\nsetInterval(() => {}, 1000);\n`);
  fs.writeFileSync(path.join(tree, 'stalls.test.mjs'), `import test from 'node:test';\ntest('first', () => {});\ntest('waits', () => new Promise(() => { setInterval(() => {}, 1000); ${moveOn}; }));\n`);
  fs.writeFileSync(path.join(tree, 'stuck.test.mjs'), `import test from 'node:test';\n${moveOn};\nawait new Promise(() => setInterval(() => {}, 1000));\ntest('never', () => {});\n`);
  fs.writeFileSync(path.join(tree, 'fine.test.mjs'), "import test from 'node:test';\ntest('fine', () => {});\n");
  const r = await nodeTests(tree, { fileLimit: 600_000 });
  assert.equal(r.ok, false);
  assert.equal(r.hung, undefined);
  assert.equal(r.pass, 3);
  assert.deepEqual(r.failedFiles, ['held.test.mjs', 'stalls.test.mjs', 'stuck.test.mjs']);
  const failures = r.failures.filter((f) => /^\S*\.test\.mjs\n/.test(f)).toSorted();
  assert.equal(failures.length, 3);
  const said = (name, words) => new RegExp(`^\\S*${name}\\.test\\.mjs\\n.*${name}\\.test\\.mjs:\\d+:\\d+\\n  Error: test file still running ${words}, held open by .*Timeout`);
  assert.match(failures[0], said('held', '10 minutes after its last finished test'));
  assert.match(failures[1], said('stalls', '10 minutes after its last finished test, in "waits"'));
  assert.match(failures[2], said('stuck', 'after 10 minutes'));
});

// docs/adr/2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md
// A file whose tests keep finishing runs past its limit, which counts from the last finished test. Each step moves the
// file's clock by less than the limit, and all of them together over it.
test('a test file still finishing tests past its limit is not cut off', async (t) => {
  const dir = home(t);
  manualFileTimers(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'steady.test.mjs'), "import test from 'node:test';\nfor (const n of [1, 2, 3]) test(`step ${n}`, () => { advanceTimers(400_000); });\n");
  assert.deepEqual(await nodeTests(tree, { fileLimit: 600_000 }), { ok: true, pass: 3, fail: 0 });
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
  assert.equal(r.signal, 'SIGKILL');
  assert.match(r.stderr, /^Error: test file still running after 4 seconds, held open by [^\n]*Timeout\n$/);
  assert.doesNotMatch(r.stderr, /waiting on/);
});

// [A stuck test file's process is killed](../docs/adr/2026-12-24-0442-a-stuck-test-files-process-is-killed.md)
// A read of a named pipe nobody writes to blocks a thread of the file's process, which node's exit waits for. The file
// moves its own clock on once its test has timed out, and the child it left would hold its output open past its end: that
// child says so in a file if its sleep ever runs out.
// [A test file the runner kills ends with what it started](../docs/adr/2026-12-24-1237-a-test-file-the-runner-kills-ends-with-what-it-started.md)
// On Node 22 the per-test limit is the whole file's too, so there the runner kills the file as its test times out.
test('a test file whose exit a read that never ends blocks is ended once its test has timed out, with what it started, and the rest of the suite still passes', async (t) => {
  const dir = home(t);
  manualFileTimers(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const pipe = path.join(dir, 'pipe');
  execFileSync('mkfifo', [pipe]);
  const pidFile = path.join(dir, 'child.pid');
  const slept = path.join(dir, 'slept');
  fs.writeFileSync(path.join(tree, 'reads.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
test.afterEach(() => { setImmediate(() => advanceTimers(60_000)); });
test('reads', () => {
  const child = spawn('/bin/sh', ['-c', 'sleep 600; : > "$0"', ${JSON.stringify(slept)}], { stdio: 'inherit' });
  ${nodeWrites(pidFile, 'child.pid')}
  return fs.promises.readFile(${JSON.stringify(pipe)});
});
`);
  fs.writeFileSync(path.join(tree, 'fine.test.mjs'), "import test from 'node:test';\ntest('fine', () => {});\n");
  const r = await nodeTests(tree, { testLimit: 2000 });
  assert.deepEqual([r.ok, r.pass, r.hung, r.failedFiles], [false, 1, undefined, ['reads.test.mjs']]);
  await ended([Number(await written(pidFile))]);
  assert.ok(!fs.existsSync(slept), 'the run waited for the child to end by itself');
  // Node 22 names the file and Node 26 the test, whose file then ends itself, saying what held it.
  assert.match(r.failures[0], /^(reads|\S*reads\.test\.mjs)\n.*reads\.test\.mjs:\d+:\d+\n  test timed out after 2000ms/);
  if (r.failedTests[0] === 'reads') assert.match(fs.readFileSync(r.log, 'utf8'), /# Error: test file still running 1 minute after its last finished test, held open by .*, waiting on .*sleep 600$/m);
});

// The file's own code is blocked, so no timer of its own fires and only the runner can end it. The runner's clock, a
// preload of the test's, moves on once the other file has ended and this one is stuck.
test("a test file whose own code is blocked is killed by the runner a minute past the file's limit and fails by name, and the rest of the suite still passes", async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const pipe = path.join(dir, 'pipe');
  execFileSync('mkfifo', [pipe]);
  const stuck = path.join(dir, 'stuck');
  const clock = path.join(dir, 'runner-clock.cjs');
  fs.writeFileSync(clock, `const fs = require('node:fs');
if (process.execArgv.includes('--test')) {
  const timers = new Set();
  globalThis.setTimeout = (fire, ms) => { const timer = { fire, ms, refresh() {} }; timers.add(timer); return timer; };
  globalThis.clearTimeout = (timer) => { timers.delete(timer); };
  const ended = () => fs.existsSync(process.env.KICKFLIP_TEST_TIMES) && fs.readFileSync(process.env.KICKFLIP_TEST_TIMES, 'utf8').includes('"ended"');
  const look = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(stuck)}) || !ended() || timers.size !== 1) return;
    clearInterval(look);
    for (const { fire, ms } of timers) if (ms === 11 * 60_000) fire();
  }, 20);
}
`);
  fs.writeFileSync(path.join(tree, 'blocked.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
test('blocks', () => {
  ${nodeWrites(stuck, "''")}
  fs.readFileSync(${JSON.stringify(pipe)});
});
`);
  fs.writeFileSync(path.join(tree, 'fine.test.mjs'), "import test from 'node:test';\ntest('fine', () => {});\n");
  const old = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${old ?? ''} --require=${JSON.stringify(clock)}`;
  t.after(() => { if (old === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = old; });
  const r = await nodeTests(tree);
  assert.deepEqual([r.ok, r.pass, r.hung, r.failedFiles, r.failures.length], [false, 1, undefined, ['blocked.test.mjs'], 1]);
  assert.match(r.failures[0], /^\S*blocked\.test\.mjs\n.*blocked\.test\.mjs:\d+:\d+\n  Error: test file killed 11 minutes after it last reported anything: it was stuck and couldn't end itself$/);
  assert.deepEqual(r.setupFiles, ['blocked.test.mjs'], "the base's own failure never excuses it");
});

test('a suite that passes resolves with its counts and saves no log', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'a.test.mjs'), "import test from 'node:test';\ntest('a', () => {});\ntest('b', () => {});\n");
  assert.deepEqual(await nodeTests(tree), { ok: true, pass: 2, fail: 0 });
  assert.equal(fs.existsSync(path.join(dir, '.claude', 'kickflip', 'logs')), false);
});

// [One way to stop everything a run started](../docs/adr/2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)
test('a child a passing test left running is gone once the run has ended, one in a process group of its own too', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const pidFile = path.join(dir, 'child.pid');
  // perl makes the group, as Xcode's compiler makes its own, and sleep is no node process, so only the run's end stops it.
  fs.writeFileSync(path.join(tree, 'leaves.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
test('leaves children running', () => {
  const children = [spawn('sleep', ['600'], { stdio: 'ignore' }), spawn('perl', ['-e', 'setpgrp(0, 0); exec @ARGV', 'sleep', '600'], { stdio: 'ignore' })];
  for (const child of children) child.unref();
  fs.writeFileSync(${JSON.stringify(pidFile)}, children.map((child) => child.pid).join(' '));
});
`);
  assert.deepEqual(await nodeTests(tree), { ok: true, pass: 1, fail: 0 });
  assert.deepEqual(fs.readFileSync(pidFile, 'utf8').split(' ').map(Number).filter(alive), []);
});

test("a suite's tests get a failing tailscale stub, so no hub they start reaches the host's Tailscale", async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  fs.writeFileSync(path.join(tree, 'env.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { tailscaleDaemon } from ${JSON.stringify(new URL('../shared/tailscale.mjs', import.meta.url).href)};
test('stub', async () => assert.deepEqual(await tailscaleDaemon(),{ kind: 'cli', cli: '/usr/bin/false' }));
`);
  assert.deepEqual(await nodeTests(tree), { ok: true, pass: 1, fail: 0 });
});

test('a suite run starts at most half the cores of test files at once, and at least two', () => {
  assert.equal(testConcurrency(), Math.max(2, Math.floor(os.availableParallelism() / 2)));
  assert.ok(testArgs(1000, ['a.test.mjs']).includes(`--test-concurrency=${testConcurrency()}`));
});

// docs/adr/2026-12-05-2330-a-land-runs-the-changes-own-tests-first.md
// A repo on main with a shared module and a test of it that leaves a mark beside the repo once it runs, and a branch that
// edits the module and adds its own test, failing or passing. Each is made once and copied.
const ownFirst = [false, true].map((ownPasses) => madeOnce((repo) => {
  const git = baseRepo(repo, {
    'shared.mjs': 'export const n = 1;\n',
    'other.test.mjs': "import test from 'node:test';\nimport fs from 'node:fs';\nimport { n } from './shared.mjs';\ntest('other', () => { fs.writeFileSync(`${import.meta.dirname}/../other-ran`, String(n)); });\ntest('other two', () => {});\n",
  });
  git('switch', '--quiet', '-c', 'change');
  fs.writeFileSync(path.join(repo, 'shared.mjs'), 'export const n = 2;\n');
  fs.writeFileSync(path.join(repo, 'own.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { n } from './shared.mjs';\ntest('own', () => assert.equal(n, ${ownPasses ? 2 : 3}));\n`);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'change');
}));
// A copy of the repo copy makes, in a HOME of the test's own. → {repo, mark}
function copied(t, copy) {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  copy(repo);
  return { repo, mark: path.join(dir, 'other-ran') };
}
const ownFirstRepo = (t, ownPasses) => copied(t, ownFirst[Number(ownPasses)]);
const recorder = () => {
  const lines = [];
  const words = (kind) => async (w) => { lines.push([kind, w]); };
  return { lines, report: { start: words('start'), update: words('update'), end: words('end') } };
};

test("a land runs the test files its change adds or edits first, and stops there when they fail, the other files never starting", async (t) => {
  const { repo, mark } = ownFirstRepo(t, false);
  const said = [];
  const { lines, report } = recorder();
  const run = await affectedRun('main', (l) => said.push(l))(repo, { report });
  assert.equal(run.ok, false);
  assert.deepEqual(run.failedFiles, ['own.test.mjs']);
  assert.deepEqual(run.touched, ['other.test.mjs', 'own.test.mjs']);
  assert.equal(fs.existsSync(mark), false);
  assert.deepEqual(said, ["testing the change's own tests first, 1 test files"]);
  assert.deepEqual(lines.filter(([kind]) => kind === 'start'), [['start', 'own tests, 1 test files']]);
});

test('a passing own stage goes on to the other test files the change affects, and the two runs answer as one', async (t) => {
  const { repo, mark } = ownFirstRepo(t, true);
  const said = [];
  const { lines, report } = recorder();
  const run = await affectedRun('main', (l) => said.push(l))(repo, { report });
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual([run.pass, run.fail], [3, 0]);
  assert.deepEqual(run.touched, ['other.test.mjs', 'own.test.mjs']);
  assert.equal(fs.existsSync(mark), true);
  assert.deepEqual(said, ["testing the change's own tests first, 1 test files", 'testing the other 1 test files the change affects']);
  assert.deepEqual(lines.filter(([kind]) => kind === 'start'), [['start', 'own tests, 1 test files'], ['start', 'other tests, 1 test files']]);
});

// [A land runs the repo-wide checks with the change's own tests first](../docs/adr/2026-12-21-1800-a-land-runs-the-repo-wide-checks-with-the-changes-own-tests-first.md)
// ownFirstRepo with check.test.mjs, a check its test map names that the change doesn't reach.
const checked = [false, true].map((ownPasses) => [false, true].map((checkPasses) => madeOnce((repo) => {
  ownFirst[Number(ownPasses)](repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('switch', '--quiet', 'main');
  fs.mkdirSync(path.join(repo, 'board'));
  fs.writeFileSync(path.join(repo, 'board/test-map.json'), '{"checks":["check.test.mjs"]}\n');
  fs.writeFileSync(path.join(repo, 'check.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('check', () => assert.ok(${checkPasses}));\n`);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'check');
  git('switch', '--quiet', 'change');
  git('rebase', '--quiet', 'main');
})));
const checksRepo = (t, { checkPasses, ownPasses = true }) => copied(t, checked[Number(ownPasses)][Number(checkPasses)]);

test("a land runs the repo's checks with the change's own tests first, and a failing check stops it before the other files", async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: false });
  const said = [];
  const { lines, report } = recorder();
  const run = await affectedRun('main', (l) => said.push(l))(repo, { report });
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
  const run = await affectedRun('main', (l) => said.push(l))(repo);
  assert.equal(run.ok, false);
  assert.equal(fs.existsSync(mark), false);
  assert.deepEqual(said, ["testing the repo's checks first, 1 test files"]);
});

test('passing checks and own tests go on to the other files', async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: true });
  const run = await affectedRun('main', () => {})(repo);
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual([run.pass, run.fail], [4, 0]);
  assert.equal(fs.existsSync(mark), true);
});

test("a check that fails on the base too is excused only after the other files have run", async (t) => {
  const { repo, mark } = checksRepo(t, { checkPasses: false });
  const onBaseRun = (files) => failingOnBase(repo, 'main', files);
  const passed = await passTests(repo, { say: () => {}, runTests: affectedRun('main', () => {}), outcome: 'nothing landed', onBaseRun });
  assert.deepEqual(passed, { failingOnBase: ['check.test.mjs'] });
  assert.equal(fs.existsSync(mark), true);
});

test('after a check is excused, a failure among the other files still refuses', async (t) => {
  const { repo } = checksRepo(t, { checkPasses: false });
  fs.writeFileSync(path.join(repo, 'shared.mjs'), 'export const n = 2;\nexport const broken = true;\n');
  fs.appendFileSync(path.join(repo, 'other.test.mjs'), "import * as all from './shared.mjs';\ntest('other three', () => { if (all.broken) throw new Error('broken'); });\n");
  const onBaseRun = (files) => failingOnBase(repo, 'main', files);
  await assert.rejects(passTests(repo, { say: () => {}, runTests: affectedRun('main', () => {}), outcome: 'nothing landed', onBaseRun }), /other three/);
});

// [A land leaves the browser tests it didn't edit to the nightly](../docs/adr/2026-12-25-2330-a-land-leaves-the-browser-tests-it-didnt-edit-to-the-nightly.md)
// ownFirstRepo with two tests of the shared module, page.test.mjs and edited.test.mjs, each with a plain case and a drawn
// one that needs Chrome. The change edits the second when edits is set. Each case that runs leaves its name in ran.
// pagePasses: whether page.test.mjs's drawn case passes, on main and the change alike.
function browserRepo(t, { edits = false, pagePasses = true, subject = 'change' } = {}) {
  const { repo } = ownFirstRepo(t, true);
  const ran = path.join(path.dirname(repo), 'ran');
  fs.mkdirSync(ran);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  const file = (name, passes = true) => `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromeInstalled } from './helper.mjs';
import './shared.mjs';
const ran = (which) => fs.writeFileSync(${JSON.stringify(`${ran}/${name}-`)} + which, '');
test('plain', () => ran('plain'));
test('drawn', { skip: !chromeInstalled }, () => { ran('drawn'); assert.ok(${passes}); });
`;
  git('switch', '--quiet', 'main');
  fs.mkdirSync(path.join(repo, 'board'));
  fs.writeFileSync(path.join(repo, 'board/test-map.json'), '{"browser":"chromeInstalled"}\n');
  fs.writeFileSync(path.join(repo, 'helper.mjs'), "export const chromeInstalled = process.env.KICKFLIP_BROWSER_TESTS !== 'off';\n");
  fs.writeFileSync(path.join(repo, 'page.test.mjs'), file('page', pagePasses));
  fs.writeFileSync(path.join(repo, 'edited.test.mjs'), file('edited'));
  git('add', '-A');
  git('commit', '--quiet', '-m', 'browser tests');
  git('switch', '--quiet', 'change');
  git('rebase', '--quiet', 'main');
  if (edits) fs.appendFileSync(path.join(repo, 'edited.test.mjs'), '// edited\n');
  git('commit', '--quiet', '--all', '--amend', '-m', subject);
  return { repo, ran: () => fs.readdirSync(ran).sort() };
}

test('a land runs the browser tests of the files its change edits, and leaves those of the others to the nightly, saying how many', async (t) => {
  const { repo, ran } = browserRepo(t, { edits: true });
  const said = [];
  const run = await affectedRun('main', (l) => said.push(l))(repo);
  assert.equal(run.ok, true, run.failures?.join('\n'));
  assert.deepEqual(ran(), ['edited-drawn', 'edited-plain', 'page-plain']);
  assert.deepEqual(said, ["testing the change's own tests first, 2 test files", 'testing the other 2 test files the change affects, 1 without its browser tests, which the nightly runs']);
});

test('a land of a change with no test of its own runs no browser test, and a run of every test file runs them all', async (t) => {
  const { repo, ran } = browserRepo(t);
  execFileSync('git', ['-C', repo, 'rm', '--quiet', '-f', 'own.test.mjs']);
  const said = [];
  await affectedRun('main', (l) => said.push(l))(repo);
  assert.deepEqual(ran(), ['edited-plain', 'page-plain']);
  assert.deepEqual(said, ['testing the 3 test files the change affects, 2 without their browser tests, which the nightly runs']);
  await repoRun({})(repo);
  assert.deepEqual(ran(), ['edited-drawn', 'edited-plain', 'page-drawn', 'page-plain']);
});

test("a release's land runs every browser test it affects, and one that fails on main too holds it for main's fix", async (t) => {
  const good = browserRepo(t, { subject: 'chore(release): 1.2.3' });
  assert.equal((await affectedRun('main', () => {})(good.repo)).ok, true);
  assert.ok(good.ran().includes('page-drawn'));

  const { repo } = browserRepo(t, { subject: 'chore(release): 1.2.3 (o/r#9)', pagePasses: false });
  const onBaseRun = (files, of) => failingOnBase(repo, 'main', files, of);
  const e = await passTests(repo, { say: () => {}, runTests: affectedRun('main', () => {}), outcome: 'nothing landed', onBaseRun }).catch((err) => err);
  assert.deepEqual(e.failsOnBase, ['page.test.mjs']);
});

// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
test("the first stage alone runs the checks and the change's own tests, and never the other files, an excused check included", async (t) => {
  for (const checkPasses of [true, false]) {
    const { repo, mark } = checksRepo(t, { checkPasses });
    const said = [];
    const { lines, report } = recorder();
    const onBaseRun = (files) => failingOnBase(repo, 'main', files);
    const passed = await passTests(repo, { say: () => {}, runTests: checksRun('main', (l) => said.push(l)), outcome: 'nothing was handed back', report, onBaseRun });
    assert.deepEqual(passed, checkPasses ? undefined : { failingOnBase: ['check.test.mjs'] });
    assert.equal(fs.existsSync(mark), false);
    assert.deepEqual(said, ["testing the repo's checks and the change's own tests, 2 test files; the land runs the rest"]);
    assert.deepEqual(lines.filter(([kind]) => kind === 'start'), [['start', 'checks and own tests, 2 test files']]);
  }
});

test('the first stage alone refuses on a failing test of the change', async (t) => {
  const { repo, mark } = ownFirstRepo(t, false);
  const run = await checksRun('main', () => {})(repo);
  assert.deepEqual([run.ok, run.failedFiles, fs.existsSync(mark)], [false, ['own.test.mjs'], false]);
});

test('the first stage alone passes, saying so, on a change with no test of its own in a repo with no checks', async (t) => {
  const { repo, mark } = ownFirstRepo(t, true);
  execFileSync('git', ['-C', repo, 'rm', '--quiet', '-f', 'own.test.mjs']);
  const said = [];
  await passTests(repo, { say: (l) => said.push(l), runTests: checksRun('main', (l) => said.push(l)), outcome: 'nothing was handed back' });
  assert.deepEqual([said, fs.existsSync(mark)], [["no repo check and no test of the change's own to run; the land runs the tests it affects"], false]);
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
  const run = await affectedRun('main', (l) => said.push(l))(repo);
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
  const hung = await passTests('/wt', { runTests: () => ({ ok: false, hung: { after: '5 minutes', why: 'x', files: ['x.test.mjs'] } }), outcome: 'nothing landed' }).catch((e) => e);
  assert.deepEqual([/^tests stopped past/.test(hung.message), hung.refusal], [true, undefined]);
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

// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
test('a failing run names its failing tests, a subtest under its parent and not the parent too, and its refusal keeps them, or why a run that names none failed', async (t) => {
  const dir = path.join(home(t), 'tree');
  fs.mkdirSync(dir);
  const files = {
    'names.test.mjs': "import test from 'node:test';\ntest('good', () => {});\ntest('outer', async (t) => { await t.test('inner', () => { throw new Error('one\\ntwo\\nthree\\nfour'); }); });\n",
    'alone.test.mjs': "import test from 'node:test';\ntest('alone', () => { console.error('on stderr'); throw new Error('alone broke'); });\n",
    'crash.test.mjs': "throw new Error('module crash');\n",
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  const refused = (runTests) => passTests(dir, { say: () => {}, runTests, outcome: 'nothing landed' }).catch((e) => e);
  const named = await refused((d) => nodeTests(d, { files: Object.keys(files) }));
  assert.equal(named.refusal, 'tests');
  assert.deepEqual(named.hit.tests.filter((name) => ['good', 'outer', 'alone', 'outer > inner'].includes(name)).sort(), ['alone', 'outer > inner']);
  // Each failure prints with its file and no more than three lines of its error; the whole output is in the log it names.
  assert.match(named.message, /^tests failed in .* \(4 failing\); nothing landed\n/);
  assert.match(named.message, /alone broke/);
  assert.match(named.message, /Error: module crash/);
  assert.match(named.message, /one\n.*two\n.*three/);
  assert.doesNotMatch(named.message, /four/);
  for (const name of Object.keys(files)) assert.ok(named.message.includes(path.join(dir, name)), name);
  const log = named.message.match(/^Full test output: (.+)$/m)?.[1];
  assert.equal(path.dirname(log), path.join(process.env.HOME, '.claude', 'kickflip', 'logs'));
  const tap = fs.readFileSync(log, 'utf8');
  assert.match(tap, /^TAP version 13\n/);
  for (const kept of [/not ok .*inner/, /four/, /on stderr/]) assert.match(tap, kept);

  const unnamed = await refused(async () => ({ ok: false, fail: 0, failures: ['exit 1'], error: 'exit 1' }));
  assert.deepEqual([unnamed.refusal, unnamed.hit], ['tests', { error: 'exit 1' }]);
});

test("a land isn't excused by a file that fails on the base before its checks: it refuses as the change's own failure", async (t) => {
  home(t);
  const run = (setupFiles = []) => () => ({ ok: false, fail: 1, failedFiles: ['x.test.mjs'], signatures: { 'x.test.mjs': ['a'] }, setupFiles, touched: ['x.test.mjs'], failures: ['x'] });
  const base = (setupFiles = []) => async () => ({ failedFiles: ['x.test.mjs'], signatures: { 'x.test.mjs': ['a'] }, setupFiles });
  for (const [here, there] of [[[], ['x.test.mjs']], [['x.test.mjs'], ['x.test.mjs']], [['x.test.mjs'], []]]) {
    const e = await passTests('/wt', { say: () => assert.fail('excused'), runTests: run(here), outcome: 'nothing landed', onBaseRun: base(there), report: undefined }).catch((err) => err);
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

// [Every wait on a command is listed, and the list only shrinks](../docs/adr/2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md)
test("making a base checkout never holds the process that asked for it, the hub's in a nightly run", async (t) => {
  const dir = home(t);
  const repo = path.join(dir, 'repo');
  const bins = path.join(dir, 'bin');
  const [began, release] = ['began', 'release'].map((name) => path.join(dir, name));
  for (const folder of [repo, bins]) fs.mkdirSync(folder);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('commit', '--quiet', '--allow-empty', '-m', 'base');
  // git worktree list, its first command, goes on only once this process has seen it begin, and gives up on a process it
  // holds still; worktree add does the same.
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const held = (name) => `touch '${began}-${name}'; n=0; while [ ! -e '${release}-${name}' ]; do n=$((n+1)); [ $n -gt 1200 ] && exit 9; sleep 0.05; done`;
  fs.writeFileSync(path.join(bins, 'git'), `#!/bin/sh\ncase " $* " in *" worktree list "*) ${held('list')} ;; *" worktree add "*) ${held('add')} ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${bins}:${old}`;
  t.after(() => { process.env.PATH = old; });
  const seen = ['list', 'add'].map((name) => written(`${began}-${name}`).then(() => writeWhole(`${release}-${name}`, '')));
  assert.equal(await onCheckout(repo, 'main', 'to test', async (wt) => fs.existsSync(path.join(wt, '.git'))), true);
  await Promise.all(seen);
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
  const say = (l) => steps.push(`said: ${l}`);
  assert.equal(await untilHostEases({ say, report, wait }), true, 'it had to wait');
  assert.deepEqual(steps, [`said: ${HOST_BUSY}`, `line: ${HOST_BUSY}`, 'waited', 'waited']);
  assert.equal(HOST_BUSY, 'waiting: the host is busy');
  // A host that isn't busy holds nothing, and says nothing.
  steps.length = 0;
  assert.equal(await untilHostEases({ say, report, wait }), false);
  assert.deepEqual(steps, []);
});

// docs/adr/2026-12-01-2334-a-land-runs-its-tests-one-at-a-time-and-reaches-fewer-tests.md
test("one land runs its tests at a time: a second waits for the first's run to end, saying so once on its line", async (t) => {
  home(t);
  const first = turnHeld('#1');
  await first.started;
  const steps = [];
  // The first run ends once the second's wait is on its line.
  const report = { update: async (words, { busy }) => { steps.push(`line: ${words}${busy ? ', busy' : ''}`); first.release(); } };
  await testTurn('#2', async () => { steps.push('ran'); }, { say: (l) => steps.push(`said: ${l}`), report });
  await first.done;
  assert.deepEqual(steps, ["said: waiting: next, after #1's tests", "line: waiting: next, after #1's tests, busy", 'ran']);
});

// A land's run that holds its turn until released; started resolves once it holds the turn.
function turnHeld(card) {
  let release, begin;
  const started = new Promise((r) => { begin = r; });
  const done = testTurn(card, () => new Promise((resolve) => { release = resolve; begin(); }), { onWait: () => assert.fail('a free turn is taken at once') });
  return { started, release: () => release(), done };
}

// docs/adr/2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md
// Every process the run's test starts writes its pid in a file of its own.
test('a run whose starter is killed mid-test leaves none of its processes running, detached or not', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  // The test file's process, the two it starts and the detached one the second starts.
  const names = ['file', 'detached', 'child', 'grandchild'];
  const stand = (name) => `${nodeWrites(path.join(dir, name), 'process.pid')} setInterval(() => {}, 1 << 30);`;
  const parent = `${stand('child')} require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(stand('grandchild'))}], { detached: true, stdio: 'ignore' });`;
  fs.writeFileSync(path.join(tree, 'hold.test.mjs'), `import test from 'node:test';
import { spawn } from 'node:child_process';
test('holds', () => {
  spawn(process.execPath, ['-e', ${JSON.stringify(stand('detached'))}], { detached: true, stdio: 'ignore' }).unref();
  spawn(process.execPath, ['-e', ${JSON.stringify(parent)}], { stdio: 'ignore' });
  ${stand('file')}
  return new Promise(() => {});
});
`);
  const starter = startedRun(tree);
  const pids = Promise.all(names.map((name) => written(path.join(dir, name)).then(Number)));
  t.after(async () => { starter.kill('SIGKILL'); for (const pid of await pids) { try { process.kill(pid, 'SIGKILL'); } catch {} } });
  await pids;
  starter.kill('SIGKILL');
  await ended(await pids);
});
// A process that runs tree's tests, as run says.
const startedRun = (tree, run = 'nodeTests(tree)') => spawn(process.execPath, ['--input-type=module', '-e', `import { nodeTests, testTurn } from ${JSON.stringify(new URL('./test-runs.mjs', import.meta.url).href)}; const tree = ${JSON.stringify(tree)}; await ${run};`], { stdio: 'ignore' });

// [The system says whether a run is alive](../docs/adr/2026-12-25-0621-the-system-says-whether-a-run-is-alive.md)
test("a killed land's, check's or own test run keeps its place in the line until its keeper has stopped it", async (t) => {
  const dir = home(t);
  for (const [name, ask] of Object.entries({ land: {}, check: { check: true }, own: { outside: true } })) {
    const tree = path.join(dir, name);
    fs.mkdirSync(tree);
    const pidFile = path.join(dir, `${name}.pid`);
    fs.writeFileSync(path.join(tree, 'holds.test.mjs'), `import test from 'node:test';
test('holds', () => { ${nodeWrites(pidFile, 'process.pid')} setInterval(() => {}, 1 << 30); return new Promise(() => {}); });
`);
    const starter = startedRun(tree, `testTurn('T-1', () => nodeTests(tree), ${JSON.stringify(ask)})`);
    t.after(() => { starter.kill('SIGKILL'); });
    const file = Number(await written(pidFile));
    const keeper = Number(execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n')
      .map((row) => row.trim().split(/\s+/)).find(([, ppid, ...args]) => Number(ppid) === starter.pid && args.some((a) => a.endsWith('keeper.mjs')))[0]);
    // Frozen, the keeper stops nothing until it goes on.
    process.kill(keeper, 'SIGSTOP');
    t.after(() => { try { process.kill(keeper, 'SIGCONT'); } catch { /* it has ended */ } });
    starter.kill('SIGKILL');
    await ended([starter.pid]);
    assert.deepEqual([(await runningNow()).map((e) => e.card), alive(file)], [['T-1'], true], name);
    process.kill(keeper, 'SIGCONT');
    await ended([keeper, file]);
    assert.deepEqual(await runningNow(), [], name);
  }
});

// [A heavy command ends with the process that runs it](../docs/adr/2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md)
// The file blocks its event loop, so it can't end itself, and what it starts isn't node, so it checks nothing: only the
// run's keeper ends them.
test('a run whose starter is killed ends a blocked test file and a program it started too', async (t) => {
  const dir = home(t);
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(tree);
  const pidFile = path.join(dir, 'pids');
  fs.writeFileSync(path.join(tree, 'blocked.test.mjs'), `import test from 'node:test';
import { spawn } from 'node:child_process';
test('blocks', () => {
  const program = spawn('sleep', ['600'], { stdio: 'ignore' });
  ${nodeWrites(pidFile, "[process.pid, process.ppid, program.pid].join(' ')")}
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
});
`);
  const starter = startedRun(tree);
  const pids = written(pidFile).then((text) => text.split(' ').map(Number));
  t.after(async () => { starter.kill('SIGKILL'); for (const pid of await pids) { try { process.kill(pid, 'SIGKILL'); } catch {} } });
  await pids;
  starter.kill('SIGKILL');
  await ended(await pids);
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
