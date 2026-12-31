// [A build whose state can't be saved fails alone](../docs/adr/2026-12-31-1550-a-build-whose-state-cant-be-saved-fails-alone.md)
// A save that threw in the port line's handler would reach this process uncaught, as it did the hub, and fail the test.
import { home } from './hub-fixture.mjs';
import { clock, commit, git, manager, manifest, repo, setManager, setScript, site, start, state, thread, tick, tryManager, write } from './try-fixture.mjs';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ended, nodeReads, nodeWrites, untilTestEnds, written } from '../shared/test-helpers.mjs';

const data = () => path.join(site, 'data');
// The board's data folder refuses new files, so try.json can't be replaced, while the logs and threads folders under it
// take writes still.
function unsavable() {
  fs.mkdirSync(path.join(data(), 'threads'), { recursive: true });
  fs.mkdirSync(path.join(data(), 'try'), { recursive: true });
  fs.chmodSync(data(), 0o500);
}
const savable = () => fs.chmodSync(data(), 0o700);
afterEach(savable);
const unsaved = (lines) => lines.filter((line) => line.includes('builds’ state can’t be saved'));
const failures = () => thread().filter((line) => line.line === 'run-failed');
function logged(options = {}) {
  const lines = [];
  setManager(tryManager({ now: () => clock, answers: async () => true, log: (line) => lines.push(line), ...options }));
  return lines;
}
// A serve that says its pid, waits for go, prints port and stays up.
const serve = (pidFile, go, port) => `${nodeWrites(pidFile, 'process.pid')};
${nodeReads(go)};
console.log('port ${port}');
setInterval(() => {}, 1000);
${untilTestEnds()};`;

// → another board in the manifest, shop, with a card w/A1 and its worktree, whose script is body.
function otherBoard(body) {
  const dir = fs.mkdtempSync(path.join(home, 'other-'));
  const tree = path.join(home, '.claude', 'kickflip', 'worktrees', path.basename(dir));
  git(repo, 'worktree', 'add', '--quiet', '-b', path.basename(dir), tree);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'w' });
  write(path.join(dir, 'data', 'items.json'), { items: [{ id: 'A1' }] });
  write(path.join(dir, 'data', 'agents', 'A1.json'), { worktree: { path: tree, repo } });
  manifest.sites.shop = { ...manifest.sites.orch, dir, port: 2 };
  setScript(body, tree);
  return { dir, state: () => JSON.parse(fs.readFileSync(path.join(dir, 'data', 'try.json'), 'utf8')) };
}

test('a build whose state can’t be saved as it prints its port fails with why on its line, and another board’s build still runs', async () => {
  const [pidFile, go, otherPid, otherGo] = ['pid', 'go', 'other-pid', 'other-go'].map((name) => path.join(site, name));
  const lines = logged();
  setScript(serve(pidFile, go, 4101));
  const other = otherBoard(serve(otherPid, otherGo, 4102));
  await start();
  await manager.start({ route: 'shop', key: 'w/A1' }, { manifest });
  const pid = Number(await written(pidFile));
  unsavable();
  write(go, '');
  await ended([pid]);
  write(otherGo, '');
  await manager.settled();
  assert.equal(other.state().cards['w/A1'].state, 'ready');
  assert.equal(failures().length, 1);
  assert.match(failures()[0].text, /^Build failed \(exit 1\): The build’s state can’t be saved: EACCES/);
  await tick();
  assert.equal(unsaved(lines).length, 1);
  assert.match(unsaved(lines)[0], /^try \/orch: /);
  savable();
  await tick();
  assert.equal(state().cards['w/A1'].state, 'failed');
  assert.match(state().cards['w/A1'].error, /^The build’s state can’t be saved: EACCES/);
});

test('a serve whose ready state can’t be saved fails and is not built again', async () => {
  const [pidFile, go] = ['pid', 'go'].map((name) => path.join(site, name));
  const asked = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const answer = Promise.withResolvers();
  const lines = logged({ answers: () => { asked.resolve(); return answer.promise; } });
  setScript(serve(pidFile, go, 4101));
  await start();
  const pid = Number(await written(pidFile));
  write(go, '');
  await asked.promise;
  unsavable();
  answer.resolve(true);
  await ended([pid]);
  await manager.settled();
  assert.equal(failures().length, 1);
  assert.match(failures()[0].text, /state can’t be saved/);
  assert.equal(lines.filter((line) => line.includes('building again')).length, 0);
});

test('a build that can’t be saved as it starts never runs its script, and fails with why on its line', async () => {
  const built = path.join(site, 'built');
  logged();
  setScript(nodeWrites(built, 'process.pid'));
  // The hub reads the board first, so the save that fails is the build's.
  await tick();
  unsavable();
  await start();
  await manager.settled();
  assert.equal(fs.existsSync(built), false);
  assert.equal(failures().length, 1);
  assert.match(failures()[0].text, /state can’t be saved/);
});

test('an app build that ends while its state can’t be saved fails with why on its line', async () => {
  const [pidFile, go] = ['pid', 'go'].map((name) => path.join(site, name));
  logged();
  setScript(`${nodeWrites(pidFile, 'process.pid')};\n${nodeReads(go)};`);
  await start();
  await written(pidFile);
  unsavable();
  write(go, '');
  await manager.settled();
  assert.equal(failures().length, 1);
  assert.match(failures()[0].text, /state can’t be saved/);
});

test('when the failure can’t be written on the line either, hub.log says so and the hub goes on', async () => {
  const [pidFile, go] = ['pid', 'go'].map((name) => path.join(site, name));
  const lines = logged();
  setScript(serve(pidFile, go, 4101));
  await start();
  const pid = Number(await written(pidFile));
  unsavable();
  // A folder where the thread's file goes takes no line.
  fs.mkdirSync(path.join(data(), 'threads', 'w__A1.jsonl'));
  write(go, '');
  await ended([pid]);
  await manager.settled();
  assert.equal(unsaved(lines).length, 1);
  assert.equal(lines.filter((line) => line.includes('EISDIR')).length, 1, lines.join('\n'));
});

// Main's old server up, and its successor's script running, which prints its port once newGo is there.
// → {old, fresh: their pids, newGo}
async function successor() {
  const [oldPid, newPid, go, newGo] = ['old-pid', 'new-pid', 'go', 'new-go'].map((name) => path.join(site, name));
  const push = (body) => { setScript(body, repo); git(repo, 'update-ref', 'refs/remotes/origin/main', commit(repo)); };
  write(go, '');
  push(serve(oldPid, go, 4101));
  await tick();
  await manager.settled();
  push(serve(newPid, newGo, 4102));
  await tick();
  return { old: Number(await written(oldPid)), fresh: Number(await written(newPid)), newGo };
}

test('a new Main whose state can’t be saved as it prints its port fails, and the old server stays up', async () => {
  logged();
  const { old, fresh, newGo } = await successor();
  unsavable();
  write(newGo, '');
  await ended([fresh]);
  await manager.settled();
  process.kill(old, 0);
  savable();
  await tick();
  assert.equal(state().main.state, 'failed');
  assert.match(state().main.error, /state can’t be saved/);
});

test('a new Main whose state can’t be saved as it takes over still stops the old server', async () => {
  const asked = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const answer = Promise.withResolvers();
  logged({ answers: async (port) => { if (port !== 4102) return true; asked.resolve(); return answer.promise; } });
  const { old, fresh, newGo } = await successor();
  write(newGo, '');
  await asked.promise;
  unsavable();
  answer.resolve(true);
  await ended([old, fresh]);
  await manager.settled();
});
