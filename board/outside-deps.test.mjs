// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// Blocked by names another board's task (<route>:<file>/<id>) or a PR (#<n>, owner/repo#<n>): the block holds until the
// other board's close or the PR's merge or close, which unblocks the card with a line. The hub's poll of a PR dep is
// hub/github.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { boardsManifest, boardWith, home, site, write, read, lines, wave, closeCard } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { fakeGh, prView, writePR } from '../shared/fake-gh.mjs';
import * as store from './store.mjs';
import { buildBoard, blockWordsOf, pullOf } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';
import { parseDep } from './deps.mjs';
import { endOutsideDep } from './outside-deps.mjs';
import { fillRefs } from '../shared/refs.mjs';

const auditFile = () => site('audit', 'data', 'items.json');
const auditItem = () => read(auditFile()).items.find((i) => i.id === 'A1');
// The card's lines, each ref in its words written out.
const auditThread = () => lines(site('audit', 'data', 'threads', 'audit__A1.jsonl')).map((m) => ({ ...m, text: fillRefs(m.text, m.refs) }));
const auditEvents = () => eventLog(site('audit'));
const onAudit = (...args) => boardWith(['--site', 'audit', ...args]);
const onOrch = (...args) => boardWith(['--site', 'orch', ...args]);
const gh = () => { const dir = path.join(home, 'fake-gh'); return { dir, env: { PATH: `${fakeGh(dir)}:${process.env.PATH}` } }; };
const asHome = (t) => { const old = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = old; }); };
const built = (a1) => buildBoard({ files: [{ slug: 'audit', itemFile: { items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'staging', ...a1 }] } }] }).items.find((i) => i.key === 'audit/A1');

test('one parser reads every dep form', () => {
  assert.deepEqual(parseDep('A1', 'w'), { kind: 'card', key: 'w/A1' });
  assert.deepEqual(parseDep('d/A1', 'w'), { kind: 'card', key: 'd/A1' });
  assert.deepEqual(parseDep('orch:w/A1', 'audit'), { kind: 'task', route: 'orch', key: 'w/A1', name: 'orch:w/A1' });
  assert.deepEqual(parseDep('#12', 'w', 'o/r'), { kind: 'pr', repo: 'o/r', number: 12, name: 'o/r#12' });
  assert.deepEqual(parseDep('a/b#3', 'w', 'o/r'), { kind: 'pr', repo: 'a/b', number: 3, name: 'a/b#3' });
  assert.equal(parseDep('a b', 'w'), null);
});

test("an outside dep blocks the card until its end is recorded, and links to it", () => {
  const card = built({ deps: ['orch:w/A1', 'o/r#12'] });
  assert.equal(card.blocked, true);
  assert.deepEqual(card.blockedBy, [
    { key: 'orch:w/A1', ref: 'orch:w/A1', url: '/orch/#selectedCard=w%2FA1' },
    { key: 'o/r#12', ref: 'o/r#12', url: 'https://github.com/o/r/pull/12' },
  ]);
  assert.equal(blockWordsOf(card), 'by orch:w/A1, o/r#12');
  const ended = built({ deps: ['orch:w/A1', 'o/r#12'], deps_ended: { 'orch:w/A1': { at: 't', how: 'done' }, 'o/r#12': { at: 't', how: 'merged' } } });
  assert.deepEqual([ended.blocked, ended.blockedBy, ended.blockers.map((b) => b.key)], [false, [], ['orch:w/A1', 'o/r#12']]);
});

test("a card blocked by another board's task goes ready, the pull skips it, and that task's Done unblocks it with a line", async (t) => {
  asHome(t);
  boardsManifest();
  write(site('audit', 'audit-notes.md'), 'Build it.\n');
  write(auditFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', size: 'small', plan: 'audit-notes.md', phase: 'staging', staged_at: new Date().toISOString() }] });
  const set = await onAudit('item', 'set', 'audit/A1', '--blocked-by', 'orch:w/A1');
  assert.equal(set.code, 0, set.err);
  assert.deepEqual(auditItem().deps, ['orch:w/A1']);
  const ready = await onAudit('item', 'set', 'audit/A1', '--phase', 'ready', '--text', 'Checked.');
  assert.equal(ready.code, 0, ready.err);
  assert.equal(auditItem().phase, 'ready');
  const blocked = (await builtBoard(site('audit'))).items.find((i) => i.key === 'audit/A1');
  assert.deepEqual([blocked.blocked, blockWordsOf(blocked)], [true, 'by Orch A1']);
  assert.equal(auditThread().find((l) => l.command === 'blocked-by').text, 'Blocked by Orch A1');
  const [{ key, ref, url }] = blocked.blockedBy;
  assert.deepEqual({ key, ref, url }, { key: 'orch:w/A1', ref: 'Orch A1', url: '/orch/#selectedCard=w%2FA1' });
  assert.deepEqual(pullOf((await builtBoard(site('audit'))).items).pullable, []);

  const done = await closeCard('orch', 'w/A1', { text: 'Dropped: not needed.' });
  assert.equal(done.code, 0, done.err);
  assert.equal(auditItem().deps_ended['orch:w/A1'].how, 'closed');
  assert.deepEqual(auditThread().map((l) => [l.line, l.text]).at(-1), ['unblocked-closed', 'Unblocked: Orch A1 closed without landing']);
  assert.deepEqual([Boolean(auditItem().unblocked_at), auditItem().unblock_check], [true, 'Orch A1']);
  assert.ok(auditEvents().some((e) => e.kind === 'card-unblocked' && e.data.key === 'audit/A1'));
});

test("another board's task that landed unblocks with its done line", async (t) => {
  asHome(t);
  write(auditFile(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'review', prs: [{ number: 7 }], deps: ['orch:w/A1'] }] });
  await store.setItem(site('orch'), 'w/A1', { done: true, closing: ['handed-closed', {}], landed: 'abc1234' });
  assert.equal(auditThread().at(-1).text, 'Unblocked: Orch A1 is done');
  assert.equal(auditItem().unblock_check, undefined);
});

