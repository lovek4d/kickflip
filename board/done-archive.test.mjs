// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
import '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { buildBoard, archivedOf, slimDone, DONE_KEPT } from './domain.mjs';
import { archiveCards, readArchive, appendMessage, setItem } from './store.mjs';
import { archivePage } from './done-archive.mjs';
import { atOnce } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const at = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
// count Done cards D0 (newest) … D<count-1>, then O1, an open card depending on D<count-2>, and O2, an open card
// Related to D<count-1>. D<count-3> still has a question open; D<count-4>, made from ask a1, has a resolved one and an answer.
function waveOf(count) {
  const done = Array.from({ length: count }, (_, n) => ({ id: `D${n}`, title: `Done ${n}`, lane: 'done', lane_at: at(n), closed_at: at(n), created: at(n + 500),
    ...(n === count - 4 ? { from_ask: 'a1' } : {}) }));
  return { title: 'T', items: [...done, { id: 'O1', title: 'Open', lane: 'todo', deps: [`D${count - 2}`] }, { id: 'O2', title: 'Lined up', lane: 'todo', related: [`t/D${count - 1}`] }] };
}
const ownerOf = (count) => ({ topics: [], items: [
  { id: 'q-open', topic: `item:t/D${count - 3}`, question: 'Still open?', options: [{ id: 'a', label: 'A' }] },
  { id: 'q-done', topic: `item:t/D${count - 4}`, question: 'Which badge?', options: [{ id: 'a', label: 'The dot' }], resolved: 'Answered', resolved_at: at(count) },
  { id: 'q-other', topic: 'item:t/D0', question: 'Newest?', options: [{ id: 'a', label: 'A' }], resolved: 'Answered', resolved_at: at(0) },
] });
const snapshotOf = (count) => ({ files: [{ slug: 't', itemFile: waveOf(count), agents: {} }], owner: ownerOf(count), threads: {}, events: [] });

test('the Done cards past the newest 100 leave the board, except the ones an open card names as a dep or Related to and one with a question open', () => {
  const built = buildBoard(snapshotOf(DONE_KEPT + 6));
  assert.deepEqual(archivedOf(built).map((c) => c.key), ['t/D100', 't/D101', 't/D102']);
  assert.deepEqual(archivedOf(buildBoard(snapshotOf(DONE_KEPT))), []);
});

test("a Done task whose ticket's move is still owed stays on the board", () => {
  const snapshot = snapshotOf(DONE_KEPT + 6);
  Object.assign(snapshot.files[0].itemFile.items.find((it) => it.id === 'D101'), { ticket_retry: 'done' });
  assert.deepEqual(archivedOf(buildBoard(snapshot)).map((c) => c.key), ['t/D100', 't/D102']);
});

test('a card made from an ask that the archive also linked to it counts the ask once', () => {
  const events = [{ id: 'a1', ts: at(9), kind: 'ask', data: { text: 'Make a badge' } }];
  const count = (askLinks) => buildBoard({ files: [{ slug: 't', itemFile: { items: [{ id: 'D1', title: 'D', lane: 'done', closed_at: at(1), from_ask: 'a1' }] }, agents: {} }], owner: { items: [] },
    threads: { 't/D1': [{ ts: at(1), who: 'claude', text: 'Landed.' }] }, events, askLinks }).items.find((i) => i.key === 't/D1').threadCount;
  assert.equal(count({ a1: 't/D1' }), count({}));
});

test('a slim Done card keeps what the page draws and leaves the rest out', () => {
  const built = buildBoard({ ...snapshotOf(3), files: [{ slug: 't', itemFile: waveOf(3), agents: { D0: { main: { started: at(30), done: at(5), kind: 'claude' } } } }] });
  const card = built.items.find((i) => i.key === 't/D0');
  const slim = slimDone(card);
  assert.equal(slim.agents, undefined);
  assert.equal(slim.created, undefined);
  for (const field of ['key', 'ref', 'title', 'lane', 'sortAt', 'laneSince', 'othersAt', 'hasNotes', 'questions', 'manualSteps']) assert.deepEqual(slim[field], card[field], field);
});

