import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startBoard } from '../shared/start-board.mjs';
import { untilTestEnds } from '../shared/test-helpers.mjs';

// docs/adr/2026-12-09-1230-a-watcher-exits-by-itself-when-its-own-code-changes.md
test('a starting board server leaves its board\'s running watcher alone', async (t) => {
  const site = path.join(home, 'a');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'a', items: 'data/items.json', slug: 'a' }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  // The stub's command line ends as a watcher's does (wait-events.mjs <route> <session>), so ps names it as one.
  const watcher = spawn(process.execPath, ['-e', untilTestEnds(), 'wait-events.mjs', 'a', 's1'], { stdio: 'ignore' });
  t.after(() => watcher.kill());
  fs.writeFileSync(path.join(site, 'data', 'watcher.json'), JSON.stringify({ pid: watcher.pid, since: new Date().toISOString() }));
  await startBoard(t, { site });
  assert.equal(watcher.exitCode, null);
  assert.equal(watcher.signalCode, null);
});
