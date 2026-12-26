import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, spawnSync } from 'node:child_process';
import { queuedAsks, holdingLandLock, moveQueuedLand } from './land-queue.mjs';
import { landInTurn } from './land.mjs';
import { nodeTests, testTurn } from './test-runs.mjs';
import { machineFile } from '../shared/machine-gate.mjs';
import { landingAlone } from './land-marker.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function home(t) {
  const dir = tempDir('land-queue-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  return dir;
}

test('a land that finds another card landing waits for it, saying whom, and lands when it finishes', async (t) => {
  const dir = home(t);
  const order = [];
  const waited = [];
  let release, holding;
  const held = new Promise((r) => { holding = r; });
  const first = holdingLandLock('#210', async () => { order.push('#210 start'); holding(); await new Promise((r) => { release = r; }); order.push('#210 end'); });
  await held;
  const second = holdingLandLock('#250', async () => { order.push('#250'); }, { onWait: (card) => { waited.push(card); release(); } });
  await Promise.all([first, second]);
  assert.deepEqual(order, ['#210 start', '#210 end', '#250']);
  assert.deepEqual(waited, ['#210']);
  assert.equal(fs.existsSync(path.join(dir, '.claude', 'kickflip', 'land.lock')), false);
});

test('lands waiting on one another go in the order they asked', async (t) => {
  home(t);
  const order = [];
  let release, holding;
  const held = new Promise((r) => { holding = r; });
  const hold = holdingLandLock('#1', () => new Promise((r) => { release = r; holding(); }));
  await held;
  const later = [];
  for (const card of ['#2', '#3', '#4']) {
    let waiting;
    const queued = new Promise((r) => { waiting = r; });
    later.push(holdingLandLock(card, async () => { order.push(card); }, { onWait: waiting }));
    await queued;
  }
  release();
  await Promise.all([hold, ...later]);
  assert.deepEqual(order, ['#2', '#3', '#4']);
});

test('a bump that arrives while a land says whom it waits for counts at once: the land reads the queue again before it watches a file', async (t) => {
  home(t);
  const order = [];
  let release, holding;
  const held = new Promise((r) => { holding = r; });
  const hold = holdingLandLock('#1', () => new Promise((r) => { release = r; holding(); }));
  await held;
  let queued;
  const waiting = new Promise((r) => { queued = r; });
  const second = holdingLandLock('#2', async () => { order.push('#2'); }, { site: '/s', key: 'w/2', onWait: queued });
  await waiting;
  const steps = [];
  const { watch } = fs;
  t.mock.method(fs, 'watch', (file, ...rest) => {
    if (path.basename(path.dirname(file)) === 'land.queue' && JSON.parse(fs.readFileSync(file, 'utf8')).card === '#3') steps.push('watches');
    return watch(file, ...rest);
  });
  const third = holdingLandLock('#3', async () => { order.push('#3'); }, {
    site: '/s', key: 'w/3',
    onWait: async (card) => {
      steps.push(`waits for ${card}`);
      if (card === '#1') release();
      else await moveQueuedLand('/s', 'w/3', true);
    },
  });
  await Promise.all([hold, second, third]);
  assert.deepEqual(steps.slice(0, 2), ['waits for the land ahead', 'waits for #1']);
  assert.deepEqual(order, ['#3', '#2']);
});

test('a lock or queued ask left by a process that is gone is taken over', async (t) => {
  const dir = home(t);
  const kick = path.join(dir, '.claude', 'kickflip');
  fs.mkdirSync(path.join(kick, 'land.queue'), { recursive: true });
  fs.writeFileSync(path.join(kick, 'land.lock'), JSON.stringify({ card: '#9', pid: 2 ** 22 + 1, at: 'x' }));
  fs.writeFileSync(path.join(kick, 'land.queue', '000000000000001-4194305'), '');
  let ran = false;
  await holdingLandLock('#5', async () => { ran = true; });
  assert.equal(ran, true);
  assert.deepEqual(fs.readdirSync(path.join(kick, 'land.queue')), []);
});