function siteOf(count) {
  const home = tempDir('done-archive-');
  const site = path.join(home, 'site');
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify(waveOf(count)));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), JSON.stringify(ownerOf(count)));
  fs.writeFileSync(path.join(site, 'data', 'threads', `t__D${count - 4}.jsonl`), JSON.stringify({ ts: at(count + 1), who: 'claude', text: 'Landed.' }) + '\n');
  fs.writeFileSync(path.join(site, 'data', 'events.jsonl'), [{ id: 'a1', ts: at(count + 3), kind: 'ask', data: { text: 'Make a badge' } },
    { id: 'e1', ts: at(count + 2), kind: 'owner-answer', data: { id: 'q-done', choice: 'a', label: 'The dot' } }].map((e) => JSON.stringify(e) + '\n').join(''));
  return { home, site, read: (f) => JSON.parse(fs.readFileSync(path.join(site, 'data', f), 'utf8')) };
}

test('an archived card leaves the item file with its resolved questions, its thread stays, and a command that names it brings it back', async () => {
  const { home, site, read } = siteOf(DONE_KEPT + 6);
  try {
    const threadBefore = fs.readFileSync(path.join(site, 'data', 'threads', 't__D102.jsonl'), 'utf8');
    const picks = [{ key: 't/D102', closed_at: at(102) }, { key: 't/D101', closed_at: at(101) }];
    await archiveCards(site, picks);
    assert.deepEqual(read('items.json').items.filter((it) => /^D10[12]$/.test(it.id)), []);
    assert.equal(read('items.json').items.length, DONE_KEPT + 6);
    assert.deepEqual(read('owner.json').items.map((q) => q.id), ['q-open', 'q-other']);
    const archive = await readArchive(site);
    assert.deepEqual(archive.map((a) => [a.key, a.file, a.closed_at, a.item.title, a.questions.map((q) => q.id)]),
      [['t/D101', 't', at(101), 'Done 101', []], ['t/D102', 't', at(102), 'Done 102', ['q-done']]], 'newest closed first');
    assert.ok(archive.every((a) => !('card' in a)), 'an entry keeps no page task');
    assert.equal(fs.readFileSync(path.join(site, 'data', 'threads', 't__D102.jsonl'), 'utf8'), threadBefore, 'the thread stays whole');
    await archiveCards(site, picks);
    assert.equal((await readArchive(site)).length, 2, 'archiving twice moves nothing twice');
    assert.deepEqual(read('ask-links.json').links, { a1: 't/D102' }, 'the ask it was made from goes with it');

    await appendMessage(site, 't/D102', { text: 'Reopened by a reply.' });
    assert.deepEqual((await readArchive(site)).map((a) => a.key), ['t/D101']);
    assert.ok(read('items.json').items.some((it) => it.id === 'D102' && it.title === 'Done 102'));
    assert.ok(read('owner.json').items.some((q) => q.id === 'q-done'));
    assert.match(fs.readFileSync(path.join(site, 'data', 'threads', 't__D102.jsonl'), 'utf8'), /Reopened by a reply/);
    assert.deepEqual(read('ask-links.json').links, {});
    await setItem(site, 't/D101', { next: 'Check it again' });
    assert.deepEqual(await readArchive(site), []);
    assert.equal(fs.existsSync(path.join(site, 'data', 'done-archive.json')), false, 'an empty archive is no file');
    assert.equal(read('items.json').items.find((it) => it.id === 'D101').next, 'Check it again');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// docs/adr/2026-11-06-1547-a-cards-pr-badges-stay-once-added.md
test("an archived card keeps each PR's last CI, reviews and Codex count, and draws them with no GitHub state", async () => {
  const { home, site, read } = siteOf(DONE_KEPT + 6);
  try {
    const wave = read('items.json');
    wave.items.find((it) => it.id === 'D102').prs = [{ number: 7, merged_at: at(102) }, { repo: 'o/site', number: 1 }];
    fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify(wave));
    const view = { number: 7, url: 'https://github.com/o/repo/pull/7', state: 'MERGED', status: 'merged', checks: { state: 'fail', fail: 1 }, reviews: { 'jamie-gh': 'APPROVED', ben: 'COMMENTED' }, title: 'T' };
    await archiveCards(site, [{ key: 't/D102', closed_at: at(102), prs: [view, { repo: 'o/site', number: 1, status: null }] }]);
    const [entry] = await readArchive(site);
    assert.deepEqual(entry.item.prs, [
      { number: 7, merged_at: at(102), kept: { checks: { state: 'fail', fail: 1 }, reviews: { 'jamie-gh': 'APPROVED', ben: 'COMMENTED' } } },
      { repo: 'o/site', number: 1 },
    ], 'a PR GitHub was never read for keeps nothing');
    const card = buildBoard({ files: [{ slug: 't', itemFile: { items: [entry.item] }, agents: {} }], owner: { items: [] }, threads: {}, events: [], github: 'o/repo',
      reviewers: [{ name: 'Jamie', github: 'jamie-gh' }] }).items[0];
    assert.deepEqual([card.lane, card.pr.status, card.pr.checks.state, card.review.Jamie.state, card.otherReviews], ['done', 'merged', 'fail', 'approved', [{ github: 'ben', state: 'commented' }]]);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("an archive that can't be read stops archiving: it and the task's item file stay as they were", async () => {
  const { site, read } = siteOf(DONE_KEPT + 6);
  const file = path.join(site, 'data', 'done-archive.json');
  await archiveCards(site, [{ key: 't/D102', closed_at: at(102) }]);
  const before = fs.readFileSync(file, 'utf8');
  const pick = [{ key: 't/D101', closed_at: at(101) }];
  fs.chmodSync(file, 0o000);
  try { await assert.rejects(archiveCards(site, pick), { code: 'EACCES' }); } finally { fs.chmodSync(file, 0o644); }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.ok(read('items.json').items.some((it) => it.id === 'D101'));
  await archiveCards(site, pick);
  assert.deepEqual((await readArchive(site)).map((a) => a.key), ['t/D101', 't/D102']);
});

test('archiving one task and restoring another at once lose neither', async () => {
  const { site, read } = siteOf(DONE_KEPT + 6);
  await archiveCards(site, [{ key: 't/D102', closed_at: at(102) }]);
  await atOnce(path.join(site, 'done-archive'), [
    () => archiveCards(site, [{ key: 't/D101', closed_at: at(101) }]),
    () => appendMessage(site, 't/D102', { text: 'Reopened by a reply.' }),
  ]);
  assert.deepEqual((await readArchive(site)).map((a) => a.key), ['t/D101']);
  assert.deepEqual(read('items.json').items.filter((it) => /^D10[12]$/.test(it.id)).map((it) => it.id), ['D102']);
  assert.equal(read('done-archive-count.json').count, 1);
});

// docs/adr/2026-12-18-2103-every-task-name-on-a-page-goes-through-the-link-seam.md
test('the archive is searched by the number a title shows, and by the old id it is stored with', () => {
  const entries = [{ key: 't/D1', file: 't', closed_at: at(1), item: { id: 'D1', title: 'After O1 and D7' } }, { key: 't/D2', file: 't', closed_at: at(2), item: { id: 'D2', title: 'Other' } }];
  const built = { items: [{ key: 't/O1', ref: '#101' }], offBoard: { 't/D7': '#107' } };
  const found = (q) => archivePage(entries, new URLSearchParams({ q }), built).picked.map((a) => a.key);
  assert.deepEqual(['#101', '#107 after', 'o1', '#102'].map(found), [['t/D1'], ['t/D1'], ['t/D1'], []]);
});

test('the server archives Done cards past the newest 100 as it starts, sends the rest slim, and pages the archive in 100 at a time', async (t) => {
  const count = 2 * DONE_KEPT + 36;
  const { home, site, read } = siteOf(count);
  const write = (f, v) => fs.writeFileSync(path.join(site, 'data', f), JSON.stringify(v));
  const wave = read('items.json');
  wave.items[0].parent = `t/D${count - 5}`;
  write('items.json', wave);
  const { base, changed, settled } = await startBoard(t, { site, home });
  await settled();
  assert.equal((await readArchive(site)).length, count - DONE_KEPT - 3, 'the start archives every task past the newest 100 but the kept 3');
  // The server sees its archive's writes to the item file once it is told of them.
  changed('data/items.json');
  await settled();
  const board = await (await fetch(`${base}/api/board`)).json();
  assert.equal(board.items.filter((i) => i.lane === 'done').length, DONE_KEPT + 3, 'the board leaves the archived tasks out');
  const done = board.items.filter((i) => i.lane === 'done');
  assert.equal(board.doneArchived, count - DONE_KEPT - 3);
  assert.ok(done.every((c) => !('agents' in c) && !('created' in c)), 'Done tasks come slim');
  assert.ok(board.items.find((i) => i.key === 't/O1').created !== undefined, 'open tasks come whole');
  assert.ok(!read('items.json').items.some((it) => it.id === 'D100'));
  assert.ok(!board.items.some((i) => i.key === 'ask:a1'), 'an ask made into an archived task stays out of Todo');
  assert.equal(board.moved['ask:a1'], `t/D${count - 4}`);

  const first = await (await fetch(`${base}/api/done`)).json();
  assert.deepEqual([first.cards.length, first.cards[0].key, first.cards.at(-1).key, first.left], [DONE_KEPT, 't/D100', 't/D199', count - DONE_KEPT - 3 - DONE_KEPT]);
  assert.ok(first.cards.every((c) => c.lane === 'done' && !('agents' in c) && !('created' in c)), 'paged tasks come slim');
  assert.deepEqual([first.cards[0].title, first.cards[0].lane, first.cards[0].sortAt, first.cards[0].laneSince, first.cards[0].file], ['Done 100', 'done', at(100), at(100), 't'], 'a paged task is built as it pages in');
  const found = await (await fetch(`${base}/api/done?q=${encodeURIComponent('DONE  150')}`)).json();
  assert.deepEqual([found.cards.map((c) => c.key), found.left], [['t/D150'], 0], 'q keeps the archived tasks holding every word, any case');
  const exact = await (await fetch(`${base}/api/done?key=${encodeURIComponent('t/D150')}`)).json();
  assert.deepEqual([exact.cards.map((c) => c.key), exact.left], [['t/D150'], 0], 'key= is that one archived task');
  const none = await (await fetch(`${base}/api/done?key=${encodeURIComponent('t/D15')}`)).json();
  assert.deepEqual(none.cards, [], 'key= matches the whole key, not a part of it');
  const wide = await (await fetch(`${base}/api/done?q=done`)).json();
  assert.deepEqual([wide.cards.length, wide.cards[0].key, wide.left], [DONE_KEPT, 't/D100', count - DONE_KEPT - 3 - DONE_KEPT], 'matches page 100 at a time, newest first');
  const wideNext = await (await fetch(`${base}/api/done?q=done&before=${encodeURIComponent(`${wide.cards.at(-1).sortAt}|${wide.cards.at(-1).key}`)}`)).json();
  assert.equal(wideNext.cards[0].key, 't/D200', 'a page of matches follows the cursor');
  const last = first.cards.at(-1);
  const second = await (await fetch(`${base}/api/done?before=${encodeURIComponent(`${last.sortAt}|${last.key}`)}`)).json();
  assert.deepEqual([second.cards.map((c) => c.key), second.left], [Array.from({ length: count - 3 - 200 }, (_, n) => `t/D${200 + n}`), 0]);
  const answered = second.cards.find((c) => c.key === `t/D${count - 4}`);
  assert.equal(answered.questions?.state, 'resolved', "a paged task reads its archived questions");
  assert.ok(answered.threadCount >= 1, 'and its thread');
  assert.deepEqual(second.cards.find((c) => c.key === `t/D${count - 5}`).children.map((c) => c.key), ['t/D0'], 'a paged task links the board tasks that name it');
  assert.ok((await readArchive(site)).every((a) => !('card' in a) && a.closed_at));

  const archived = `t/D${count - 4}`;
  assert.ok((await readArchive(site)).some((a) => a.key === archived));
  const thread = await (await fetch(`${base}/api/thread?key=${encodeURIComponent(archived)}`)).json();
  assert.deepEqual(thread.map((m) => m.text), ['Make a badge', 'Question 1 · Which badge?\n→ The dot', 'Landed.'], "an archived task's thread reads whole, its ask and its answers with their questions");
});

