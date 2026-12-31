// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const home = tempDir('our-posts-');
process.env.HOME = home;
const { CLAUDE_MARK, KEEP_DAYS, isOurs, noteOurs } = await import('./our-posts.mjs');
const { signedOff } = await import('./slack.mjs');
const file = path.join(home, '.claude', 'kickflip', 'our-posts.json');

test('a noted Linear comment or Slack message is ours by its id, on its own place only', async () => {
  await noteOurs('linear', 'c-1');
  await noteOurs('slack', '1765000000.000100');
  assert.ok(isOurs({ place: 'linear', id: 'c-1' }));
  assert.ok(isOurs({ place: 'slack', id: '1765000000.000100' }));
  assert.ok(!isOurs({ place: 'linear', id: 'c-2' }), 'a comment never noted is not ours');
  assert.ok(!isOurs({ place: 'slack', id: 'c-1' }), 'an id noted on Linear says nothing of Slack');
  assert.ok(!isOurs({ place: 'linear', id: 'c-2', text: signedOff('words'), mine: true }), 'Linear goes by the noted id alone');
});

test("a Slack message goes by the noted ts alone: the owner's own message signed off, never noted, is the owner's", () => {
  assert.ok(!isOurs({ place: 'slack', id: '1.0', text: signedOff('A digest.'), mine: true }));
  assert.ok(!isOurs({ place: 'slack', id: '1.0', text: 'A digest.\n_- written by Claude Opus :skateboard:_', mine: true }));
});

test("a GitHub post is ours when it is the owner's and carries the marker, an issue's event when its id is noted", async () => {
  assert.ok(isOurs({ place: 'github', text: `words\n\n${CLAUDE_MARK}`, mine: true }));
  assert.ok(!isOurs({ place: 'github', text: `words\n\n${CLAUDE_MARK}`, mine: false }));
  assert.ok(!isOurs({ place: 'github', text: 'words', mine: true }));
  await noteOurs('github', 'CE_1');
  assert.ok(isOurs({ place: 'github', id: 'CE_1' }));
  assert.ok(!isOurs({ place: 'github', id: 'CE_2' }));
  assert.throws(() => noteOurs('jira', '12'), /noted on linear or slack or github, not jira/);
  assert.throws(() => isOurs({ place: 'jira', id: '1' }), /no record of our posts on jira/);
});

test('only the modules that read a place ask whether a post is ours: every other reader takes the ours field its entries carry', () => {
  const root = new URL('..', import.meta.url).pathname;
  const asking = ['bin', 'board', 'hooks-plugin', 'hub', 'shared', 'tickets'].flatMap((folder) => fs.readdirSync(path.join(root, folder), { recursive: true }).map((name) => path.join(folder, String(name))))
    .filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs') && !name.includes('node_modules') && name !== 'hub/our-posts.mjs')
    .filter((name) => /\bisOurs\b/.test(fs.readFileSync(path.join(root, name), 'utf8')));
  assert.deepEqual(asking.sort(), ['hub/pr-report.mjs', 'hub/slack-poll.mjs', 'tickets/linear.mjs']);
});

test('a note drops each entry older than the kept days, so the record stays small', async () => {
  const now = Date.now();
  await noteOurs('linear', 'old', new Date(now - (KEEP_DAYS + 1) * 86_400_000));
  await noteOurs('slack', 'kept', new Date(now - (KEEP_DAYS - 1) * 86_400_000));
  assert.ok(isOurs({ place: 'linear', id: 'old' }));
  await noteOurs('linear', 'new', new Date(now));
  assert.deepEqual([isOurs({ place: 'linear', id: 'old' }), isOurs({ place: 'slack', id: 'kept' }), isOurs({ place: 'linear', id: 'new' })], [false, true, true]);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("while the record can't be read no post is taken for another's, and a new note leaves it as it was", async () => {
  await noteOurs('slack', '9.0');
  const before = fs.readFileSync(file, 'utf8');
  const why = /our-posts\.json can't be read, so .*: EACCES/;
  await unreadable(file, async () => {
    assert.throws(() => isOurs({ place: 'slack', id: '9.0' }), why);
    await assert.rejects(async () => noteOurs('slack', '9.1'), why);
  });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.ok(isOurs({ place: 'slack', id: '9.0' }));
});

// [A failed save leaves no temp file](../docs/adr/2026-12-31-1556-a-failed-save-leaves-no-temp-file.md)
test('a note whose save fails leaves no temp file', async (t) => {
  await noteOurs('slack', '10.0');
  const write = fs.writeFileSync;
  // A disk that fills part way through the record's write; the lock's own files take theirs.
  t.mock.method(fs, 'writeFileSync', (to, data) => {
    if (!String(to).endsWith('.tmp')) return write(to, data);
    write(to, String(data).slice(0, 1));
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  });
  await assert.rejects(async () => noteOurs('slack', '10.1'), { code: 'ENOSPC' });
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp')), []);
  assert.deepEqual([isOurs({ place: 'slack', id: '10.0' }), isOurs({ place: 'slack', id: '10.1' })], [true, false]);
});

test('notes from several writers at once all land', async () => {
  fs.rmSync(file, { force: true });
  await Promise.all(Array.from({ length: 20 }, (_, i) => noteOurs('linear', `p-${i}`)));
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).linear).length, 20);
});
