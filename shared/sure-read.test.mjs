// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
import { home } from './scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { failedRead, notingReads, plainRead, sureRead } from './sure-read.mjs';
import { eventLog, unreadable } from './test-helpers.mjs';
import { withFileLock, withFileLockSync } from '../hub/locks.mjs';
import { eachBoard, readState } from '../hub/boards.mjs';
import { appendEvents, editJSON, itemSources, readEvents, readJSON, wavesDir } from '../board/files.mjs';
import { boardPass } from '../board/board-pass.mjs';

const file = path.join(home, 'kept.json');
const stored = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const set = (value) => fs.writeFileSync(file, JSON.stringify(value));
const denied = (so) => new RegExp(`^Error: kept\\.json can't be read, so ${so}: EACCES`);

test('a reader gives its fallback for a file that failed to read, and inside sureRead it throws, naming the file and what waits', async () => {
  set({ n: 1 });
  await unreadable(file, async () => {
    assert.deepEqual(await readJSON(file, {}), {});
    await assert.rejects(sureRead('nothing was filed', () => readJSON(file, {})), denied('nothing was filed'));
    await assert.rejects(sureRead('nothing was filed', () => readJSON(file, {})), { code: 'EACCES' });
    assert.throws(() => readState(file, {}), denied('this check waits for its next try'));
  });
  assert.deepEqual(await sureRead('nothing was filed', () => readJSON(file, {})), { n: 1 });
});

test('no such file is an answer, so sureRead gives its fallback', async () => {
  assert.deepEqual(await sureRead('nothing was filed', () => readJSON(path.join(home, 'none.json'), { empty: true })), { empty: true });
  assert.doesNotThrow(() => sureRead('nothing was filed', () => failedRead(file, new SyntaxError('Unexpected end of JSON input'))), 'a file that was read and doesn\'t parse is no failed read');
});

test('the nearest sureRead gives the words, and plainRead is outside them all', async () => {
  set({});
  await unreadable(file, async () => {
    await assert.rejects(sureRead('the outer', () => sureRead('the inner', () => readJSON(file, {}))), denied('the inner'));
    assert.deepEqual(await sureRead('the outer', () => plainRead(() => readJSON(file, {}))), {});
  });
});

test('notingReads lets each fallback stand and names what failed', async () => {
  set({});
  const unread = [];
  await unreadable(file, () => notingReads(unread, () => readJSON(file, {})));
  assert.deepEqual(unread.map((u) => u.file), [file]);
});

test("a lock's work stops at a read that fails in it and writes nothing, and the lock is let go", async () => {
  set({ n: 1 });
  const out = path.join(home, 'out.json');
  const copy = async () => fs.writeFileSync(out, JSON.stringify(await readJSON(file, { n: 0 })));
  await unreadable(file, async () => {
    await assert.rejects(withFileLock(out, copy), denied('this change stopped there'));
    assert.throws(() => withFileLockSync(out, () => readStateless(file)), denied('this change stopped there'));
  });
  assert.equal(fs.existsSync(out), false);
  await withFileLock(out, copy);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { n: 1 });
});
const readStateless = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { failedRead(f, e); return ''; } };

test('an edit of a file made from another that failed to read leaves it as it was', async () => {
  const other = path.join(home, 'other.json');
  set({ links: ['a'] });
  fs.writeFileSync(other, '{"add":"b"}');
  const edit = () => editJSON(file, async (all) => { all.links.push((await readJSON(other, {})).add ?? 'none'); });
  await unreadable(other, () => assert.rejects(edit(), /^Error: other\.json can't be read/));
  assert.deepEqual(stored(), { links: ['a'] });
  await edit();
  assert.deepEqual(stored(), { links: ['a', 'b'] });
});

test('an event log and the waves folder that fail to read throw in sureRead too', async () => {
  const site = path.join(home, 'log-site');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  await appendEvents(site, [['ask', { text: 'one' }]]);
  const [day] = fs.readdirSync(path.join(site, 'data')).filter((f) => f.startsWith('events'));
  await unreadable(path.join(site, 'data', day), async () => {
    assert.deepEqual(await readEvents(site), []);
    await assert.rejects(sureRead('nothing was sent', () => readEvents(site)), /events.* can't be read, so nothing was sent: EACCES/);
  });
  assert.equal((await sureRead('nothing was sent', () => readEvents(site))).length, eventLog(site).length);
  fs.mkdirSync(path.join(wavesDir(), 'w'), { recursive: true });
  fs.writeFileSync(path.join(wavesDir(), 'w', 'wave.json'), '{"items":[]}');
  await unreadable(wavesDir(), () => assert.rejects(sureRead('nothing was filed', () => itemSources(null)), /waves can't be read/));
});

test("eachBoard names a board whose files fail to read and goes on to the rest", async () => {
  set({ n: 1 });
  const seen = [], failed = [];
  await unreadable(file, () => eachBoard([{ route: 'one' }, { route: 'two' }], failed, async (board) => {
    if (board.route === 'one') await readJSON(file, {});
    seen.push(board.route);
  }));
  assert.deepEqual(seen, ['two']);
  assert.equal(failed.length, 1);
  assert.match(failed[0], /^one: kept\.json can't be read, so its part of this check waits for the next: EACCES/);
});

test('a board check stops at a failed read, logs why, runs one at a time and again when asked meanwhile', async (t) => {
  set({ n: 1 });
  const said = t.mock.method(console, 'error', () => {});
  const got = [];
  const check = boardPass('Test check', async () => { got.push((await readJSON(file, { n: 0 })).n); });
  await unreadable(file, () => check());
  assert.deepEqual(got, []);
  assert.match(said.mock.calls[0].arguments.join(' '), /^Test check failed: kept\.json can't be read, so this check waits for its next try: EACCES/);
  await Promise.all([check(), check(), check()]);
  assert.deepEqual(got, [1, 1], 'those asked for during the first share one more run');
});

test('a board check says a failed read stopped it until a run gets through, and no other failure does', async (t) => {
  set({ n: 1 });
  t.mock.method(console, 'error', () => {});
  let fault = null;
  const check = boardPass('Test check', async () => { if (fault) throw fault; await readJSON(file, {}); });
  await unreadable(file, () => check());
  assert.equal(check.stopped(), true);
  await check();
  assert.equal(check.stopped(), false);
  fault = new Error('a bug');
  await check();
  assert.equal(check.stopped(), false);
});
