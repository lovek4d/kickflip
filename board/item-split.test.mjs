// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: item split files a whole split in one call, so a
// split is never a script of item adds and an item set.
// [A split only splits, and each switch does its own half](../docs/adr/2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md):
// Auto start stages the parts, Auto close closes the original, and each one off leaves that tap to the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { splitItem } from './store.mjs';
import { shownCard } from './cards.mjs';
import { closeCard } from './close.mjs';
import { ITEM_COMMANDS } from './item-commands.mjs';
import { intoParts } from './bin/board.mjs';
import { issueEdit, issueEditRun } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

/** @param {any} t @param {{board?: object, phase?: string, whole?: object}} [setup] whole: more of A1, the original */
function world(t, { board = { auto_start: true, auto_close: true }, phase = 'staging', whole = {} } = {}) {
  const home = tempDir('item-split-home-');
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome; });
  const site = tempDir('item-split-');
  const data = path.join(site, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't', ...board }));
  fs.writeFileSync(path.join(data, 'notes.md'), '# Task\n');
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items: [
    { id: 'A1', title: 'feat(board): the whole', lane: 'todo', phase, staged_at: new Date().toISOString(), plan: 'notes.md', gates: { prototype: 'no' }, ...whole },
    { id: 'W1', title: 'feat(board): waits on the whole', lane: 'todo', phase: 'discussing', plan: 'notes.md', deps: ['A1'] },
  ] }));
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [] }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  const drafts = tempDir('item-split-drafts-');
  const draft = (name, text) => { const file = path.join(drafts, name); fs.writeFileSync(file, text); return file; };
  const items = () => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items;
  const read = (id) => items().find((it) => it.id === id);
  const thread = (id) => fs.readFileSync(path.join(data, 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { site, read, items, draft, thread };
}

// A split of A1, which has a ticket, into two parts, with a gh that keeps the issues it closes.
/** @param {any} t @param {{board?: object, phase?: string, whole?: object}} [setup] */
async function splitTwo(t, { board, phase, whole } = {}) {
  const w = world(t, { phase, board: { tickets: { source: 'github' }, ...board }, whole: { ticket: '#10', ticket_created: true, ...whole } });
  const closed = [];
  const run = async (cmd, argv) => {
    const edit = issueEdit(argv);
    if (edit?.[0] === 'close') closed.push(edit.slice(1));
    if (argv[1] === 'view') return { status: 0, stdout: JSON.stringify({ state: closed.some(([n]) => String(n) === argv[2]) ? 'CLOSED' : 'OPEN', assignees: [{ login: 'me' }] }) };
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'me\n' : '' };
  };
  const into = [{ title: 'feat(board): one', notesFrom: w.draft('a.md', 'One.') }, { title: 'feat(board): two', notesFrom: w.draft('b.md', 'Two.') }];
  const result = await splitItem(w.site, 't/A1', { into }, { run });
  const ids = result.keys.map((k) => k.split('/')[1]);
  return {
    ...w, result, ids, closed, into,
    finishParts: async () => { for (const id of ids) await closeCard(w.site, `t/${id}`, 'land', { text: 'Landed.' }, { run }); },
    // The owner's Done, as recordOwnerTap closes it, with this gh.
    tapDone: () => closeCard(w.site, 't/A1', 'tap', { text: 'Marked done', who: 'love', command: 'done' }, { run }),
  };
}

for (const start of [true, false]) for (const close of [true, false]) {
  test(`with Auto start ${start ? 'on' : 'off'} and Auto close ${close ? 'on' : 'off'}, the parts ${start ? 'are staged' : 'offer Start'} and the original ${close ? 'closes' : 'offers Done'}`, async (t) => {
    const w = await splitTwo(t, { board: { auto_start: start, auto_close: close } });
    for (const id of w.ids) {
      assert.deepEqual([w.read(id).phase, w.read(id).parent], [start ? 'staging' : 'backlog', 't/A1']);
      assert.equal((await shownCard(w.site, `t/${id}`)).action?.kind === 'implement', !start);
    }
    assert.deepEqual(w.read('W1').deps, w.ids, 'a task that waited on the original waits on its parts');
    assert.deepEqual([w.closed, w.result.closed], [[], close], "the split leaves the original's ticket open");
    if (close) {
      assert.equal(w.read('A1').lane, 'done');
      assert.ok(w.thread('A1').some((m) => m.line === 'switch-closed'), 'its thread names the switch');
      await w.finishParts();
      return assert.deepEqual(w.closed, [[10, 'COMPLETED']], 'its ticket closes with its last part');
    }
    const { lane, phase, staged_at } = w.read('A1');
    assert.deepEqual([lane, phase, staged_at, (await shownCard(w.site, 't/A1')).action?.kind], ['todo', 'backlog', undefined, 'close'], 'it leaves staging, so nothing builds it');
    await w.finishParts();
    assert.deepEqual([w.closed, w.read('A1').lane], [[], 'todo'], "its parts' closes move neither it nor its ticket");
    await w.tapDone();
    assert.deepEqual([w.closed, w.read('A1').lane], [[[10, 'COMPLETED']], 'done']);
  });
}

