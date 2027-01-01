// [A task's build runs in a clean copy of its commit](../docs/adr/2027-01-01-1433-a-tasks-build-runs-in-a-clean-copy-of-its-commit.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildNow, clock, commit, copy, fakeRelays, git, kill, manager, manifest, repo, setManager, setScript, site, start, state, tick, tryManager, worktree, write } from './try-fixture.mjs';
import { holdingTurn } from '../board/turn-line.mjs';
import { checkoutAt, taskCopies } from './try-copies.mjs';

const card = () => state().cards['w/A1'];
const SERVER = "console.log('port 32123'); setInterval(() => {}, 1000);";
const hub = (options = {}) => setManager(tryManager({ now: () => clock, answers: async () => true, log() {}, ...options }));
const built = async () => { await start(); await manager.settled(); };
const textIn = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
// A commit of page as text in the task's worktree. → its sha
const page = (text) => { write(path.join(worktree, 'page'), text); return commit(worktree, text); };
const runGit = async (dir, ...args) => git(dir, ...args);

test('an app build holds only what is committed, leaves the builder’s folder as it was, and a later one moves the same copy, its ignored cache kept and its leftovers gone', async () => {
  write(path.join(worktree, '.gitignore'), 'cache\n');
  setScript(`const fs = require('node:fs');
fs.appendFileSync('cache', 'built ' + fs.readFileSync('page', 'utf8') + '\\n');
if (fs.existsSync('leftover')) process.exit(4);
fs.writeFileSync('leftover', '');
fs.writeFileSync('file', 'rewritten by the build');`);
  const first = page('one');
  write(path.join(worktree, 'page'), 'unfinished');
  write(path.join(worktree, 'new'), 'unfinished');
  await built();
  assert.deepEqual([card().state, card().sha, textIn(copy(), 'cache')], ['ready', first, 'built one\n']);
  assert.equal(fs.existsSync(path.join(copy(), 'new')), false);
  assert.equal(git(worktree, 'status', '--porcelain'), 'M page\n?? new', 'the builder’s edits are all it holds');
  const { ino } = fs.statSync(copy());
  const second = page('two');
  await built();
  assert.deepEqual([card().state, card().sha, textIn(copy(), 'cache')], ['ready', second, 'built one\nbuilt two\n']);
  assert.equal(fs.statSync(copy()).ino, ino);
});

test('an edit or a commit under an open web build changes nothing it serves, through an exit and a hub restart, and the next Build takes the newest', async (t) => {
  fakeRelays(t);
  hub();
  const pid = path.join(site, 'pid');
  setScript(`require('node:fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); ${SERVER}`);
  const first = page('one');
  await built();
  write(path.join(worktree, 'page'), 'unfinished');
  assert.equal(textIn(copy(), 'page'), 'one');
  const second = page('two');
  const serves = (sha, text) => assert.deepEqual([card().state, card().sha, card().head, textIn(copy(), 'page')], ['ready', sha, second, text]);
  const again = manager.next('w/A1', 'ready');
  process.kill(Number(fs.readFileSync(pid, 'utf8')), 'SIGTERM');
  await again;
  await manager.settled();
  serves(first, 'one');
  const build = buildNow();
  await manager.stop();
  hub();
  await tick();
  await manager.settled();
  serves(first, 'one');
  assert.equal(buildNow(), build);
  await built();
  serves(second, 'two');
});

test('a Build still waiting when the hub restarts takes the newest commit as its turn comes', async () => {
  setScript('process.exit(0);');
  page('one');
  const { promise, resolve } = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const held = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const line = holdingTurn('T-9', async () => { held.resolve(); await promise; });
  await held.promise;
  await start();
  await manager.stop();
  hub();
  await tick();
  const newest = page('two');
  resolve();
  await line;
  await manager.settled();
  assert.deepEqual([card().state, card().sha, textIn(copy(), 'page')], ['ready', newest, 'two']);
});

test('a copy stays through a Kill and goes once its task’s worktree does, as does one a dead hub left', async () => {
  hub();
  setScript(SERVER);
  await built();
  await kill();
  const left = copy('w/A2');
  write(path.join(left, 'page'), 'half made');
  await tick();
  assert.deepEqual([copy(), left].map((dir) => fs.existsSync(dir)), [true, false]);
  git(repo, 'worktree', 'remove', '--force', worktree);
  await tick();
  assert.equal(fs.existsSync(copy()), false);
  assert.equal(git(repo, 'worktree', 'list').includes('orch-tasks'), false);
});

test('a checkout cut off as git made it, or whose folder is gone, is made anew', async () => {
  const sha = git(repo, 'rev-parse', 'HEAD');
  const dir = copy();
  await checkoutAt(runGit, repo, dir, sha);
  // As git leaves one it was stopped while making: its entry locked, and here its index too.
  const entry = git(dir, 'rev-parse', '--absolute-git-dir');
  write(path.join(entry, 'locked'), 'initializing');
  write(path.join(entry, 'index.lock'), '');
  fs.rmSync(path.join(dir, 'file'));
  await checkoutAt(runGit, repo, dir, sha);
  assert.equal(textIn(dir, 'file'), 'main');
  write(path.join(git(dir, 'rev-parse', '--absolute-git-dir'), 'locked'), 'initializing');
  fs.rmSync(dir, { recursive: true });
  await checkoutAt(runGit, repo, dir, sha);
  assert.equal(textIn(dir, 'file'), 'main');
});

test('a copy has its worktree’s packages, taken again only once a lock file changed', async () => {
  const packages = (name) => path.join(name, 'node_modules', 'dep');
  const prepare = (sha) => taskCopies(runGit).prepare('orch', 'w/A1', worktree, sha);
  write(path.join(worktree, '.gitignore'), 'node_modules\n');
  write(packages(worktree), 'one');
  await prepare(page('one'));
  assert.equal(fs.readFileSync(packages(copy()), 'utf8'), 'one');
  write(packages(worktree), 'two');
  await prepare(page('two'));
  assert.equal(fs.readFileSync(packages(copy()), 'utf8'), 'one', 'the same lock file, the same packages');
  write(path.join(worktree, 'package-lock.json'), '{}');
  await prepare(page('three'));
  assert.equal(fs.readFileSync(packages(copy()), 'utf8'), 'two');
});
