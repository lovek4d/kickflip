// [A failed write of a build's output is logged, and the build goes on](../docs/adr/2026-12-31-1024-a-failed-write-of-a-builds-output-is-logged-and-the-build-goes-on.md)
// A write that threw in a pipe's handler would reach this process uncaught, as it did the hub, and fail the test.
import { clock, manager, setManager, setScript, site, start, state, tryManager, write } from './try-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nodeReads } from '../shared/test-helpers.mjs';

const logFile = () => path.join(site, 'data', 'try', 'w__A1.log');
const unsaved = (lines) => lines.filter((line) => line.includes('output can’t be saved'));
function logged() {
  const lines = [];
  setManager(tryManager({ now: () => clock, log: (line) => lines.push(line) }));
  return lines;
}

test('a build whose log’s folder goes while it prints goes on to its own end, and hub.log says once that its output can’t be saved', async () => {
  const go = path.join(site, 'go');
  // It prints only once go is there, so after the folder has gone.
  setScript(`${nodeReads(go)};
console.log('after');
console.error('and more');
process.exitCode = 1;`);
  const lines = logged();
  await start();
  fs.rmSync(path.dirname(logFile()), { recursive: true });
  write(go, '');
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'failed');
  assert.equal(unsaved(lines).length, 1);
  assert.match(unsaved(lines)[0], /^build \/orch w\/A1: /);
});

test('a build whose log can’t be started runs all the same', async () => {
  write(path.join(site, 'data', 'try'), 'a file where the logs’ folder goes');
  setScript("console.log('built');");
  const lines = logged();
  await start();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
  assert.equal(unsaved(lines).length, 1);
});