test('with Auto start on, the parts of an original that was never staged are staged too', async (t) => {
  const w = await splitTwo(t, { board: { auto_start: true }, phase: 'discussing' });
  assert.deepEqual(w.ids.map((id) => w.read(id).phase), ['staging', 'staging']);
});

test('a split into one part leaves the original open with Auto close off', async (t) => {
  const w = world(t, { board: {} });
  const { closed } = await splitItem(w.site, 't/A1', { into: [{ title: 'feat(board): one', notesFrom: w.draft('a.md', 'One.') }] });
  assert.deepEqual([closed, w.read('A1').lane, w.read('A1').waits_on_owner.on], [false, 'todo', 'close']);
});

test('with Auto close on, an original that switch may not close, one waiting on an owner step, offers Done', async (t) => {
  const w = await splitTwo(t, { board: { auto_close: true }, whole: { owner_step: 'Try it on your phone' } });
  assert.deepEqual([w.result.closed, w.read('A1').lane, w.read('A1').waits_on_owner.on], [false, 'todo', 'close']);
});

test('a second split is refused while a part of the first is open', async (t) => {
  const w = await splitTwo(t);
  const before = w.items().length;
  await assert.rejects(splitItem(w.site, 't/A1', { into: w.into }), /t\/A1 is already split into/);
  assert.equal(w.items().length, before, 'nothing filed');
  await w.finishParts();
  assert.equal((await splitItem(w.site, 't/A1', { into: w.into })).keys.length, 2, 'once they are done it splits again');
});

test("a pulled original's issue closes as completed on the owner's Done, not as won't do", async (t) => {
  const w = await splitTwo(t, { whole: { ticket_created: undefined, ticket_pulled: true } });
  await w.tapDone();
  assert.deepEqual(w.closed, [[10, 'COMPLETED']]);
});

test("item split's last line says how the original ended: closed, or open for a reply with the parts' names", async () => {
  const said = (closed) => ITEM_COMMANDS['item split'].said('', ['t/A1'], {}, { keys: ['t/T-1', 't/T-2'], names: 'T-1, T-2', closed });
  assert.equal(await said(true), 't/A1 split into t/T-1, t/T-2 and closed as Done');
  assert.match(await said(false), /^t\/A1 split into t\/T-1, t\/T-2\. It stays open and offers Done.*thread t\/A1 --text "<.*T-1, T-2.*>" --close$/);
});

test('item split files each slice staged under its Parent, chains them, and closes the Parent into them', async (t) => {
  const w = world(t);
  const into = [{ title: 'feat(board): slice one', notesFrom: w.draft('a.md', 'Slice one.\n') }, { title: 'feat(board): slice two', notesFrom: w.draft('b.md', 'Slice two.\n') }];
  const { keys } = await splitItem(w.site, 't/A1', { into, chain: true });
  assert.equal(keys.length, 2);
  const [one, two] = keys.map((k) => w.read(k.split('/')[1]));
  assert.deepEqual([one.title, one.phase, one.parent, one.gates], ['feat(board): slice one', 'staging', 't/A1', { prototype: 'no' }]);
  assert.deepEqual([two.phase, two.parent, two.deps], ['staging', 't/A1', [one.id]]);
  assert.equal(one.deps, undefined, 'the first slice waits on nothing');
  assert.equal(w.read('A1').lane, 'done');
  assert.deepEqual(w.read('W1').deps, [one.id, two.id], 'a task waiting on the Parent waits on its slices');
});

test('without --chain the slices wait on nothing; with both switches off they are Backlog tasks with their notes, and no ask is filed', async (t) => {
  const w = world(t, { board: {} });
  const { keys } = await splitItem(w.site, 't/A1', { into: [{ title: 'feat(board): one', notesFrom: w.draft('a.md', 'One.') }, { title: 'feat(board): two', notesFrom: w.draft('b.md', 'Two.') }] });
  const cards = keys.map((k) => w.read(k.split('/')[1]));
  assert.deepEqual(cards.map((c) => [c.phase, c.parent, c.deps]), [['backlog', 't/A1', undefined], ['backlog', 't/A1', undefined]], 'each in Todo under its Parent');
  assert.deepEqual(cards.map((c) => [c.from_ask, /One\.|Two\./.exec(fs.readFileSync(path.join(w.site, 'data', c.plan), 'utf8'))?.[0]]), [[undefined, 'One.'], [undefined, 'Two.']]);
  assert.doesNotMatch(fs.readFileSync(path.join(w.site, 'data', 'events.jsonl'), 'utf8'), /"kind":"ask"/);
  assert.equal(w.read('A1').lane, 'todo');
});

