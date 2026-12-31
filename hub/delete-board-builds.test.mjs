// [A delete stops the board's builds before its folder goes](../docs/adr/2026-12-30-2258-a-delete-stops-the-boards-builds-before-its-folder-goes.md)
// In a file of its own: a closed hub stops the process's one try manager for good.
import { baseBoardOn, copyOfOrigin, originRepo, siteOf, write } from './base-boards-fixture.mjs';
import { home, inProcessHub } from './hub-fixture.mjs';
import { nodeWrites, untilTestEnds, written } from '../shared/test-helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { scriptsDirOf } = await import('../board/build-script.mjs');

test('a board whose Main build is running and printing is closed and deleted: the build has ended, and the hub stays up', async (t) => {
  const origin = originRepo();
  await baseBoardOn('goes', origin, copyOfOrigin(origin));
  const { dir } = siteOf('goes');
  const started = path.join(home, 'build-pid');
  const script = path.join(scriptsDirOf(dir), 'build');
  // The pid file says the build runs and has printed; it prints on from there, so it has output for a folder that goes.
  write(script, `#!${process.execPath}\nprocess.stdout.write('building\\n', () => ${nodeWrites(started, 'process.pid')});\nsetInterval(() => console.log('building'), 5);\n${untilTestEnds()};\n`);
  fs.chmodSync(script, 0o700);
  const hub = await inProcessHub(t);
  const post = async (tap, body) => {
    const r = await fetch(`${hub.base}/_hub/${tap}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return [r.status, await r.json()];
  };
  await hub.tick();
  const pid = Number(await written(started));
  const mainTree = path.join(home, '.claude', 'kickflip', 'try', 'goes-main-a');
  assert.equal(fs.existsSync(mainTree), true);

  assert.equal((await post('close-board', { route: 'goes', name: 'goes' }))[0], 200);
  const [status, deleted] = await post('delete-board', { route: 'goes' });
  assert.deepEqual([status, deleted.error], [200, undefined]);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'the build still runs');
  assert.equal(fs.existsSync(dir), false);
  assert.equal(fs.existsSync(mainTree), false, 'Main’s build worktree stays on disk');
});