test('reading a queue removes a dead process\'s ticket and keeps a live one', async (t) => {
  const queue = path.join(home(t), '.claude', 'kickflip', 'land.queue');
  fs.mkdirSync(queue, { recursive: true });
  fs.writeFileSync(path.join(queue, `000000000000001-000000-${2 ** 22 + 1}`), '{}');
  const live = `000000000000002-000000-${process.pid}`;
  fs.writeFileSync(path.join(queue, live), '{"card":"#1"}');
  assert.deepEqual((await queuedAsks('land')).map((a) => a.ticket), [live]);
  assert.deepEqual(fs.readdirSync(queue), [live]);
});

// docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md: only the fast-forward of main holds the lock.
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const commit = (dir, file, text, subject) => { fs.writeFileSync(path.join(dir, file), text); git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '-m', subject); };
function scratch(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  commit(repo, 'a.txt', 'a\n', 'base');
  const tree = { path: path.join(dir, 'wt'), branch: 'A1', repo, base: 'main', ref: 'A1' };
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', tree.path, 'main');
  commit(tree.path, 'b.txt', 'b\n', 'feat: work\n\nRefs: A1');
  return tree;
}
const quiet = { say: () => {}, restart: () => null, boards: () => [], clone: os.tmpdir() };
// A land's option that tells onWait of its wait for a test turn.
const onTestWait = (onWait) => ({ task: { testWait: { onWait } } });

test('a land runs its rebase and tests without the lock, so another card lands meanwhile', async (t) => {
  const dir = home(t);
  const tree = scratch(dir);
  const lock = path.join(dir, '.claude', 'kickflip', 'land.lock');
  const seen = [];
  await landInTurn(tree, { ...quiet, runTests: () => { seen.push(fs.existsSync(lock)); return { ok: true, pass: 1 }; } });
  assert.deepEqual(seen, [false]);
  assert.equal(git(tree.repo, 'show', 'main:b.txt'), 'b');
});

test('a land whose main moved while its tests ran rebases and tests again, then lands', async (t) => {
  const dir = home(t);
  const tree = scratch(dir);
  let runs = 0;
  const runTests = () => { if (++runs === 1) commit(tree.repo, 'c.txt', 'c\n', 'moved'); return { ok: true, pass: 1 }; };
  await landInTurn(tree, { ...quiet, runTests });
  assert.equal(runs, 2);
  assert.deepEqual([git(tree.repo, 'show', 'main:b.txt'), git(tree.repo, 'show', 'main:c.txt')], ['b', 'c']);
});

// [A land reruns main's failures on the commit it tested on](../docs/adr/2026-12-10-2041-a-land-reruns-mains-failures-on-the-commit-it-tested-on.md)
test("a land whose main gains a failing test's fix while its tests run still finds that failure main's own, rerun on the commit it tested on", async (t) => {
  const dir = home(t);
  const tree = scratch(dir);
  commit(tree.repo, 'bad.test.mjs', "import test from 'node:test';\ntest('bad', () => { throw new Error('boom'); });\n", 'test: bad');
  const runTests = async (wt, opts) => {
    const tests = await nodeTests(wt, { ...opts, files: ['bad.test.mjs'] });
    commit(tree.repo, 'bad.test.mjs', "import test from 'node:test';\ntest('bad', () => {});\n", 'fix: bad');
    return tests;
  };
  const found = [];
  await landInTurn(tree, { ...quiet, hold: true, runTests, found: (files) => { found.push(files); } });
  assert.deepEqual(found, [['bad.test.mjs']]);
});

