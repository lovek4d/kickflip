// [Builders commit first, and new words stop their tests](../docs/adr/2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md)
// A builder's `test` run while words reach its task. The scratch repo's test script says it began in one file and waits
// for a go in another, so a run with no go ends only by being stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { shAwaits, shWrites, writeWhole, written } from '../shared/test-helpers.mjs';
import { at, boardWorktree as worktree, commit, home, launched, newsOf, onHome, onOrch, read, record, scratchRepo, site, stubTests, threadOf, write } from './board-fixture.mjs';
import { testBuild } from './test-command.mjs';
import { passNews, takeNews } from './builder-news.mjs';
import { holdingTurn } from './turn-line.mjs';

const KEY = 'w/A1';
const STOPPED = 'stopped: new words arrived, no result';
const stopped = new RegExp(`^${STOPPED}\\.`, 'm');
const said = (name) => path.join(home, name);
const held = () => `${shWrites(said('began'), 'began')}\n${shAwaits(said('go'))}\ncat '${said('go')}'`;
const running = () => written(said('began'));
const go = (words) => writeWhole(said('go'), words);
const logs = () => { const dir = at('kickflip', 'logs'); return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('land-')) : []; };
const say = async (text) => assert.ok(await passNews(site('orch'), KEY, { from: 'orchestrator', text }), 'the build takes the words');
const lastEnd = () => threadOf().findLast((m) => m.test === 'end');

async function building(t, script = held()) {
  onHome(t);
  const repo = scratchRepo();
  launched('orch', KEY);
  const r = await onOrch('builder', 'start', KEY, '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  const wave = at('waves', 'w', 'wave.json');
  const stored = read(wave);
  stored.items.find((i) => i.id === 'A1').lane = 'progress';
  write(wave, stored);
  stubTests(worktree(), script);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
}
// The printed lines of a run in dir that ends without a failure; one that fails throws. during goes on beside it, given
// a promise of the run's first line.
async function testing(during, dir = worktree()) {
  const { log } = console;
  const out = [];
  const first = Promise.withResolvers();
  console.log = (line) => { out.push(line); first.resolve(line); };
  try {
    await Promise.all([testBuild(site('orch'), { dir, base: 'main' }), during?.(first.promise)]);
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

test("a bumped task's run waits for a busy host, and words stop it there", async (t) => {
  await building(t);
  assert.equal((await onOrch('item', 'bump', KEY)).code, 0);
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const out = await testing(async (first) => {
    assert.equal(await first, 'waiting: the host is busy');
    await say('Make it a button');
  });
  assert.match(out, stopped);
  assert.doesNotMatch(out, /^testing with/m, 'its tests never began');
});

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
test("a repo's test script takes the host's turn, and words end its wait there", async (t) => {
  await building(t);
  const over = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const began = Promise.withResolvers();
  const ahead = holdingTurn('T-9', () => { began.resolve(null); return over.promise; });
  await began.promise;
  const out = await testing(async (first) => {
    assert.equal(await first, "waiting: next, after T-9's tests");
    await say('Make it a button');
  });
  assert.match(out, stopped);
  assert.doesNotMatch(out, /^testing with/m, 'its tests never began');
  over.resolve();
  await ahead;
});

test('a run with no new words is untouched, words read before it included', async (t) => {
  await building(t, 'echo fine');
  await say('Make it a button');
  await takeNews(site('orch'), KEY);
  const out = await testing();
  assert.match(out, /^\.kickflip\/test passed: fine$/m);
  assert.equal(lastEnd().failed, 0);
});

test("a helper's own worktree keeps its tests when words reach the task's builder", async (t) => {
  await building(t);
  const helper = path.join(home, 'helper-tree');
  fs.cpSync(worktree(), helper, { recursive: true });
  write(at('waves', 'w', 'agents', 'A1@help.json'), { kind: 'helper', writes: true, started: new Date().toISOString(), worktree: { path: helper, branch: 'A1-help', repo: helper } });
  await say('Make it a button');
  const out = await testing(async () => { await running(); go('helped\n'); }, helper);
  assert.match(out, /^\.kickflip\/test passed: helped$/m);
});
