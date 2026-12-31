// Moving existing boards onto a base worktree of their own (move-boards.mjs), and landing, renaming and reopening there.
import { baseBoardOn, boardOn, branches, buildTask, commit, copyOfOrigin, finishTask, git, makeBase, newBase, originRepo, read, readManifest, siteOf, web, write } from './base-boards-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { boardMover } = await import('./move-boards.mjs');
const { landingAlone } = await import('../board/land-marker.mjs');
const { cardName } = await import('../board/cards.mjs');
const { renameBoard } = await import('./rename-board.mjs');
const { closeBoard, reopenBoard } = await import('./close-board.mjs');

// One pass over the open boards. → {moved, lines: what it logged}
async function pass() {
  const lines = [];
  const moved = await boardMover({ log: (...parts) => lines.push(parts.join(' ')) })();
  return { moved, lines };
}
const baseOf = (route, copy) => ({ path: web('bases', route), branch: `kickflip/base/${route}`, copy });
const settings = (dir) => fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8');

test('a board with an open task worktree moves over, and that task still builds and lands', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  boardOn('opentree', origin, copy);
  const tree = await buildTask('opentree', { done: true });
  const at = git(copy, 'rev-parse', 'main');
  // What origin gained before the move is still news to the board: its worktree starts at what it had heard of.
  const later = origin.push('later');
  git(copy, 'fetch', '--quiet', 'origin');
  assert.deepEqual(await pass(), { moved: ['opentree'], lines: ['/opentree works in its own worktree now'] });
  const { base, owner } = siteOf('opentree');
  assert.deepEqual([base, owner], [baseOf('opentree', copy), { repo: copy }]);
  assert.deepEqual([git(base.path, 'rev-parse', 'HEAD'), git(base.path, 'symbolic-ref', '--short', 'HEAD')], [at, base.branch]);
  assert.equal(settings(base.path), settings(copy), 'its session keeps its permissions');
  assert.deepEqual([git(tree.path, 'symbolic-ref', '--short', 'HEAD'), branches(copy).includes(tree.branch)], [tree.branch, true]);

  commit(tree.path, 'more', 'feat: more of the task');
  const landed = await finishTask('opentree', tree);
  assert.equal(landed.code, 0, landed.out);
  assert.equal(git(origin.bare, 'show', 'main:more'), 'more');
  assert.equal(git(origin.bare, 'rev-parse', 'main~1'), later, 'on top of what origin gained meanwhile');
  assert.equal(git(base.path, 'rev-parse', 'HEAD'), git(origin.bare, 'rev-parse', 'main'));
  assert.equal(git(copy, 'rev-parse', 'main'), at, 'the copy’s own checkout stays where it was');

  assert.deepEqual(await pass(), { moved: [], lines: [] }, 'a moved board is left alone');
});

test('a board waits while a task builds, lands or is on Try, and moves once none does', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  boardOn('waits', origin, copy);
  const still = async (why) => { assert.deepEqual(await pass(), { moved: [], lines: [] }, why); assert.equal(siteOf('waits').base, undefined, why); };
  const { dir } = siteOf('waits');
  await buildTask('waits');
  await still('its task is building');
  fs.rmSync(path.join(dir, 'data', 'agents', 'T1.json'));
  await landingAlone(await cardName(dir, 'waits/T1'), () => still('its task is landing'));
  const tries = path.join(dir, 'data', 'try.json');
  for (const [why, saved] of [['Main builds', { main: { state: 'running' } }], ['its task builds for Try', { cards: { 'waits/T1': { state: 'running' } } }], ['its task is served', { kind: 'web', cards: { 'waits/T1': { state: 'ready' } } }]]) {
    write(tries, saved);
    await still(why);
  }
  write(tries, { kind: 'web', main: { state: 'ready' }, cards: { 'waits/T1': { state: 'failed' } } });
  assert.deepEqual((await pass()).moved, ['waits']);
});

test('a move stopped halfway finishes on the next pass', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  boardOn('halfway', origin, copy);
  // Stopped after the worktree was made and before the manifest recorded it, with a file half written there.
  const left = await makeBase(newBase('halfway', copy), { ref: 'refs/heads/main' });
  write(path.join(left.path, 'half'), 'written');
  assert.deepEqual((await pass()).moved, ['halfway']);
  assert.deepEqual(siteOf('halfway').base, baseOf('halfway', copy));
  assert.equal(git(left.path, 'status', '--porcelain'), '');
});

test('a move that fails leaves the board as it was and logs why once', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  boardOn('fails', origin, copy, { branch: 'gone' });
  const before = readManifest();
  const lines = [];
  const move = boardMover({ log: (...parts) => lines.push(parts.join(' ')) });
  assert.deepEqual([await move(), await move()], [[], []]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\/fails couldn't move to its own worktree and works as before: git rev-parse failed/);
  assert.deepEqual(readManifest(), before);
  assert.deepEqual(branches(copy), ['main']);
});

test('two boards on one copy each land to one branch, the second on top of the first, and each lands in its own worktree', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  await baseBoardOn('pair-a', origin, copy);
  await baseBoardOn('pair-b', origin, copy);
  const a = await buildTask('pair-a');
  const b = await buildTask('pair-b');
  for (const [route, tree] of [['pair-a', a], ['pair-b', b]]) {
    const landed = await finishTask(route, tree);
    assert.equal(landed.code, 0, landed.out);
    assert.equal(git(siteOf(route).base.path, 'rev-parse', 'HEAD'), git(origin.bare, 'rev-parse', 'main'));
  }
  assert.equal(git(origin.bare, 'rev-list', '--count', 'main'), '3');
  assert.equal(git(siteOf('pair-a').base.path, 'rev-parse', 'HEAD'), git(origin.bare, 'rev-parse', 'main~1'), 'the second’s land is news to the first');
});

test('a renamed board keeps its base worktree: its task lands there, and a close and reopen make it again at its recorded folder and branch', async () => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  await baseBoardOn('before', origin, copy);
  const { base } = siteOf('before');
  await buildTask('before', { done: true });
  const live = () => new Map();
  const { left } = await renameBoard('before', 'after', { live, whileTriesStopped: async (dir, fn) => fn(), whileStopped: async (route, fn) => fn(), serverUp: async () => true });
  assert.deepEqual([left, siteOf('before'), siteOf('after').base], [[], undefined, base]);

  const { worktree } = read(path.join(siteOf('after').dir, 'data', 'agents', 'T1.json'));
  const landed = await finishTask('after', worktree);
  assert.equal(landed.code, 0, landed.out);
  const at = git(origin.bare, 'rev-parse', 'main');
  assert.equal(git(origin.bare, 'show', 'main:before.txt'), 'before.txt');
  assert.equal(git(base.path, 'rev-parse', 'HEAD'), at);

  const site = siteOf('after');
  assert.deepEqual((await closeBoard('after', 'before', { live })).kept, []);
  assert.deepEqual([fs.existsSync(base.path), branches(copy)], [false, ['main']]);
  await reopenBoard('after');
  assert.deepEqual(siteOf('after'), site);
  assert.deepEqual([git(base.path, 'rev-parse', 'HEAD'), git(base.path, 'symbolic-ref', '--short', 'HEAD')], [at, base.branch]);
  assert.deepEqual([branches(copy), fs.existsSync(web('bases', 'after'))], [[base.branch, 'main'], false]);
});