test('a queued land rebases when its test turn starts and tests once, after the land ahead has landed', async (t) => {
  const dir = home(t);
  const tree = scratch(dir);
  git(tree.repo, 'worktree', 'add', '--quiet', '-b', 'A2', path.join(dir, 'wt2'), 'main');
  const second = { ...tree, path: path.join(dir, 'wt2'), branch: 'A2', ref: 'A2' };
  commit(second.path, 'd.txt', 'd\n', 'feat: work\n\nRefs: A2');
  let release;
  const firstTesting = new Promise((resolve) => { release = resolve; });
  let firstStarted;
  const started = new Promise((resolve) => { firstStarted = resolve; });
  const first = landInTurn(tree, { ...quiet, runTests: async () => { firstStarted(); await firstTesting; return { ok: true, pass: 1 }; } });
  await started;
  const seenOnSecond = [];
  const secondRuns = [];
  let waiting;
  const waited = new Promise((resolve) => { waiting = resolve; });
  const secondLand = landInTurn(second, { ...quiet, ...onTestWait(waiting), runTests: (cwd) => { secondRuns.push(cwd); seenOnSecond.push(fs.existsSync(path.join(cwd, 'b.txt'))); return { ok: true, pass: 1 }; } });
  assert.equal(await waited, 'A1');
  assert.deepEqual(secondRuns, []);
  release();
  await first;
  await secondLand;
  assert.deepEqual(secondRuns, [second.path]);
  assert.deepEqual(seenOnSecond, [true], 'the second land tested on a main that already had the first land');
  assert.deepEqual([git(tree.repo, 'show', 'main:b.txt'), git(tree.repo, 'show', 'main:d.txt')], ['b', 'd']);
});

// [Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)
// A test turn held by card until release; started resolves once it holds the turn.
function turnHeld(card, opts) {
  let release, begin;
  const started = new Promise((r) => { begin = r; });
  const done = testTurn(card, () => new Promise((resolve) => { release = resolve; begin(); }), { say: () => {}, ...opts });
  return { started, release: () => release(), done };
}

test('main moving while a land waits for its turn costs no test run: it rebases when the turn starts, tests once and lands', async (t) => {
  const tree = scratch(home(t));
  const check = turnHeld('#9', { check: true });
  await check.started;
  const seen = [];
  await landInTurn(tree, {
    ...quiet,
    ...onTestWait(() => { commit(tree.repo, 'c.txt', 'c\n', 'moved'); check.release(); }),
    runTests: (cwd) => { seen.push(fs.existsSync(path.join(cwd, 'c.txt'))); return { ok: true, pass: 1 }; },
  });
  await check.done;
  assert.deepEqual(seen, [true], 'one run, on the main that moved');
  assert.equal(git(tree.repo, 'show', 'main:b.txt'), 'b');
});

test('main moving while a land waits for a busy host costs no test run either', async (t) => {
  const dir = home(t);
  const tree = scratch(dir);
  const keep = (state) => { fs.mkdirSync(path.dirname(machineFile(dir)), { recursive: true }); fs.writeFileSync(machineFile(dir), JSON.stringify({ state })); };
  keep('busy');
  const seen = [];
  await landInTurn(tree, {
    ...quiet,
    wait: async () => { commit(tree.repo, 'c.txt', 'c\n', 'moved'); keep('normal'); },
    runTests: (cwd) => { seen.push(fs.existsSync(path.join(cwd, 'c.txt'))); return { ok: true, pass: 1 }; },
  });
  assert.deepEqual(seen, [true]);
});

test('a land that conflicts once its turn starts refuses, naming the files, and gives the turn up', async (t) => {
  const tree = scratch(home(t));
  const check = turnHeld('#9', { check: true });
  await check.started;
  await assert.rejects(landInTurn(tree, {
    ...quiet,
    ...onTestWait(() => { commit(tree.repo, 'b.txt', 'main\n', 'moved'); check.release(); }),
    runTests: () => assert.fail('a conflict runs no tests'),
  }), /rebasing A1 onto main conflicts in b\.txt; resolve it in .* and land again/);
  await check.done;
  await testTurn('#2', () => {}, { onWait: () => assert.fail('the turn is free') });
});

test('a hand-back that asks during a land starts only once main has moved, and the land never waits on itself', async (t) => {
  const tree = scratch(home(t));
  let check;
  // The hand-back is no part of the land, whose turn its own commands are inside.
  const apart = AsyncLocalStorage.snapshot();
  await landInTurn(tree, {
    ...quiet,
    ...onTestWait(() => assert.fail('the land has its turn')),
    runTests: async () => {
      await new Promise((waiting) => { check = apart(() => testTurn('#2', () => git(tree.repo, 'show', 'main:b.txt'), { onWait: waiting, check: true })); });
      return { ok: true, pass: 1 };
    },
  });
  assert.equal(await check, 'b');
});

