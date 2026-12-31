import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../shared/temp-dir.mjs';

// The module as a hub that just started loads it.
const started = (name) => import(new URL(`./stamp.mjs?${name}`, import.meta.url).href);
const saved = () => JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.claude', 'kickflip', 'stamp.json'), 'utf8')).stamp;

test("each stamp is above the last, and after a restart with the clock set back above every one given before", async () => {
  const first = await started('first');
  const given = [await first.nextStamp(5_000_000), await first.nextStamp(5_000_000), await first.nextStamp(4_000_000), await first.nextStamp(9_000_000)];
  assert.deepEqual(given, [5_000_000, 5_000_001, 5_000_002, 9_000_000]);
  const restarted = await started('restarted');
  assert.ok(await restarted.nextStamp(1_000) > 9_000_000);
});

test('a stamp is saved before it is given, and saved again only once the clock passes what was saved', async () => {
  const hub = await started('saves');
  const first = await hub.nextStamp(20_000_000);
  const ceiling = saved();
  assert.ok(ceiling >= first);
  assert.ok(await hub.nextStamp(20_000_100) <= ceiling);
  assert.equal(saved(), ceiling);
  assert.ok(await hub.nextStamp(ceiling + 1) <= saved());
});

test('the first stamps after a start, asked at once, all differ and are all saved', async () => {
  const hub = await started('at-once');
  const given = await Promise.all([1, 2, 3].map(() => hub.nextStamp(1_000)));
  assert.equal(new Set(given).size, 3);
  assert.ok(saved() >= Math.max(...given));
});
