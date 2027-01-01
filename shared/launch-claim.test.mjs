import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-dir.mjs';
import { claimLaunch, claimOf, release, releaseLaunched } from './launch-claim.mjs';

// docs/adr/2026-11-18-2030-a-launch-is-one-exclusive-claim.md
const dir = () => path.join(tempDir('claim-'), 'launches');

// processStarts over a table of the processes that run, pid → when each started; this test's own from long ago.
const table = (...running) => {
  const procs = new Map([[process.pid, 0], ...running]);
  return { procs, starts: async (pids) => new Map(pids.filter((pid) => procs.has(pid)).map((pid) => [pid, procs.get(pid)])) };
};

test('two claims on one name in a row give one winner, and a release lets the next win', async () => {
  const d = dir();
  const first = await claimLaunch(d, 'w/A1~main');
  assert.ok(first);
  assert.equal(await claimLaunch(d, 'w/A1~main'), null, 'the second finds it held by its live claimer');
  assert.ok(await claimLaunch(d, 'w/A2~main'), 'another name is its own claim');
  first.release();
  assert.ok(await claimLaunch(d, 'w/A1~main'), 'released, it is claimed again');
});

test('a claim holds while the process it launched lives, and a dead one is taken over once', async (t) => {
  // The clock is held still, so the dead claim and the one that replaces it have the same claimer and time.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const d = dir();
  const { procs, starts } = table([111, 0]);
  (await claimLaunch(d, 'w/A1~main', { starts })).settle(111);
  assert.equal(await claimLaunch(d, 'w/A1~main', { starts }), null, 'its launched pid lives');
  procs.delete(111);
  const racers = await Promise.all([claimLaunch(d, 'w/A1~main', { starts }), claimLaunch(d, 'w/A1~main', { starts })]);
  assert.equal(racers.filter(Boolean).length, 1, 'its pid is gone, so one pass re-claims it and the other finds it held');
});

test("a claim whose pid a later program has is taken over, and one ps can't answer for holds", async () => {
  const d = dir();
  const { procs, starts } = table([111, 0]);
  (await claimLaunch(d, 'k', { starts })).settle(111);
  procs.set(111, Date.parse('2999-01-01'));
  assert.equal(await claimLaunch(d, 'k', { starts: async () => null }), null);
  assert.ok(await claimLaunch(d, 'k', { starts }), 'the launch goes ahead');
});

test('a claim from before this boot holds nothing, whoever has its pid now', async () => {
  const d = dir();
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'k'), JSON.stringify({ owner: process.pid, pid: process.pid, agent: true, at: '2000-01-01T00:00:00.000Z' }));
  assert.equal(claimOf(d, 'k'), null);
  assert.ok(await claimLaunch(d, 'k'));
});

test('a claim whose pid is not yet known holds while its claimer lives and falls when the claimer is gone', async () => {
  const d = dir();
  const { procs, starts } = table();
  await claimLaunch(d, 'k', { starts });
  assert.equal(await claimLaunch(d, 'k', { starts }), null);
  procs.clear();
  assert.ok(await claimLaunch(d, 'k', { starts }), 'its claimer died before it spawned or named its pid');
});

test("a stopped run's claim is freed, but one whose launch is under way stays its launcher's", async () => {
  const d = dir();
  const claim = await claimLaunch(d, 'k');
  assert.equal(claimOf(d, 'k').pid, null);
  releaseLaunched(d, 'k');
  assert.equal(await claimLaunch(d, 'k'), null);
  claim.settle(process.pid, true);
  assert.deepEqual([claimOf(d, 'k').pid, claimOf(d, 'k').agent], [process.pid, true]);
  releaseLaunched(d, 'k');
  assert.equal(claimOf(d, 'k'), null);
});

test('releasing a name nothing claimed does nothing, and a name with a slash is one file in the folder', async () => {
  const d = dir();
  release(d, 'never');
  await claimLaunch(d, 'w/A1~main');
  assert.equal(fs.readdirSync(d).length, 1);
});
