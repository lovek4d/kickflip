import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { markDelivered, markWorking, readDelivered, readWorking, restampWorking } from './marks.mjs';

// docs/adr/2026-12-09-1600-working-and-delivered-marks-write-under-the-store-lock.md
const siteOf = (name) => {
  const site = path.join(home, '.claude', 'kickflip', 'sites', name);
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  return site;
};
const ids = (n) => Array.from({ length: n }, (_, i) => `e${i}`);

test('many concurrent markWorking calls all land', async () => {
  const site = siteOf('mark-working');
  await Promise.all(ids(30).map((id) => markWorking(site, [id])));
  assert.deepEqual(Object.keys(await readWorking(site)).sort(), ids(30).sort());
});

test('many concurrent markDelivered calls all land', async () => {
  const site = siteOf('mark-delivered');
  await Promise.all(ids(30).map((id) => markDelivered(site, [id])));
  assert.deepEqual(Object.keys((await readDelivered(site)).events).sort(), ids(30).sort());
});

test('markWorking and restampWorking at once lose neither', async () => {
  const site = siteOf('mark-restamp');
  await Promise.all(ids(20).flatMap((id) => [markWorking(site, [id]), restampWorking(site, [`r${id}`])]));
  assert.equal(Object.keys(await readWorking(site)).length, 40);
});
