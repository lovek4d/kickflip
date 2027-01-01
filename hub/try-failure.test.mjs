import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clock, commit, git, manager, repo, setManager, setScript, site, start, state, tick, tryManager, write } from './try-fixture.mjs';
import { readOutput } from '../board/build-output.mjs';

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

// docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md
test("a run's output is kept with each line's time, its failure's reason on a line of its own at the end, and a rebuild starts both afresh", async () => {
  const before = Date.now();
  // One line in two parts, the second from the other pipe once the first is in the log, then a line the script never ends.
  const log = path.join(site, 'data/try/w__A1.log');
  setScript(`process.stdout.write('one ');
const waiting = setInterval(() => {
  if (require('node:fs').readFileSync(${JSON.stringify(log)}, 'utf8') !== 'one ') return;
  clearInterval(waiting);
  process.stderr.write('line\\n\\ncut', () => process.exit(2));
}, 20);`);
  await start();
  await manager.settled();
  const failed = await readOutput(site, 'w/A1');
  assert.equal(failed.text, 'one line\n\ncut\nThe build script exited with code 2.\n');
  assert.equal(failed.times.length, 4);
  assert.deepEqual(failed.times, failed.times.toSorted((a, b) => a - b));
  assert.ok(failed.started >= before && failed.last >= failed.started);
  setScript("console.log('again');");
  await start();
  await manager.settled();
  const again = await readOutput(site, 'w/A1');
  assert.deepEqual([again.text, again.times.length], ['again\n', 1]);
  assert.ok(again.started >= failed.last - 1, 'its times count from its own start');
});

test('an app build that prints no port runs past the hour a serve gets for its port line', async (t) => {
  write(path.join(site, 'data/try.json'), { kind: 'app', cards: {}, main: null });
  // The script builds until the test removes hold, then exits 0 with no port: an app build that succeeded, unless a
  // deadline failed it first.
  const hold = path.join(site, 'hold');
  write(hold, '');
  setScript(`setInterval(() => { if (!require('node:fs').existsSync(${JSON.stringify(hold)})) process.exit(0); }, 20);`);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await start();
  t.mock.timers.tick(2 * 60 * 60_000);
  t.mock.timers.reset();
  assert.equal(state().cards['w/A1'].state, 'running');
  fs.unlinkSync(hold);
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
});