test("a bad route, a missing task or this board's own route is refused", async (t) => {
  asHome(t);
  for (const [dep, words] of [['nope:w/A1', /no board at route nope/], ['orch:w/ZZ', /orch:w\/ZZ: item file "w" has no item "ZZ"/], ['audit:audit/ENG-1', /names this board; pass audit\/ENG-1/]]) {
    const r = await onAudit('item', 'set', 'audit/A1', '--blocked-by', dep);
    assert.equal(r.code, 1, dep);
    assert.match(r.err, words, dep);
  }
  assert.equal(auditItem().deps, undefined);
});

test('a PR dep is read on GitHub: an unknown one is refused, an open one blocks, and its merge or close unblocks with its line', async (t) => {
  asHome(t);
  const { dir, env } = gh();
  write(auditFile(), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'review', prs: [{ number: 7 }] }] });
  const unknown = await boardWith(['--site', 'audit', 'item', 'set', 'audit/A1', '--blocked-by', '#99'], env);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /--blocked-by o\/r#99: GitHub has no such PR/);

  writePR(dir, 12, prView());
  writePR(dir, 'a/b#3', prView());
  const set = await boardWith(['--site', 'audit', 'item', 'set', 'audit/A1', '--blocked-by', '#12,a/b#3'], env);
  assert.equal(set.code, 0, set.err);
  assert.deepEqual([auditItem().deps, auditItem().deps_ended], [['o/r#12', 'a/b#3'], undefined]);

  assert.equal(await endOutsideDep(site('audit'), 'audit/A1', 'o/r#12', 'merged'), true);
  assert.equal(auditItem().unblocked_at, undefined, 'a/b#3 still blocks it');
  assert.equal(await endOutsideDep(site('audit'), 'audit/A1', 'o/r#12', 'merged'), false, 'recorded once');
  await endOutsideDep(site('audit'), 'audit/A1', 'a/b#3', 'closed');
  assert.deepEqual(auditThread().map((l) => l.text), ['Blocked by o/r#12', 'Blocked by a/b#3', 'Unblocked: a/b#3 closed without merging']);
  assert.equal(auditItem().unblock_check, 'a/b#3');

  write(auditFile(), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'review', prs: [{ number: 7 }], deps: ['o/r#12'] }] });
  await endOutsideDep(site('audit'), 'audit/A1', 'o/r#12', 'merged');
  assert.equal(auditThread().at(-1).text, 'Unblocked: o/r#12 merged');
});

test('a PR that has already merged is recorded ended at once, and an edit keeps a dep it had without reading it again', async (t) => {
  asHome(t);
  const { dir, env } = gh();
  write(auditFile(), { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'review', prs: [{ number: 7 }] }, { id: 'ENG-1', title: 'feat: later' }] });
  writePR(dir, 12, prView({ state: 'MERGED', mergedAt: '2026-11-28T10:00:00Z' }));
  assert.equal((await boardWith(['--site', 'audit', 'item', 'set', 'audit/A1', '--blocked-by', '#12'], env)).code, 0);
  assert.deepEqual(auditItem().deps_ended, { 'o/r#12': { at: '2026-11-28T10:00:00Z', how: 'merged' } });
  const kept = await boardWith(['--site', 'audit', 'item', 'set', 'audit/A1', '--blocked-by', 'o/r#12,ENG-1'], { PATH: '/nowhere' });
  assert.equal(kept.code, 0, kept.err);
  assert.deepEqual([auditItem().deps, Object.keys(auditItem().deps_ended)], [['o/r#12', 'ENG-1'], ['o/r#12']]);
  assert.equal((await onAudit('item', 'set', 'audit/A1', '--blocked-by', 'ENG-1')).code, 0);
  assert.equal(auditItem().deps_ended, undefined, 'a dep dropped takes its end with it');
});
