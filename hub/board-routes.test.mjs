// [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
// A board's close, reopen, delete and rename while git is slow: the hub answers everyone else meanwhile, and the same
// tap sent again gets the first one's answer.
import { baseBoardOn, boardOn, buildTask, copyOfOrigin, git, originRepo, readManifest, siteOf, web, write } from './base-boards-fixture.mjs';
import { bin, home, inProcessHub } from './hub-fixture.mjs';
import { nodeWrites, shAwaits, shWrites, written } from '../shared/test-helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// git first on PATH: a call whose arguments hold words waits for release(). A hub that waited on it would answer
// nobody, release() included. → {reached(): a promise that such a call runs, calls(): how many ran, release()}
let gates = 0;
function slowGit(t, words) {
  const gate = path.join(home, `git-gate-${++gates}`);
  const calls = `${gate}.calls`;
  const reached = `${gate}.reached`;
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *'${words}'*) echo call >> '${calls}'; ${shWrites(reached, 'yes')}; ${shAwaits(gate)};; esac\nexec /usr/bin/git "$@"\n`, { mode: 0o755 });
  const release = () => fs.writeFileSync(gate, '');
  t.after(() => { release(); fs.rmSync(path.join(bin, 'git'), { force: true }); });
  return { reached: () => written(reached), calls: () => fs.readFileSync(calls, 'utf8').split('\n').length - 1, release };
}

const poster = (hub) => async (p, body) => {
  const r = await fetch(`${hub.base}/_hub/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return [r.status, await r.json()];
};

async function hubWith(t, route) {
  const origin = originRepo();
  await baseBoardOn(route, origin, copyOfOrigin(origin));
  const hub = await inProcessHub(t);
  const post = poster(hub);
  const answers = async () => assert.equal((await fetch(`${hub.base}/_hub/devices`)).status, 200);
  return { hub, post, answers };
}

test('a close whose git is slow holds no other request, and the same close sent again gets its answer', async (t) => {
  const { hub, post, answers } = await hubWith(t, 'closes');
  const slow = slowGit(t, 'rev-parse HEAD');
  const body = { route: 'closes', name: 'closes' };
  const first = post('close-board', body);
  await slow.reached();
  const again = post('close-board', body);
  await answers();
  assert.deepEqual(await post('close-board', { ...body, name: 'Closes' }), [409, { error: 'That board is already closing.' }]);
  slow.release();
  const [status, closed] = await first;
  assert.deepEqual([status, closed.route, closed.kept], [200, 'closes', []]);
  assert.deepEqual(await again, [200, closed]);
  assert.equal(slow.calls(), 1);
  assert.ok(readManifest().closed.closes);

  // A reopen makes the base worktree again.
  const making = slowGit(t, 'worktree add');
  const opened = post('reopen-board', { route: 'closes' });
  await making.reached();
  const openedAgain = post('reopen-board', { route: 'closes' });
  await answers();
  making.release();
  assert.deepEqual([(await opened)[0], (await openedAgain)[0], making.calls()], [200, 200, 1]);
  assert.ok(siteOf('closes'));
  await hub.reconcile();
});

test("a delete whose git is slow holds no other request nor the manifest, and the same delete sent again runs nothing twice", async (t) => {
  const { post, answers } = await hubWith(t, 'goes');
  // A branch with no commit of its own is safe to go.
  const tree = await buildTask('goes', { done: true });
  git(tree.path, 'reset', '--quiet', '--hard', 'HEAD~1');
  const { closeBoard } = await import('./close-board.mjs');
  const { withManifestLock } = await import('./boards.mjs');
  const { dir } = siteOf('goes');
  // Changed files keep the worktree through the close, and are gone by the delete.
  fs.writeFileSync(path.join(tree.path, 'unsaved.txt'), 'x');
  assert.equal((await closeBoard('goes', 'goes', { live: () => new Map() })).kept.length, 1);
  fs.rmSync(path.join(tree.path, 'unsaved.txt'));

  const slow = slowGit(t, 'worktree remove --force');
  const first = post('delete-board', { route: 'goes' });
  await slow.reached();
  const again = post('delete-board', { route: 'goes' });
  await answers();
  assert.equal(await withManifestLock(() => 'free'), 'free');
  slow.release();
  const done = await first;
  assert.deepEqual([done[0], done[1].error, done[1].worktreesRemoved], [200, undefined, 1]);
  assert.deepEqual(await again, done);
  assert.deepEqual([slow.calls(), fs.existsSync(dir), readManifest().closed?.goes], [1, false, undefined]);
});

// A board's server that writes its folder without a pause, making it again when it is gone, and for a while after it is
// told to stop, as a real one may still be saving. → {cmd: for its site, writing(): a promise that it runs}
function writingServer(route) {
  const script = path.join(home, `${route}-code`, 'board', 'server.mjs');
  const began = path.join(home, `${route}-writes`);
  write(script, `import fs from 'node:fs';
const data = process.argv[2] + '/data';
let n = 0, left = Infinity;
process.on('SIGTERM', () => { left = 2000; });
(function save() {
  process.kill(${process.pid}, 0);
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(data + '/late-' + n++ % 50 + '.json', '');
  if (n === 1) ${nodeWrites(began, "'yes'")}
  if (left-- > 0) setImmediate(save);
})();
`);
  return { cmd: [process.execPath, script, web('sites', route)], writing: () => written(began) };
}

test("a delete right after the close stops the board's server first, so nothing writes into the folder it removes", async (t) => {
  const origin = originRepo();
  const copy = copyOfOrigin(origin);
  // told: the hub's own check has told the closed board's server to stop, and it hasn't ended yet.
  for (const [route, told] of /** @type {[string, boolean][]} */ ([['just-closed', false], ['still-ending', true]])) {
    const server = writingServer(route);
    const { dir } = boardOn(route, origin, copy, { cmd: server.cmd });
    const hub = await inProcessHub(t);
    const post = poster(hub);
    await server.writing();
    assert.equal((await post('close-board', { route, name: route }))[0], 200);
    if (told) await hub.reconcile();
    const [status, deleted] = await post('delete-board', { route });
    assert.deepEqual([status, deleted.error], [200, undefined], route);
    await hub.logged(new RegExp(`^${route} exited`));
    assert.equal(fs.existsSync(dir), false, route);
    await hub.close();
  }
});

test('a rename whose git is slow holds no other request, and the same rename sent again gets its answer', async (t) => {
  const { post, answers } = await hubWith(t, 'old-name');
  await buildTask('old-name', { done: true });
  const slow = slowGit(t, 'worktree repair');
  const body = { route: 'old-name', to: 'new-name', title: 'New name' };
  const first = post('rename-board', body);
  await slow.reached();
  const again = post('rename-board', body);
  await answers();
  assert.equal((await post('rename-board', { ...body, to: 'third-name' }))[0], 409);
  slow.release();
  const done = await first;
  assert.deepEqual(done, [200, { route: 'new-name', title: 'New name', left: [] }]);
  assert.deepEqual(await again, done);
  assert.deepEqual([slow.calls(), fs.existsSync(web('sites', 'new-name', 'board.json'))], [1, true]);
});
