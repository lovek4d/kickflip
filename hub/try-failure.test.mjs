import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clock, commit, git, manager, repo, setManager, setScript, site, start, state, tick, tryManager, worktree, write } from './try-fixture.mjs';

test("a main build that exits 1 silently leaves its reason in its log, in hub.log and on main's try.json entry", async () => {
  const logs = [];
  setManager(tryManager({ now: () => clock, log: (line) => logs.push(line) }));
  setScript("console.log('archiving'); process.exit(1);", repo);
  const sha = commit(repo, 'failing script');
  git(repo, 'update-ref', 'refs/remotes/origin/main', sha);
  await tick();
  await manager.settled();
  const reason = 'The build script exited with code 1.';
  assert.equal(fs.readFileSync(path.join(site, 'data/try/main.log'), 'utf8'), `archiving\n${reason}\n`);
  assert.ok(logs.includes(`build /orch main: failed (code 1): ${reason}`), logs.join('\n'));
  assert.deepEqual([state().main.state, state().main.error], ['failed', reason]);
});

test('an app build that prints no port runs past the hour a serve gets for its port line', async (t) => {
  write(path.join(site, 'data/try.json'), { kind: 'app', cards: {}, main: null });
  // The script builds until the test removes hold, then exits 0 with no port: an app build that succeeded, unless a
  // deadline failed it first.
  write(path.join(worktree, 'hold'), '');
  setScript("setInterval(() => { if (!require('node:fs').existsSync('hold')) process.exit(0); }, 20);");
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await start();
  t.mock.timers.tick(2 * 60 * 60_000);
  t.mock.timers.reset();
  fs.unlinkSync(path.join(worktree, 'hold'));
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
});
