// [Builders commit first, and new words stop their tests](../docs/adr/2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md)
// A builder's `test` run while words reach its task. The change's own test says it began in one file and waits
// for a go in another, so a run with no go ends only by being stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gate, shAwaits, shWrites, writeWhole, written } from '../shared/test-helpers.mjs';
import { at, boardWorktree as worktree, closeTask, commit, git, home, launched, newsOf, onHome, onOrch, ownTest, read, record, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { testBuild } from './test-command.mjs';
import { passNews, takeNews } from './builder-news.mjs';
import { holdingTurn } from './turn-line.mjs';

const KEY = 'w/A1';
const STOPPED = 'stopped: new words arrived, no result';
const stopped = new RegExp(`^${STOPPED}\\.`, 'm');
const said = (name) => path.join(home, name);
const held = () => `${shWrites(said('began'), 'began')}\n${shAwaits(said('go'))}`;
const running = () => written(said('began'));
const go = (words) => writeWhole(said('go'), words);
const logs = () => { const dir = at('kickflip', 'logs'); return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('land-')) : []; };
const say = async (text) => assert.ok(await passNews(site('orch'), KEY, { from: 'orchestrator', text }), 'the build takes the words');
const lastEnd = () => threadOf().findLast((m) => m.test === 'end');

async function building(t, script = held()) {
  onHome(t);
  const repo = scratchRepo({ nodeTests: true });
  launched('orch', KEY);
  const r = await onOrch('builder', 'start', KEY, '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  const wave = at('waves', 'w', 'wave.json');
  const stored = read(wave);
  stored.items.find((i) => i.id === 'A1').lane = 'progress';
  write(wave, stored);
  ownTest(worktree(), script);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
}
// The printed lines of a run in dir that ends without a failure; one that fails throws. during goes on beside it, given
// a promise of the first line that says what the run waits for; a failure in it lets the run go, so it ends too.
async function testing(during, dir = worktree()) {
  const { log } = console;
  const out = [];
  const first = /** @type {PromiseWithResolvers<any>} */ (gate());
  console.log = (line) => { out.push(line); if (line.startsWith('waiting')) first.resolve(line); };
  try {
    await Promise.all([testBuild(site('orch'), { dir, base: 'main' }), during?.(first.promise).catch((e) => { go('over\n'); throw e; })]);
    return out.join('\n');
  } finally { console.log = log; }
}

test('words that reach the task stop its test run, with no failure recorded, and still reach the builder', async (t) => {
  await building(t);
  const out = await testing(async () => { await running(); await say('Make it a button'); });
  assert.match(out, stopped);
  assert.deepEqual([lastEnd().text, lastEnd().failed], [`Working: ${STOPPED}`, undefined]);
  assert.deepEqual(logs(), []);
  assert.deepEqual(newsOf(record()), [['orchestrator', 'Make it a button']], 'the stop leaves them for the builder to read');
  assert.match((await takeNews(site('orch'), KEY)).join('\n'), /the orchestrator wrote: Make it a button/);
});

// A run handed off after 45 seconds goes on while the builder runs other commands, whose hook reads the words.
test('words the builder has read already still stop the run they came during', async (t) => {
  await building(t);
  const out = await testing(async () => {
    await running();
    await say('Make it a button');
    await takeNews(site('orch'), KEY);
  });
  assert.match(out, stopped);
});

// [A busy host holds only heavy work](../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
test("a bumped task's run of more than one file waits for a busy host, and words stop it there; one file goes ahead", async (t) => {
  await building(t);
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  await testing(async () => { await running(); go('on\n'); });
  fs.rmSync(said('began'));
  fs.writeFileSync(path.join(worktree(), 'second.test.mjs'), '');
  assert.equal((await onOrch('item', 'bump', KEY)).code, 0);
  const out = await testing(async (first) => {
    assert.equal(await first, 'waiting: the host is busy');
    await say('Make it a button');
  });
  assert.match(out, stopped);
  assert.equal(fs.existsSync(said('began')), false, 'its tests never began');
});

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
test("a builder's tests wait for a benchmark, and words end their wait there", async (t) => {
  await building(t);
  const over = gate();
  const began = gate();
  const ahead = holdingTurn('T-9', () => { began.resolve(); return over.promise; }, { kind: 'benchmark', check: true });
  await began.promise;
  const out = await testing(async (first) => {
    assert.equal(await first, "waiting: until T-9's benchmark ends");
    await say('Make it a button');
  });
  assert.match(out, stopped);
  assert.equal(fs.existsSync(said('began')), false, 'its tests never began');
  over.resolve();
  await ahead;
});

// [A closing task stops its tests](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
// The task's close as a merge on GitHub makes it, its build a session's own that the board launched nothing for.
async function merged() {
  fs.rmSync(site('orch', 'data', 'launches'), { recursive: true });
  const head = git(worktree(), 'rev-parse', 'HEAD');
  const r = await closeTask('orch', KEY, { by: 'merge', merged: [{ repo: 'o/r', number: 7, head }] });
  assert.equal(r.code, 0, r.err);
}
const mergeable = () => {
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  wave.items.find((i) => i.id === 'A1').prs = [{ repo: 'o/r', number: 7 }];
  write(file, wave);
};
const quietlyStopped = (out) => {
  assert.match(out, /^stopped: its task closed, no result\.$/m);
  assert.equal(lastEnd(), undefined, 'no result on the thread');
  assert.deepEqual(threadOf().filter((m) => m.failed || m.line === 'worktree-kept'), []);
  assert.deepEqual(logs(), []);
  assert.equal(fs.existsSync(worktree()), false);
};

test("a task's close stops its running tests with no result, and then removes the worktree", async (t) => {
  await building(t);
  mergeable();
  quietlyStopped(await testing(async () => { await running(); await merged(); }));
});

test("a task's close takes its tests out of the host's line, and then removes the worktree", async (t) => {
  await building(t);
  mergeable();
  const over = gate();
  const began = gate();
  const ahead = holdingTurn('T-9', () => { began.resolve(); return over.promise; }, { kind: 'benchmark', check: true });
  await began.promise;
  const out = await testing(async (first) => {
    assert.equal(await first, "waiting: until T-9's benchmark ends");
    await merged();
  });
  quietlyStopped(out);
  assert.equal(fs.existsSync(said('began')), false, 'its tests never began');
  over.resolve();
  await ahead;
});

test('a run on a task that was closed already goes on', async (t) => {
  await building(t, 'echo fine');
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  Object.assign(wave.items.find((i) => i.id === 'A1'), { lane: 'done', closed_at: new Date(Date.now() - 1000).toISOString() });
  write(file, wave);
  assert.match(await testing(), /^tests passed: 1$/m);
});

test('a run with no new words is untouched, words read before it included', async (t) => {
  await building(t, 'echo fine');
  await say('Make it a button');
  await takeNews(site('orch'), KEY);
  const out = await testing();
  assert.match(out, /^tests passed: 1$/m);
  assert.equal(lastEnd().failed, 0);
});

test("a helper's own worktree keeps its tests when words reach the task's builder", async (t) => {
  await building(t);
  const helper = path.join(home, 'helper-tree');
  fs.cpSync(worktree(), helper, { recursive: true });
  write(at('waves', 'w', 'agents', 'A1@help.json'), { kind: 'helper', writes: true, started: new Date().toISOString(), worktree: { path: helper, branch: 'A1-help', repo: helper } });
  await say('Make it a button');
  const out = await testing(async () => { await running(); go('helped\n'); }, helper);
  assert.match(out, /^tests passed: 1$/m);
});
