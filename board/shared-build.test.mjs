import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { createSharedBuild, notedBuild, watcherStamp, wholeBuild } from './shared-build.mjs';
import { failedRead, isFailedRead } from '../shared/sure-read.mjs';

const gated = () => {
  const builds = [];
  const get = createSharedBuild({ build: (parts) => new Promise((resolve) => builds.push({ parts, resolve })) });
  return { builds, get };
};
const tick = () => new Promise((r) => setImmediate(r));

test('a stamp moves with the turn marks and not with the heartbeat', async () => {
  const file = path.join(tempDir('stamp-'), 'watcher.json');
  fs.writeFileSync(file, JSON.stringify({ pid: 1, since: 'a', checks: 1 }));
  const first = await watcherStamp(file);
  fs.writeFileSync(file, JSON.stringify({ pid: 1, since: 'a', checks: 2 }));
  assert.equal(await watcherStamp(file), first, 'a heartbeat');
  fs.writeFileSync(file, JSON.stringify({ pid: 1, since: 'a', exited_at: 'b' }));
  assert.notEqual(await watcherStamp(file), first, 'an exit');
  assert.equal(await watcherStamp(path.join(path.dirname(file), 'none.json')), '');
});

test('the same key serves the build it has', async () => {
  const { builds, get } = gated();
  const a = get('k', ['k']);
  assert.equal(get('k', ['k']), a);
  builds[0].resolve(1);
  assert.equal(await a, 1);
  assert.equal(get('k', ['k']), a);
  assert.equal(builds.length, 1);
});

test('changes while a build runs rebuild once, after it', async () => {
  const { builds, get } = gated();
  const first = get('1', ['1']);
  const b = get('2', ['2']);
  const c = get('3', ['3']);
  assert.equal(builds.length, 1, 'no second build runs beside the first');
  builds[0].resolve('one');
  await tick(); await tick();
  assert.equal(builds.length, 2, 'one build for both changes');
  assert.deepEqual(builds[1].parts, ['3'], 'it builds the latest key');
  builds[1].resolve('three');
  assert.equal(await first, 'one');
  assert.equal(await b, 'three');
  assert.equal(await c, 'three');
  assert.equal(await get('3', ['3']), 'three');
  assert.equal(builds.length, 2);
});

test('a build made without a file it could not read is refused as a failed read, so its check runs again', async () => {
  const built = await notedBuild(async () => {
    failedRead('/board/data/items.json', Object.assign(new Error('permission denied'), { code: 'EACCES' }));
    return {};
  });
  assert.throws(() => wholeBuild(built), (e) => isFailedRead(e) && /items\.json can't be read/.test(String(e)));
});

test('a failed build is forgotten', async () => {
  let n = 0;
  const get = createSharedBuild({ build: () => (++n === 1 ? Promise.reject(new Error('x')) : Promise.resolve('ok')) });
  await assert.rejects(get('k', ['k']));
  assert.equal(await get('k', ['k']), 'ok');
});
