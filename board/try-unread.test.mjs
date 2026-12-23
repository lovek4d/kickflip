// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md):
// while a board's try.json can't be read, its tasks say their builds aren't known, rather than showing none.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtBoard } from './snapshot.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const skip = process.getuid?.() === 0 && 'root reads any file';

test('an unreadable try.json marks the tasks that could have a build, and a sure read still refuses it', { skip }, async () => {
  const site = path.join(home, 'unread-try');
  write(path.join(site, 'board.json'), { items: 'data/items.json', slug: 'w' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'A1', lane: 'progress', worktree: { path: home } }, { id: 'A2' }] });
  const file = path.join(site, 'data', 'try.json');
  write(file, { kind: 'web', cards: {} });
  await unreadable(file, async () => {
    const { items } = await builtBoard(site);
    assert.deepEqual(items.find((i) => i.key === 'w/A1').try, { unread: true });
    assert.equal(items.find((i) => i.key === 'w/A2').try, undefined);
    await assert.rejects(sureRead('nothing is done', () => builtBoard(site)), /try\.json can't be read/);
  });
});