test('a land with nothing to test takes no turn: it lands while another run holds the only one', async (t) => {
  const tree = scratch(home(t));
  let runs = 0;
  const opts = { ...quiet, runTests: () => { runs++; return { ok: true, pass: 1 }; }, ...onTestWait(() => assert.fail('it waits for no turn')) };
  await landInTurn(tree, { ...opts, hold: true });
  const check = turnHeld('#9', { check: true });
  await check.started;
  await landInTurn(tree, opts);
  assert.deepEqual([runs, git(tree.repo, 'show', 'main:b.txt')], [1, 'b']);
  check.release();
  await check.done;
});

test('a held land whose tested commit is still on top of main lands without testing again; one main moved past is retested', async (t) => {
  const dir = home(t);
  let runs = 0;
  const said = [];
  const opts = { ...quiet, say: (l) => said.push(l), runTests: () => { runs++; return { ok: true, pass: 1 }; } };
  const tree = scratch(dir);
  await landInTurn(tree, { ...opts, hold: true });
  assert.equal(runs, 1);
  await landInTurn(tree, opts);
  assert.equal(runs, 1);
  assert.ok(said.includes('A1 was tested on main as it is now; not testing it again'), said.join('\n'));
  assert.equal(git(tree.repo, 'show', 'main:b.txt'), 'b');

  git(tree.repo, 'worktree', 'add', '--quiet', '-b', 'A2', path.join(dir, 'wt2'), 'main');
  const second = { ...tree, path: path.join(dir, 'wt2'), branch: 'A2', ref: 'A2' };
  commit(second.path, 'd.txt', 'd\n', 'feat: work\n\nRefs: A2');
  await landInTurn(second, { ...opts, hold: true });
  commit(tree.repo, 'e.txt', 'e\n', 'moved');
  await landInTurn(second, opts);
  assert.equal(runs, 3);
  assert.equal(git(tree.repo, 'show', 'main:d.txt'), 'd');
});

test("a Merge tap's land asked for a card already landing joins that land: it waits for it to end and lands nothing itself; any other land refuses", async (t) => {
  home(t);
  const order = [];
  let release;
  const first = landingAlone('#251', async () => { order.push('first start'); await new Promise((r) => { release = r; }); order.push('first end'); return { said: 'landed' }; });
  await assert.rejects(landingAlone('#251', async () => { order.push('refused ran'); }), { message: new RegExp(`^#251 is already landing \\(pid ${process.pid}, since `) });
  const second = landingAlone('#251', async () => { order.push('second ran'); }, { merge: true });
  release();
  assert.deepEqual(await Promise.all([first, second]), [{ said: 'landed' }, { joined: true }]);
  assert.deepEqual(order, ['first start', 'first end']);
  // Another card does not join it.
  const other = await Promise.all([landingAlone('#1', async () => 1), landingAlone('#2', async () => 2)]);
  assert.deepEqual(other, [1, 2]);
});

// The waiter's 5 s recheck can never fire (setTimeout is mocked), so a waiter that finishes was woken by the watch or the
// immediate recheck, not the timer.
const noRecheck = (t) => t.mock.timers.enable({ apis: ['setTimeout'] });
// A land of card, once it holds the lock, till release(). → {done, release}
async function holder(card) {
  const began = Promise.withResolvers();
  const over = Promise.withResolvers();
  const done = holdingLandLock(card, () => { began.resolve(null); return over.promise; });
  await began.promise;
  return { done, release: () => over.resolve(null) };
}

test('a land waiting for the lock wakes when it frees, not on a timer', async (t) => {
  home(t);
  noRecheck(t);
  const { done: first, release } = await holder('#1');
  let ran = false;
  await Promise.all([first, holdingLandLock('#2', async () => { ran = true; }, { onWait: () => release() })]);
  assert.equal(ran, true);
});

// A free the instant a waiter starts watching, while other watches in the process open and close (on macOS each one
// restarts the process's shared directory-watch stream), still wakes the waiter.
function churnWatches(t) {
  const dir = tempDir('land-churn-');
  const timer = setInterval(() => fs.watch(dir).close(), 1);
  t.after(() => { clearInterval(timer); });
}

test('a lock freed the moment its waiter starts watching still wakes the waiter', async (t) => {
  home(t);
  churnWatches(t);
  noRecheck(t);
  for (let i = 0; i < 5; i++) {
    const { done: first, release } = await holder('#1');
    let ran = false;
    await Promise.all([first, holdingLandLock('#2', async () => { ran = true; }, { onWait: () => release() })]);
    assert.equal(ran, true);
  }
});

