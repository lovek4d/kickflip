// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-dir.mjs';
import { answerDrafts, draftKeeper, draftOf, draftsFile, pruneDrafts, readDrafts, saveDraft } from './drafts.mjs';

const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };

test('draftOf takes a composer id, its text and its uploaded files, rebuilding each path from the site and refusing anything else', () => {
  const site = '/s';
  assert.deepEqual(draftOf(site, { id: 'item:w/T-1', text: 'Hi', files: [{ ...shot, path: '/etc/passwd', extra: 1 }] }),
    { id: 'item:w/T-1', text: 'Hi', files: [{ ...shot, path: path.join(site, 'data', shot.url) }] });
  assert.deepEqual(draftOf(site, { id: 'ask', text: '' }), { id: 'ask', text: '', files: [] });
  assert.deepEqual(draftOf(site, { id: 'q:t1-audit', text: 'Note', choice: 'B' }), { id: 'q:t1-audit', text: 'Note', choice: 'B', files: [] });
  assert.deepEqual(draftOf(site, { id: 'q:q1', text: '', choice: null }), { id: 'q:q1', text: '', choice: null, files: [] });
  assert.deepEqual(draftOf(site, { id: 'q:q1', text: '' }), { id: 'q:q1', text: '', files: [] }, 'no choice until one is made');
  assert.deepEqual(draftOf(site, { id: 'q:q1', text: '', files: [shot] }).files, [{ ...shot, path: path.join(site, 'data', shot.url) }], 'a question has files');
  const times = { choice: '2026-12-25T10:00:00.000Z' };
  assert.deepEqual(draftOf(site, { id: 'shown:prototype-cart.html', text: '', choice: 'B', times }), { id: 'shown:prototype-cart.html', text: '', choice: 'B', files: [], times });
  for (const bad of [{ id: 'shown:prototype-cart.html', text: '' }, { id: 'shown:prototype-cart.html', text: '', choice: null }, { id: 'shown:prototype-cart.html', text: 'x', choice: 'B' }, { id: 'shown:../board.json', text: '', choice: 'B' },
    { id: 'ask', text: '', times: { text: 'soon' } }, { id: 'ask', text: '', times: { at: times.choice } }, { id: 'ask', text: '', times: null },
    { id: 'q:', text: '' },{ id: 'q:q1', text: '', choice: 5 }, { id: 'q:q1', text: '', fields: {} }, { id: 'ask', text: '', choice: 'A' }, {},{ id: 'edit:e1', text: '' }, { id: 'item:', text: '' }, { id: 'ask', text: 5 }, { id: 'ask', text: 'x'.repeat(20_001) },
    { id: 'ask', text: '', files: {} }, { id: 'ask', text: '', files: [{ ...shot, url: '../board.json' }] }]) {
    assert.throws(() => draftOf(site, bad), (e) => e.status === 400, JSON.stringify(bad).slice(0, 80));
  }
});

// docs/adr/2026-12-05-2345-a-drafted-text-box-holds-20000-characters.md
test("a draft holds at most the drafted boxes' cap, which at three bytes a character, with a dozen files, stays under the 64 KB a page-hide save may carry", () => {
  const { CAP } = globalThis.BoardDraftBox;
  assert.equal(CAP, 20_000);
  const files = Array.from({ length: 12 }, (_, n) => ({ ...shot, url: `uploads/${1_700_000_000_000 + n}-shot.png`, path: `/Users/someone/.claude/kickflip/sites/board/data/uploads/${1_700_000_000_000 + n}-shot.png` }));
  const body = { id: 'item:board/T-1000', text: '漢'.repeat(CAP), files, times: { text: '2026-12-25T10:00:00.000Z', files: '2026-12-25T10:00:00.000Z' } };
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
  assert.deepEqual([two.text, two.files, cleared.text], ['Hi there', [shot], '']);
  assert.deepEqual(await readDrafts(site), { 'item:w/T-1': two, ask: cleared }, 'a save answers with the draft as kept');

  const pick = await saveDraft(site, { id: 'q:q1', text: 'Why', files: [], choice: 'A' });
  assert.deepEqual([pick.text, pick.choice], ['Why', 'A']);

  const written = fs.statSync(draftsFile(site)).mtimeMs;
  await pruneDrafts(site, () => true);
  assert.equal(fs.statSync(draftsFile(site)).mtimeMs, written, 'nothing to drop writes nothing');
  await pruneDrafts(site, (id) => id === 'ask' || id === 'q:q1');
  assert.deepEqual(Object.keys(await readDrafts(site)).sort(), ['ask', 'q:q1']);
  await pruneDrafts(site, (id) => id === 'ask');
  assert.deepEqual(Object.keys(await readDrafts(site)), ['ask']);
});

// docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md
const HOUR = 3_600_000;
const STARTED = Date.now();
const ago = (hours) => new Date(STARTED - hours * HOUR).toISOString();
const page = 'shown:prototype-cart.html';

test("an older change that arrives late loses, whatever order the saves come in, and the answer is the draft that won", async () => {
  const site = tempDir('drafts-');
  const mac = await saveDraft(site, { id: page, text: '', files: [], choice: 'C', times: { choice: ago(1) } });
  const phone = await saveDraft(site, { id: page, text: '', files: [], choice: 'B', times: { choice: ago(2) } });
  assert.deepEqual([phone.choice, phone], ['C', mac], 'nothing changed, its time included');
  const later = await saveDraft(site, { id: page, text: '', files: [], choice: 'A', times: { choice: ago(0.5) } });
  assert.equal(later.choice, 'A');
  assert.ok(later.at > mac.at);
});

test("a clock an hour ahead counts as the server's now, so it holds nothing against a change made after it", async () => {
  const site = tempDir('drafts-');
  const ahead = await saveDraft(site, { id: page, text: '', files: [], choice: 'B', times: { choice: ago(-1) } });
  assert.equal(ahead.times.choice, ahead.at);
  assert.equal((await saveDraft(site, { id: page, text: '', files: [], choice: 'C', times: { choice: new Date().toISOString() } })).choice, 'C');
});

test('a pick on one device and a note on another both stay, and a pick taken back goes', async () => {
  const site = tempDir('drafts-');
  await saveDraft(site, { id: 'q:q1', text: '', files: [], choice: 'B', times: { choice: ago(2) } });
  const both = await saveDraft(site, { id: 'q:q1', text: 'Wider', files: [], times: { text: ago(3) } });
  assert.deepEqual([both.choice, both.text], ['B', 'Wider']);
  const sent = await saveDraft(site, { id: 'q:q1', text: '', files: [], times: { text: ago(1), choice: ago(1) } });
  assert.deepEqual(['choice' in sent, sent.text], [false, '']);
  const late = await saveDraft(site, { id: 'q:q1', text: 'Half typed', files: [], choice: 'A', times: { text: ago(1.5), choice: ago(1.5) } });
  assert.deepEqual(late, sent, 'a sent draft stays empty against an older save');
});

// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md
test("a form's draft is its fields alone, each a string, true, false or null with its time, 20,000 characters in all", () => {
  const at = ago(1);
  const form = (fields, extra = {}) => ({ id: 'form:rename', fields, times: Object.fromEntries(Object.keys(fields).map((name) => [name, at])), ...extra });
  assert.deepEqual(draftOf('/s', form({ name: 'Shop', on: false, gone: null }, { text: '', files: [] })), { id: 'form:rename', text: '', files: [], fields: { name: 'Shop', on: false, gone: null }, times: { name: at, on: at, gone: at } });
  assert.equal(draftOf('/s', form({ until: 'x' }, { id: 'form:blocked-until:item:hub/T-1' })).id, 'form:blocked-until:item:hub/T-1');
  for (const bad of [{ id: 'form:rename', text: 'x' }, form({ n: 5 }), form({ n: ['x'] }), form({ 'a b': 'x' }), form([]), form({ name: 'x' }, { times: {} }), form({ name: 'x' }, { times: undefined }),
    form({ name: 'x' }, { text: 'y' }), form({ name: 'x' }, { files: [shot] }), form({ name: 'x' }, { choice: 'A' }), form({ name: 'x'.repeat(20_000) }), form({ name: 'x' }, { id: 'form:' }), form({ name: 'x' }, { id: 'form:Rename' })]) {
    assert.throws(() => draftOf('/s', bad), (e) => /** @type {any} */ (e).status === 400, JSON.stringify(bad).slice(0, 80));
  }
});

test("a form's fields each keep their newest change, one emptied goes, and an older change to it stays out", async () => {
  const site = tempDir('drafts-');
  const save = (fields, hours) => saveDraft(site, { id: 'form:new-board', text: '', files: [], fields, times: Object.fromEntries(Object.keys(fields).map((name) => [name, ago(hours)])) });
  await save({ name: 'Audit', purpose: 'Review' }, 3);
  assert.deepEqual((await save({ name: 'Shop' }, 2)).fields, { name: 'Shop', purpose: 'Review' });
  assert.deepEqual((await save({ name: null, purpose: null }, 1)).fields, {});
  const late = await save({ name: 'Late' }, 1.5);
  assert.deepEqual([late.fields, late.text, late.files], [{}, '', []]);
});

