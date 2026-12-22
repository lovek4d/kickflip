import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { merge3 } from './merge3.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

test('merge3 keeps both sides changes to different cards, fields and additions', () => {
  const base = { title: 'W', items: [{ id: 'A', next: 'x' }, { id: 'B' }, { id: 'C' }] };
  const mine = { title: 'W', items: [{ id: 'A', next: 'x', lane: 'done' }, { id: 'B' }, { id: 'C' }, { id: 'M' }] };
  const theirs = { title: 'W', items: [{ id: 'A', next: 'x' }, { id: 'B', size: 's' }, { id: 'T' }] };
  assert.deepEqual(merge3(base, mine, theirs), { title: 'W', items: [{ id: 'A', next: 'x', lane: 'done' }, { id: 'B', size: 's' }, { id: 'T' }, { id: 'M' }] });
});

test('merge3 lets mine win a field both changed, and drops a card mine removed', () => {
  const base = { items: [{ id: 'A', n: 1 }, { id: 'B' }] };
  assert.deepEqual(merge3(base, { items: [{ id: 'A', n: 2 }] }, { items: [{ id: 'A', n: 3 }, { id: 'B' }] }), { items: [{ id: 'A', n: 2 }] });
});

test('merge3 matches records with no id by key: waits, done archive cards', () => {
  const base = { waits: [{ key: 'a', next: 1 }, { key: 'b' }] };
  const mine = { waits: [{ key: 'a', next: 2 }, { key: 'b' }, { key: 'm' }] };
  const theirs = { waits: [{ key: 'a', next: 1 }, { key: 'b', bumped: true }, { key: 't' }] };
  assert.deepEqual(merge3(base, mine, theirs), { waits: [{ key: 'a', next: 2 }, { key: 'b', bumped: true }, { key: 't' }, { key: 'm' }] });
  const archive = { cards: [{ key: 'x', closed_at: 1 }] };
  assert.deepEqual(merge3(archive, { cards: [{ key: 'y' }, { key: 'x', closed_at: 1 }] }, { cards: [{ key: 'x', closed_at: 1 }, { key: 'z' }] }), { cards: [{ key: 'x', closed_at: 1 }, { key: 'z' }, { key: 'y' }] });
});

test('merge3 keeps last writer for a list whose keys repeat, as try groups of one card may', () => {
  const g = (pgid) => ({ pgid, key: 'main' });
  assert.deepEqual(merge3({ groups: [g(1)] }, { groups: [g(1), g(2)] }, { groups: [g(3)] }), { groups: [g(1), g(2)] });
});

// docs/adr/2026-12-22-1102-lists-of-words-merge-by-their-entries.md
const merged = (base, mine, theirs) => merge3({ deps: base }, { deps: mine }, { deps: theirs }).deps;
test('merge3 merges a list of words by its entries', () => {
  assert.deepEqual(merged(['a'], ['a', 'b'], ['a', 'c']), ['a', 'c', 'b'], 'both add');
  assert.deepEqual(merged(['a'], ['b'], ['a', 'c']), ['c', 'b'], 'mine swaps one, theirs adds');
  assert.deepEqual(merged(['a', 'b'], ['b'], ['a', 'b', 'c']), ['b', 'c'], 'mine removes, theirs adds');
  assert.deepEqual(merged(['a', 'b'], ['a', 'b', 'c'], ['b']), ['b', 'c'], 'mine adds, theirs removes');
  assert.deepEqual(merged(['a', 'b', 'c'], ['b', 'c'], ['a', 'c']), ['c'], 'both remove');
  assert.deepEqual(merged(['a'], ['a', 'b'], ['a', 'b', 'c']), ['a', 'b', 'c'], 'both add the same word');
});