test('an ask ahead that leaves the moment its waiter starts watching still wakes the waiter', async (t) => {
  home(t);
  churnWatches(t);
  noRecheck(t);
  for (let i = 0; i < 5; i++) {
    let left = false;
    const { done: hold, release } = await holder('#0');
    const ahead = holdingLandLock('#1', async () => {});
    // #2 waits behind #1's ask; the lock frees the moment it starts waiting, so #1 takes it and its ask leaves.
    let ran = false;
    await Promise.all([hold, ahead, holdingLandLock('#2', async () => { ran = true; }, { onWait: () => { if (!left) { left = true; release(); } } })]);
    assert.equal(ran, true);
  }
});

test('a land that ends the moment a Merge tap joins it still wakes the joiner', async (t) => {
  home(t);
  churnWatches(t);
  noRecheck(t);
  for (let i = 0; i < 5; i++) {
    let release;
    const first = landingAlone('#251', () => new Promise((r) => { release = r; }));
    const second = landingAlone('#251', async () => {}, { merge: true });
    release();
    await first;
    assert.deepEqual(await second, { joined: true });
  }
});

test('lands from separate processes go first in, first out', { timeout: 20000 }, async (t) => {
  const dir = home(t);
  const log = path.join(dir, 'order');
  const landQueue = new URL('./land-queue.mjs', import.meta.url).href;
  const child = (card) => new Promise((resolve, reject) => {
    const script = `import(${JSON.stringify(landQueue)}).then((m) => m.holdingLandLock(${JSON.stringify(card)}, async () => require('fs').appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(card + '\n')})))`;
    const p = spawn(process.execPath, ['-e', script], { env: { ...process.env, HOME: dir }, stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${card} exited ${code}`))));
  });
  const queue = path.join(dir, '.claude', 'kickflip', 'land.queue');
  const queued = async (n) => { while ((fs.existsSync(queue) ? fs.readdirSync(queue).length : 0) < n) await sleep(20); };
  const { done: hold, release } = await holder('#0');
  const runs = [];
  for (const [i, card] of ['#1', '#2', '#3'].entries()) { runs.push(child(card)); await queued(i + 1); }
  release();
  await Promise.all([hold, ...runs]);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['#1', '#2', '#3']);
});

// docs/adr/2026-11-18-1400-a-wait-line-goes-quiet-when-its-wait-is-over.md
test('a land says its wait is over once it has its turn, and says nothing when it never waited', async (t) => {
  home(t);
  const said = [];
  const { done: first, release } = await holder('#210');
  const second = holdingLandLock('#250', async () => { said.push('ran'); }, { onWait: () => { said.push('wait'); release(); }, onTurn: () => said.push('turn') });
  await Promise.all([first, second]);
  assert.deepEqual(said, ['wait', 'turn', 'ran']);
  await holdingLandLock('#251', async () => { said.push('ran again'); }, { onTurn: () => said.push('turn again') });
  assert.deepEqual(said, ['wait', 'turn', 'ran', 'ran again']);
});

// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
test('lands take turns round the boards, one each, a bump going first without moving the turn', async (t) => {
  home(t);
  const order = [];
  let release, holding;
  const held = new Promise((r) => { holding = r; });
  const hold = holdingLandLock('#1', () => new Promise((r) => { release = r; holding(); }), { site: '/a', key: 'a/1' });
  await held;
  const queued = [];
  // Each land is queued, waiting, before the next is asked for, so the asks keep their order.
  for (const [card, site] of [['#2', '/a'], ['#3', '/a'], ['#4', '/b'], ['#5', '/a']]) {
    let waits;
    const waiting = new Promise((r) => { waits = r; });
    queued.push(holdingLandLock(card, async () => { order.push(card); }, { site, key: `${site.slice(1)}/${card.slice(1)}`, first: card === '#5', onWait: () => waits() }));
    await waiting;
  }
  release();
  await Promise.all([hold, ...queued]);
  assert.deepEqual(order, ['#5', '#4', '#2', '#3']);
});