test("the hub's store takes forms' drafts alone, and answers a GET with them all", async () => {
  const site = tempDir('drafts-');
  const post = (body) => answerDrafts(site, async () => body, { formsOnly: true });
  const [status, kept] = await post({ id: 'form:new-board', fields: { name: 'Shop' }, times: { name: ago(1) } });
  assert.deepEqual([status, kept.fields], [200, { name: 'Shop' }]);
  assert.equal((await post({ id: 'ask', text: 'x' }))[0], 400);
  assert.deepEqual(await answerDrafts(site, null, { formsOnly: true }), [200, { drafts: { 'form:new-board': kept } }]);
});

test("a form's draft on a task goes with the task, once it is done or off the board, and a board's own form stays", () => {
  const keeps = draftKeeper({ items: [{ key: 'w/A1', lane: 'todo' }, { key: 'w/A2', lane: 'done' }], owner: [] });
  assert.deepEqual(['form:rename', 'form:blocked-until:item:w/A1', 'form:blocked-until:item:w/A2', 'form:blocked-until:item:w/A3'].filter(keeps), ['form:rename', 'form:blocked-until:item:w/A1']);
});

test('a rule’s edit goes with its rule, and the add box’s stays', () => {
  const keeps = draftKeeper({ items: [], owner: [] }, [], [{ id: 'r1' }]);
  assert.deepEqual(['form:rule:r1', 'form:rule:r2', 'form:rule-add'].filter(keeps), ['form:rule:r1', 'form:rule-add']);
});

test('a draft from before its fields had times changed whole at its at', async () => {
  const site = tempDir('drafts-');
  fs.mkdirSync(path.dirname(draftsFile(site)), { recursive: true });
  fs.writeFileSync(draftsFile(site), JSON.stringify({ drafts: { ask: { text: 'Kept', files: [], at: ago(2) } } }));
  assert.equal((await saveDraft(site, { id: 'ask', text: 'Older', files: [], times: { text: ago(3) } })).text, 'Kept');
  assert.equal((await saveDraft(site, { id: 'ask', text: 'Newer', files: [], times: { text: ago(1) } })).text, 'Newer');
});

test('a save answered with its time alone, by a server from before this one, was kept as sent', async (t) => {
  const answers = [{ at: ago(0) }, { text: 'Newer', files: [], at: ago(0) }];
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => answers.shift() }));
  const site = { url: (p) => p };
  const draft = { id: 'ask', text: 'Mine', files: [], times: { text: ago(1) } };
  assert.equal((await globalThis.BoardDraftBox.post(site, draft, false)).text, 'Mine');
  assert.equal((await globalThis.BoardDraftBox.post(site, draft, false)).text, 'Newer');
});

test('a schedule’s edit goes with its schedule, and the board’s own forms stay', () => {
  const keeps = draftKeeper({ items: [], owner: [] }, [{ id: 'news' }]);
  assert.deepEqual(['form:schedule:news', 'form:schedule:gone', 'form:script:build-ios', 'form:reviewers'].filter(keeps), ['form:schedule:news', 'form:script:build-ios', 'form:reviewers']);
});

test('a draft goes with what it belongs to: a card, an open question, a prototype page of either', () => {
  const keeps = draftKeeper({
    items: [{ key: 'w/A1', prototypes: { pages: [{ url: 'prototype-cart.html?q=q1' }, { url: 'prototype-flow.html', shown: true }] } }, { key: 'w/A2' }],
    owner: [{ id: 'q1', state: 'open', url: 'prototype-cart.html?q=q1' }, { id: 'q2', state: 'resolved', url: 'prototype-old.html?q=q2' }, { id: 'q3', state: 'open', url: '/board/prototype-lone.html?q=q3' }],
  });
  const ids = ['ask', 'item:w/A1', 'item:w/A9', 'q:q1', 'q:q2', page, 'shown:prototype-flow.html', 'shown:prototype-old.html', 'shown:prototype-lone.html'];
  assert.deepEqual(ids.filter(keeps), ['ask', 'item:w/A1', 'q:q1', page, 'shown:prototype-flow.html', 'shown:prototype-lone.html']);
});
