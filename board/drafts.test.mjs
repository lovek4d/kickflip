// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { draftOf, draftsFile, pruneDrafts, readDrafts, saveDraft } from './drafts.mjs';

const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };

test('draftOf takes a composer id, its text and its uploaded files, rebuilding each path from the site and refusing anything else', () => {
  const site = '/s';
  assert.deepEqual(draftOf(site, { id: 'item:w/T-1', text: 'Hi', files: [{ ...shot, path: '/etc/passwd', extra: 1 }] }),
    { id: 'item:w/T-1', text: 'Hi', files: [{ ...shot, path: path.join(site, 'data', shot.url) }] });
  assert.deepEqual(draftOf(site, { id: 'ask', text: '' }), { id: 'ask', text: '', files: [] });
  assert.deepEqual(draftOf(site, { id: 'q:t1-audit', text: 'Note', choice: 'B' }), { id: 'q:t1-audit', text: 'Note', choice: 'B', files: [] });
  assert.deepEqual(draftOf(site, { id: 'q:q1', text: '', choice: null }), { id: 'q:q1', text: '', choice: null, files: [] });
  assert.deepEqual(draftOf(site, { id: 'q:q1', text: '' }), { id: 'q:q1', text: '', files: [] }, 'no choice until one is made');
  for (const bad of [{ id: 'q:', text: '' }, { id: 'q:q1', text: '', choice: 5 }, { id: 'q:q1', text: '', files: [shot] }, { id: 'ask', text: '', choice: 'A' }, {},{ id: 'edit:e1', text: '' }, { id: 'item:', text: '' }, { id: 'ask', text: 5 }, { id: 'ask', text: 'x'.repeat(20_001) },
    { id: 'ask', text: '', files: {} }, { id: 'ask', text: '', files: [{ ...shot, url: '../board.json' }] }]) {
    assert.throws(() => draftOf(site, bad), (e) => e.status === 400, JSON.stringify(bad).slice(0, 80));
  }
});

// docs/adr/2026-12-05-2345-a-drafted-text-box-holds-20000-characters.md
test("a draft holds at most the drafted boxes' cap, which at three bytes a character, with a dozen files, stays under the 64 KB a page-hide save may carry", () => {
  const { CAP } = globalThis.BoardDraftBox;
  assert.equal(CAP, 20_000);
  const files = Array.from({ length: 12 }, (_, n) => ({ ...shot, url: `uploads/${1_700_000_000_000 + n}-shot.png`, path: `/Users/someone/.claude/kickflip/sites/board/data/uploads/${1_700_000_000_000 + n}-shot.png` }));
  const body = { id: 'item:board/T-1000', text: '漢'.repeat(CAP), files };
  assert.ok(Buffer.byteLength(JSON.stringify(body)) < 64 * 1024, String(Buffer.byteLength(JSON.stringify(body))));
  assert.equal(draftOf('/s', body).text.length, CAP);
  assert.throws(() => draftOf('/s', { id: 'q:q1', text: 'x'.repeat(CAP + 1) }), (e) => e.status === 400 && /20000 characters/.test(e.message));
});

test("a drafted box's fit keeps the first of a longer text, never half a surrogate pair", () => {
  const { fit } = globalThis.BoardDraftBox;
  assert.equal(fit('abc', 3), 'abc');
  assert.equal(fit('abcd', 3), 'abc');
  assert.equal(fit('ab😀', 3), 'ab');
  assert.equal(fit('abc', 0), '');
});

test('saveDraft stamps each save later than the one it replaces, an emptied draft staying with its time; pruneDrafts drops the ids refused and writes only on a change', async () => {
  const site = tempDir('drafts-');
  assert.deepEqual(await readDrafts(site), {});
  const one = await saveDraft(site, { id: 'item:w/T-1', text: 'Hi', files: [] });
  const two = await saveDraft(site, { id: 'item:w/T-1', text: 'Hi there', files: [shot] });
  assert.ok(two.at > one.at, `${two.at} after ${one.at}`);
  await saveDraft(site, { id: 'ask', text: 'New', files: [] });
  const cleared = await saveDraft(site, { id: 'ask', text: '', files: [] });
  assert.deepEqual(await readDrafts(site), { 'item:w/T-1': { text: 'Hi there', files: [shot], at: two.at }, ask: { text: '', files: [], at: cleared.at } });

  const pick = await saveDraft(site, { id: 'q:q1', text: 'Why', files: [], choice: 'A' });
  assert.deepEqual((await readDrafts(site))['q:q1'], { text: 'Why', files: [], choice: 'A', at: pick.at });

  const written = fs.statSync(draftsFile(site)).mtimeMs;
  await pruneDrafts(site, () => true);
  assert.equal(fs.statSync(draftsFile(site)).mtimeMs, written, 'nothing to drop writes nothing');
  await pruneDrafts(site, (id) => id === 'ask' || id === 'q:q1');
  assert.deepEqual(Object.keys(await readDrafts(site)).sort(), ['ask', 'q:q1']);
  await pruneDrafts(site, (id) => id === 'ask');
  assert.deepEqual(Object.keys(await readDrafts(site)), ['ask']);
});
