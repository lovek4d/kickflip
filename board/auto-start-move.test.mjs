// [A split's tasks start on their own only with Auto start on](../docs/adr/2026-12-22-0617-a-splits-tasks-start-on-their-own-only-with-auto-start-on.md):
// one migration moves a saved auto_implement, the hub's default or a board's override, to auto_start and drops
// stage_splits from both files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATIONS } from './migrations.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const migration = (scope) => /** @type {{ run: (ctx: { site?: string }) => Promise<string[]> }} */ (MIGRATIONS.find((m) => m.id === `auto-start-${scope}`));

function hubWith(t, settings) {
  const home = tempDir('auto-start-home-');
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome; });
  const file = path.join(home, '.claude', 'kickflip', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (settings) fs.writeFileSync(file, JSON.stringify(settings));
  return () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);
}
function boardWith(config) {
  const site = tempDir('auto-start-board-');
  const file = path.join(site, 'board.json');
  fs.writeFileSync(file, JSON.stringify(config));
  return { site, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('the hub default moves to the new key and drops stage_splits, keeping the rest', async (t) => {
  for (const value of [true, false]) {
    const read = hubWith(t, { claudeModel: 'auto', boardDefaults: { auto_implement: value, stage_splits: false, auto_review: true } });
    assert.ok((await migration('hub').run({})).length);
    assert.deepEqual(read(), { claudeModel: 'auto', boardDefaults: { auto_review: true, auto_start: value } });
  }
});

test('a board override moves to the new key and drops stage_splits, keeping its other keys', async () => {
  for (const value of [true, false]) {
    const b = boardWith({ slug: 't', auto_implement: value, stage_splits: true, auto_merge: true });
    assert.ok((await migration('board').run({ site: b.site })).length);
    assert.deepEqual(b.read(), { slug: 't', auto_merge: true, auto_start: value });
  }
});

test('a hub and a board with neither key saved are left as they are', async (t) => {
  const read = hubWith(t, { boardDefaults: { auto_review: true } });
  assert.deepEqual(await migration('hub').run({}), []);
  assert.deepEqual(read(), { boardDefaults: { auto_review: true } });
  const none = hubWith(t, null);
  assert.deepEqual(await migration('hub').run({}), []);
  assert.equal(none(), null, 'no file is written');
  const b = boardWith({ slug: 't' });
  assert.deepEqual(await migration('board').run({ site: b.site }), []);
  assert.deepEqual(b.read(), { slug: 't' });
});

test('a value already under the new key stays over the old one', async (t) => {
  const read = hubWith(t, { boardDefaults: { auto_implement: true, auto_start: false } });
  await migration('hub').run({});
  assert.deepEqual(read(), { boardDefaults: { auto_start: false } });
});
