// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
// builder verified against a running board server (served-build.mjs): the land it starts is the real `land run`, onto a
// scratch repo's main.
import { CLI, command, passes, servedBuild } from './served-build.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pgidOf = (pid) => Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }));
const verify = () => command('builder', 'verified', 's/L1');

test('one builder verified ends at once, and gives one land process and no model session', async (t) => {
  const { board, repo, lands, launches, testing, tests, release, item } = await servedBuild(t, { hold: true });
  const verified = await verify();
  assert.equal(verified.code, 0, verified.err);
  assert.match(verified.out, /ready to land; the board lands it next, and its outcome comes as its thread line: item thread s\/L1/);
  await testing;
  assert.equal(fs.existsSync(path.join(repo, 'built.txt')), false, 'the command ended before the land did');
  await passes(board);
  release();
  await lands[0].ended;
  await passes(board);
  assert.deepEqual([item().lane, fs.existsSync(path.join(repo, 'built.txt'))], ['done', true], 'its commit is on main');
  assert.deepEqual([lands.length, tests.length, launches], [1, 1, []]);
});

test('a builder verified while a pass is under way still gives one land', async (t) => {
  const { board, lands, launches, testing, tests, release, item } = await servedBuild(t, { hold: true });
  // Passes run one after another before, beside and after the command's write.
  let verified;
  const verifying = verify().then((r) => { verified = r; });
  while (!verified) await passes(board);
  await verifying;
  assert.equal(verified.code, 0, verified.err);
  await testing;
  await passes(board);
  assert.equal((await verify()).code, 1, 'a second verify has nothing to verify');
  await passes(board);
  release();
  await lands[0].ended;
  assert.equal(item().lane, 'done');
  assert.deepEqual([lands.length, tests.length, launches], [1, 1, []]);
});

test('killing the command that verified, with every process under it, leaves the land running to its end', async (t) => {
  const { lands, testing, tests, release, item } = await servedBuild(t, { hold: true });
  // The caller stays on after the command, as an agent's shell does, in a process group of its own.
  const caller = spawn('/bin/sh', ['-c', `"${process.execPath}" "${CLI}" --site shop builder verified s/L1; sleep 60`], { detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-caller.pid, 'SIGKILL'); } catch {} });
  await testing;
  const [land] = lands;
  const under = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const tree = [caller.pid];
  for (const pid of tree) tree.push(...under.filter(([, ppid]) => ppid === pid).map(([child]) => child));
  assert.ok(!tree.includes(land.pid), 'the land is no process of the command');
  assert.notEqual(pgidOf(land.pid), caller.pid);
  const gone = once(caller, 'exit');
  for (const pid of tree) try { process.kill(pid, 'SIGKILL'); } catch {}
  await gone;
  assert.ok(alive(land.pid), 'the land runs on');
  release();
  assert.deepEqual(await land.ended, { code: 0, signal: null });
  assert.deepEqual([item().lane, tests.length], ['done', 1]);
});

test('a failed test resumes the builder once, and nothing lands', async (t) => {
  const { board, repo, lands, launches, launched, item, record, thread } = await servedBuild(t, { broken: true });
  assert.equal((await verify()).code, 0, 'the verification stands whatever its land comes to');
  await launched;
  await lands[0].ended;
  await passes(board);
  assert.deepEqual([launches.map((l) => l.resume), lands.length], [['sess-b'], 1]);
  assert.match(launches[0].prompt, /failed/);
  assert.deepEqual([item().lane, item().land.state, record().done], ['progress', 'fixing', undefined]);
  assert.deepEqual(thread().filter((m) => m.line === 'builder-rerun').map((m) => /^Its merge failed: tests failed in /.test(m.detail)), [true], 'the thread says what the land hit');
  assert.equal(fs.existsSync(path.join(repo, 'broken.txt')), false);
});