test('merge3 keeps the order mine gave a list of words, with what theirs added last', () => {
  assert.deepEqual(merged(['a', 'b', 'c'], ['c', 'a', 'b'], ['a', 'b', 'c', 'd']), ['c', 'a', 'b', 'd']);
  assert.deepEqual(merged(['a', 'b', 'c'], ['c', 'a', 'b'], ['a', 'c', 'd']), ['c', 'a', 'd'], 'less what theirs removed');
  assert.deepEqual(merged(['a', 'b', 'c'], ['a', 'b', 'c', 'd'], ['c', 'a', 'b']), ['c', 'a', 'b', 'd'], 'theirs reorders, mine adds');
  assert.deepEqual(merged(['a', 'b'], ['b', 'a'], ['a', 'b']), ['b', 'a'], 'only mine changed it');
});

test('merge3 reads a list one side lacks as empty', () => {
  assert.deepEqual(merge3({}, { deps: ['b'] }, { deps: ['c'] }), { deps: ['c', 'b'] }, 'both add the first entry');
  assert.deepEqual(merge3({ deps: ['a'] }, {}, { deps: ['a', 'b'] }), { deps: ['b'] }, 'mine removes the last entry, theirs adds');
  assert.deepEqual(merge3({ deps: ['a'] }, { deps: ['a', 'b'] }, {}), { deps: ['b'] }, 'theirs removes the last entry, mine adds');
  assert.deepEqual(merge3({ deps: ['a', 'b'] }, {}, { deps: ['a'] }), {}, 'nothing left, so no list');
  assert.deepEqual(merge3({}, { items: [{ id: 'M' }] }, { items: [{ id: 'T' }] }), { items: [{ id: 'T' }, { id: 'M' }] }, 'a list of records too');
  assert.deepEqual(merge3({ waits: [] }, { waits: [{ key: 'm' }] }, { waits: [{ key: 't' }] }), { waits: [{ key: 't' }, { key: 'm' }] }, 'and an empty one');
});

test('merge3 keeps last writer for a list of words that repeat', () => {
  assert.deepEqual(merged(['a', 'a'], ['a', 'a', 'b'], ['a', 'a', 'c']), ['a', 'a', 'b']);
});

test("merge3 matches a card's PRs by number, and PR comments by an id that is a number", () => {
  const prs = merge3({ prs: [{ number: 7 }] }, { prs: [{ number: 7 }, { number: 8 }] }, { prs: [{ number: 7, merged_at: 't' }, { number: 9 }] });
  assert.deepEqual(prs, { prs: [{ number: 7, merged_at: 't' }, { number: 9 }, { number: 8 }] });
  assert.deepEqual(merge3({}, { prs: [{ number: 7 }] }, { prs: [{ number: 7, repo: 'o/r' }] }), { prs: [{ number: 7 }] }, 'one PR both add is one PR');
  assert.deepEqual(merge3({ pr_comments: [{ id: 1 }] }, {}, { pr_comments: [{ id: 1 }, { id: 2 }] }), { pr_comments: [{ id: 2 }] });
});

// The processes contend for the item file's lock with no deadline: load decides how long each waits, not whether it
// fails. A waiter tries again at once rather than every 100 ms.
test('many processes running item set on different cards lose none', async () => {
  const home = tempDir('board-');
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
  const file = path.join(home, '.claude', 'waves', 'w', 'wave.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ids = Array.from({ length: 12 }, (_, n) => `C${n}`);
  fs.writeFileSync(file, JSON.stringify({ title: 'W', items: ids.map((id) => ({ id, title: id })) }));
  try {
    const codes = await Promise.all(ids.map((id) => new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, 'item', 'set', `w/${id}`, '--next', `next ${id}`], { env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1', KICKFLIP_LOCK_TIMEOUT_MS: 'Infinity', KICKFLIP_LOCK_RETRY_MS: '0' } });
      child.on('close', resolve);
    })));
    assert.deepEqual(codes, ids.map(() => 0));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).items.map((i) => i.next), ids.map((id) => `next ${id}`));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
