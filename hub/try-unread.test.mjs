import { home } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { clock, listing, manager, manifest, read, setManager, setScript, site, start, state, tick, tryManager, worktree, write } from './try-fixture.mjs';

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
const file = () => path.join(site, 'data', 'try.json');
const lock = (t) => { fs.chmodSync(file(), 0); t.after(() => fs.chmodSync(file(), 0o600)); };
const unlock = () => fs.chmodSync(file(), 0o600);
const skip = process.getuid?.() === 0 && 'root reads any file';

test('a try.json that can’t be read at the hub’s start is left alone, and its builds are taken up once it reads', { skip }, async (t) => {
  const lines = [];
  setManager(tryManager({ now: () => clock, log: (line) => lines.push(line) }));
  setScript('');
  const other = path.join(site, 'other');
  write(path.join(other, 'data', 'try.json'), { kind: 'app', cards: { 'w/B1': { state: 'failed' } }, main: null });
  write(path.join(other, 'data', 'items.json'), { items: [{ id: 'B1' }] });
  write(path.join(other, 'board.json'), { items: 'data/items.json', slug: 'w' });
  manifest.sites.other = { ...manifest.sites.orch, dir: other, port: 2 };
  const saved = JSON.stringify({ kind: 'app', cards: { 'w/A1': { state: 'running' } }, main: null });
  write(file(), saved);
  lock(t);

  await manager.initialize(manifest);
  await tick();
  await tick();
  await manager.settled();
  await assert.rejects(start(), (/** @type {any} */ e) =>e.status === 503 && /try\.json can't be read/.test(e.message));
  assert.equal(lines.filter((line) => line.startsWith('try /orch: try.json can\'t be read')).length, 1, lines.join('\n'));
  assert.equal(read(path.join(other, 'data', 'try.json')).cards['w/B1'].state, 'failed', 'the other board is kept up');
  unlock();
  assert.equal(fs.readFileSync(file(), 'utf8'), saved);

  await tick();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready', 'the interrupted build ran again');
});

test('a board first read after the hub’s start still has a dead hub’s leftover stopped', { skip }, async (t) => {
  const leftover = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: worktree, detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-leftover.pid, 'SIGKILL'); } catch {} });
  setManager(tryManager({ now: () => clock, log() {}, run: listing([
    { pid: leftover.pid, pgid: leftover.pid, command: `${process.execPath} -e setInterval(() => {}, 1000)`, cwd: worktree }]) }));
  write(file(), { kind: 'app', cards: {}, main: null, groups: [{ pgid: leftover.pid, key: 'w/A1', worktree }] });
  lock(t);
  await manager.initialize(manifest);
  assert.doesNotThrow(() => process.kill(-leftover.pid, 0));
  unlock();
  await tick();
  assert.throws(() => process.kill(-leftover.pid, 0));
  assert.equal(state().groups, undefined);
});

test('a failed website build stays failed through a hub restart, is not started again, and goes once its task is done', async () => {
  const built = path.join(home, `built-${path.basename(site)}`);
  setScript(`require('node:fs').appendFileSync(${JSON.stringify(built)}, 'built\\n');`);
  const failed = { state: 'failed', sha: 'abc', at: '2026-12-23T00:00:00.000Z', error: 'broke' };
  write(file(), { kind: 'web', cards: { 'w/A1': failed }, main: null });

  await manager.initialize(manifest);
  await tick();
  await manager.settled();
  const card = state().cards['w/A1'];
  assert.deepEqual([card.state, card.sha, card.at, card.error], ['failed', 'abc', failed.at, 'broke']);
  assert.equal(card.port, undefined);
  assert.equal(fs.existsSync(built), false);

  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'A1', lane: 'done' }, { id: 'A2' }] });
  await tick();
  assert.equal(state().cards['w/A1'], undefined);
});
