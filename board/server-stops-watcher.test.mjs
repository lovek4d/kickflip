import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { startBoard } from '../shared/start-board.mjs';
import { untilTestEnds } from '../shared/test-helpers.mjs';

// docs/adr/2026-12-09-1500-a-board-server-that-starts-stops-its-boards-watcher.md
// The stub's command line ends as a watcher's does (wait-events.mjs <route> <session>), so ps names it as one.
function makeSite(name, record) {
  const site = path.join(home, name);
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: name, items: 'data/items.json', slug: name }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  if (record) fs.writeFileSync(path.join(site, 'data', 'watcher.json'), JSON.stringify(record));
  return site;
}
function stub(t, ...args) {
  const child = spawn(process.execPath, ['-e', untilTestEnds(), ...args], { stdio: 'ignore' });
  t.after(() => child.kill());
  return child;
}
const stopped = (child) => (child.exitCode !== null || child.signalCode !== null ? undefined : once(child, 'exit'));

test('a starting board server stops the watcher its data/watcher.json records', async (t) => {
  const watcher = stub(t, 'wait-events.mjs', 'a', 's1');
  const site = makeSite('a', { pid: watcher.pid, since: new Date().toISOString() });
  await startBoard(t, { site });
  await stopped(watcher);
  assert.equal(watcher.signalCode, 'SIGTERM');
});

test('a starting board server leaves a pid running another command, and one that exited on an event', async (t) => {
  const other = stub(t, 'something-else.mjs', 'b', 's1');
  const exited = stub(t, 'wait-events.mjs', 'c', 's1');
  await startBoard(t, { site: makeSite('b', { pid: other.pid, since: new Date().toISOString() }) });
  await startBoard(t, { site: makeSite('c', { pid: exited.pid, since: new Date().toISOString(), exited_at: new Date().toISOString() }) });
  // A board that stops its watcher, started after those two, has sent its kill once that watcher is gone.
  const control = stub(t, 'wait-events.mjs', 'f', 's1');
  await startBoard(t, { site: makeSite('f', { pid: control.pid, since: new Date().toISOString() }) });
  await stopped(control);
  assert.equal(other.exitCode, null);
  assert.equal(other.signalCode, null);
  assert.equal(exited.signalCode, null);
});

test('a starting board server with no watcher record, or a dead pid, starts as before', async (t) => {
  const dead = spawn(process.execPath, ['-e', '']);
  await once(dead, 'exit');
  await startBoard(t, { site: makeSite('d') });
  await startBoard(t, { site: makeSite('e', { pid: dead.pid, since: new Date().toISOString() }) });
});