test('item split checks every slice before it files any', async (t) => {
  const w = world(t);
  const before = w.items().length;
  await assert.rejects(splitItem(w.site, 't/A1', { into: [{ title: 'feat(board): one', notesFrom: w.draft('a.md', 'One.') }, { title: 'feat(board): two', notesFrom: path.join(path.dirname(w.draft('x.md', '')), 'missing.md') }] }), /missing\.md/);
  await assert.rejects(splitItem(w.site, 't/A1', { into: [{ title: ' ', notesFrom: w.draft('a.md', 'One.') }] }), /a title/);
  await assert.rejects(splitItem(w.site, 't/A1', { into: [] }), /--into/);
  assert.equal(w.items().length, before, 'nothing filed');
  assert.equal(w.read('A1').lane, 'todo');
});

// Splits A1 into a good slice then last, which the split must refuse as told, filing neither and leaving A1 open.
async function refusesWhole(w, last, refusal, { chain = false } = {}) {
  const before = w.items().length;
  const into = [{ title: 'feat(board): one', notesFrom: w.draft('a.md', 'One.') }, { title: 'feat(board): two', notesFrom: w.draft('b.md', 'Two.'), ...last }];
  await assert.rejects(splitItem(w.site, 't/A1', { into, chain }), refusal);
  assert.equal(w.items().length, before, 'nothing filed');
  assert.equal(w.read('A1').lane, 'todo');
  assert.equal(fs.readFileSync(path.join(w.site, 'data', 'events.jsonl'), 'utf8'), '', 'no ask filed');
}

test('a staged split whose last slice has a title no card takes files no slice', async (t) => {
  await refusesWhole(world(t), { title: 'two' }, /--title "two"/);
});

for (const [path_, board] of /** @type {[string, object][]} */ ([['staged', { auto_start: true }], ['ask', {}]])) {
  test(`${path_} split: a slice naming a task it has no link with is related to it`, async (t) => {
    const w = world(t, { board });
    const { keys } = await splitItem(w.site, 't/A1', { into: [{ title: 'feat(board): one', notesFrom: w.draft('c.md', 'After t/W1.') }] });
    assert.deepEqual(w.read(keys[0].split('/')[1]).related, ['t/W1']);
  });

  test(`${path_} split: a slice naming the key another slice is about to take files no slice`, async (t) => {
    const w = world(t, { board });
    await refusesWhole(w, { notesFrom: w.draft('c.md', 'After T-1.') }, /T-1 doesn't exist yet/);
  });
}

test('a Parent the split can\'t close files no slice: an open question, or already Done', async (t) => {
  const asking = world(t);
  fs.writeFileSync(path.join(asking.site, 'data', 'owner.json'), JSON.stringify({ topics: [], items: [{ id: 'q1', topic: 'item:t/A1', question: 'Which?' }] }));
  await refusesWhole(asking, {}, /open question q1/);

  const done = world(t);
  const file = path.join(done.site, 'data', 'items.json');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  stored.items[0].lane = 'done';
  fs.writeFileSync(file, JSON.stringify(stored));
  const before = done.items().length;
  await assert.rejects(splitItem(done.site, 't/A1', { into: [{ title: 'feat(board): one', notesFrom: done.draft('a.md', 'One.') }] }), /already Done/);
  assert.equal(done.items().length, before, 'nothing filed');
});

test('--into reads "<title>|<notes file>", the notes file after the last bar', () => {
  assert.deepEqual(intoParts(['feat(board): one | two|/tmp/a.md', 'fix: x|b.md']), [{ title: 'feat(board): one | two', notesFrom: '/tmp/a.md' }, { title: 'fix: x', notesFrom: 'b.md' }]);
  assert.throws(() => intoParts(['no bar here']), /--into takes "<title>\|<notes file>"/);
});

// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md
test("the slices' notes place one --ref set between them, each written as its link, and a bare ref files nothing", async (t) => {
  const w = world(t);
  const PR = { type: 'pr', project: 'o/r', id: 3 };
  const ISSUE = { type: 'issue', project: 'o/other', id: 9 };
  const into = [{ title: 'feat(board): one', notesFrom: w.draft('a.md', 'After {ref1}.\n') }, { title: 'feat(board): two', notesFrom: w.draft('b.md', 'Closes {ref2}.\n') }];
  const before = w.items().length;
  await assert.rejects(splitItem(w.site, 't/A1', { into, refs: [PR] }), /\{ref2\} has no --ref/);
  await assert.rejects(splitItem(w.site, 't/A1', { into: [{ title: 'feat(board): one', notesFrom: w.draft('c.md', 'After #3.\n') }] }), /pass #3 as --ref/);
  assert.equal(w.items().length, before, 'nothing filed');
  const { keys } = await splitItem(w.site, 't/A1', { into, refs: [PR, ISSUE] });
  const notes = keys.map((k) => fs.readFileSync(path.join(w.site, 'data', w.read(k.split('/')[1]).plan), 'utf8'));
  assert.match(notes[0], /After \[o\/r#3\]\(https:\/\/github.com\/o\/r\/pull\/3\)\./);
  assert.match(notes[1], /Closes \[o\/other#9\]\(https:\/\/github.com\/o\/other\/issues\/9\)\./);
});
