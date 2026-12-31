import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { markDelivered, readDelivered } from './marks.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

// docs/adr/2026-12-09-1600-working-and-delivered-marks-write-under-the-store-lock.md
const siteOf = (name) => {
  const site = path.join(home, '.claude', 'kickflip', 'sites', name);
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  return site;
};
const ids = (n) => Array.from({ length: n }, (_, i) => `e${i}`);

test('many concurrent markDelivered calls all land', async () => {
  const site = siteOf('mark-delivered');
  await Promise.all(ids(30).map((id) => markDelivered(site, [id])));
  assert.deepEqual(Object.keys((await readDelivered(site)).events).sort(), ids(30).sort());
});
