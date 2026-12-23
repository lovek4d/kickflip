// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md):
// a new task's number is worked out from what the board holds, so a file of those that can't be read files no task.
import '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addItem } from './cards.mjs';
import { nextTaskId } from './next-task-id.mjs';
import { wavesDir } from './files.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
// A board whose item file holds T-2, and, with archived, a Done archive holding T-7.
function siteOf({ archived = true } = {}) {
  const site = tempDir('next-task-id-');
  const data = (f) => path.join(site, 'data', f);
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items: [{ id: 'T-2', title: 'feat: two', lane: 'todo' }] });
  if (archived) write(data('done-archive.json'), { cards: [{ key: 't/T-7', file: 't', item: { id: 'T-7', title: 'feat: seven', lane: 'done' } }] });
  return { site, data };
}
async function unreadable(file, fn) {
  const { mode } = fs.statSync(file);
  fs.chmodSync(file, 0o000);
  try { await fn(); } finally { fs.chmodSync(file, mode); }
}
const add = (site) => addItem(site, 't', { title: 'feat: new', phase: 'discussing', notes: 'Words.' });
const refused = (name) => new RegExp(`${name.replace('.', '\\.')} can't be read, so the next task number isn't known and nothing was changed: EACCES`);

test("adding a task with the Done archive unreadable is refused and changes nothing", async () => {
  const { site, data } = siteOf();
  const before = fs.readFileSync(data('items.json'), 'utf8');
  const files = fs.readdirSync(data('')).sort();
  await unreadable(data('done-archive.json'), () => assert.rejects(add(site), refused('done-archive.json')));
  assert.equal(fs.readFileSync(data('items.json'), 'utf8'), before);
  assert.deepEqual(fs.readdirSync(data('')).sort(), files, 'no notes file is left');
  assert.equal((await add(site)).key, 't/T-8');
});

test('with no Done archive a task is added as ever', async () => {
  const { site } = siteOf({ archived: false });
  assert.equal((await add(site)).key, 't/T-3');
});

test("an item file or the board's settings that can't be read give no number", async () => {
  const { site, data } = siteOf();
  for (const file of [data('items.json'), path.join(site, 'board.json')]) {
    await unreadable(file, () => assert.rejects(nextTaskId(site), refused(path.basename(file))));
  }
  assert.equal(await nextTaskId(site), 'T-8');
});

test("over the waves folder, a folder that can't be listed gives no number, and none at all holds no task", async () => {
  const site = tempDir('next-task-id-waves-');
  assert.equal(await nextTaskId(site), 'T-1');
  write(path.join(wavesDir(), 'w', 'wave.json'), { items: [{ id: 'T-4' }] });
  await unreadable(wavesDir(), () => assert.rejects(nextTaskId(site), refused('waves')));
  assert.equal(await nextTaskId(site), 'T-5');
});
