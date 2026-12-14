// docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md: allowed(site, action) answers each
// Autonomous switch as the board's override, else Hub settings' default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { allowed } from './autonomous.mjs';
import { AUTONOMOUS } from '../shared/hub-settings.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

/** @param {any} t @param {{board?: object, hub?: object}} [setup] */
function world(t, { board = {}, hub } = {}) {
  const home = tempDir('autonomous-home-');
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome; });
  if (hub) {
    fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ boardDefaults: hub }));
  }
  const site = tempDir('autonomous-');
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't', ...board }));
  return site;
}
const answers = async (site) => Object.fromEntries(await Promise.all(Object.keys(AUTONOMOUS).map(async (a) => [a, await allowed(site, a)])));

test('each Autonomous action takes its built-in until the hub sets a default, and a board override beats the default', async (t) => {
  assert.deepEqual(await answers(world(t)), { serve: false, review: false, merge: false, 'stage-splits': true, close: false, implement: false });
  assert.deepEqual(await answers(world(t, { hub: { auto_merge: true, stage_splits: false } })), { serve: false, review: false, merge: true, 'stage-splits': false, close: false, implement: false });
  assert.deepEqual(await answers(world(t, { hub: { auto_merge: true, auto_build: true, auto_close: true }, board: { auto_merge: false, auto_review: true, auto_implement: true } })),
    { serve: true, review: true, merge: false, 'stage-splits': true, close: true, implement: true });
});

test('an action that is no Autonomous switch is a hard error, not a quiet no', async (t) => {
  await assert.rejects(allowed(world(t), 'land'), /no Autonomous action "land"/);
});
