// [Boards on one repo share the scripts kickflip holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md)
import { home } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git, manager, manifest, read, repo, site, tick, write } from './try-fixture.mjs';
import { writeScript } from '../board/build-script.mjs';

test('a save of the shared build script from one board rebuilds main on every board on the repo', async (t) => {
  const other = path.join(home, 'other-site');
  write(path.join(other, 'board.json'), { items: 'data/items.json', slug: 'o' });
  write(path.join(other, 'data', 'items.json'), { items: [] });
  manifest.sites.other = { ...manifest.sites.orch, dir: other, cmd: [...manifest.sites.orch.cmd.slice(0, 2), other], port: 2 };
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), manifest);
  t.after(() => {
    for (const side of ['a', 'b']) {
      const dir = path.join(home, '.claude/kickflip/try', `other-main-${side}`);
      if (fs.existsSync(dir)) git(repo, 'worktree', 'remove', '--force', dir);
    }
    fs.rmSync(path.join(home, '.claude', 'kickflip', 'manifest.json'));
  });
  const mains = () => [site, other].map((dir) => { const { main } = read(path.join(dir, 'data', 'try.json')); return [main?.state, main?.saved]; });
  const pass = async () => { await tick(); await manager.settled(); };

  const file = await writeScript(site, 'build', '#!/bin/sh\necho one\n');
  await pass();
  const first = fs.statSync(file).mtimeMs;
  assert.deepEqual(mains(), [['ready', first], ['ready', first]]);
  assert.equal(await writeScript(other, 'build', '#!/bin/sh\necho two\n'), file);
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const second = fs.statSync(file).mtimeMs;
  await pass();
  assert.deepEqual(mains(), [['ready', second], ['ready', second]]);
});
