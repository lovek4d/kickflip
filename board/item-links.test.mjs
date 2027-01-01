// docs/adr/2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md: a task carries the links the
// card shows (Parent, Related to, Blocked by, Blocks), one flag each; one the orchestrator files names where it came
// from, and the board relates it to every task its words name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { site, home, lines, read, write, board, run } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';

const items = () => read(site('audit', 'data', 'items.json')).items;
const item = (id) => items().find((it) => it.id === id);
const thread = (id) => (fs.existsSync(site('audit', 'data', 'threads', `audit__${id}.jsonl`)) ? lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)) : []);
const named = (id, command, other) => thread(id).some((m) => m.command === command && m.card === other);
const asks = () => eventLog(site('audit')).filter((e) => e.kind === 'ask');
const ask = (...args) => board('item', 'add', 'audit', '--site', 'audit', '--by', 'builder', '--ask', ...args);
const own = (...args) => board('item', 'add', 'audit', '--site', 'audit', '--title', 'feat: mine', '--phase', 'discussing', '--text', 'First.', ...args);
const card = (id, extra = {}) => {
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), items: [...read(file).items, { id, title: `feat: ${id}`, lane: 'todo', phase: 'backlog', ...extra }] });
};
const born = () => items().find((it) => it.from_ask === asks().at(-1).id);

test('item add --ask takes the four links the card shows: --parent, --relate, --blocked-by and --blocks', async () => {
  card('T-2'); card('T-3');
  const r = await ask('Cache the board config', '--parent', 'A1', '--relate', 'T-2', '--blocked-by', 'T-2', '--blocks', 'T-3');
  assert.equal(r.code, 0, r.err);
  const t = born();
  assert.deepEqual([t.parent, t.related, t.deps], ['audit/A1', ['audit/T-2'], ['T-2']]);
  assert.ok(item('T-3').deps.includes(t.id));
  // A task filed with a Parent is born from it: Created from in its thread, Created ticket in the Parent's.
  assert.ok(named(t.id, 'created-from', 'audit/A1') && named('A1', 'created', `audit/${t.id}`));
  assert.ok(named(t.id, 'blocked-by', 'audit/T-2') && named(t.id, 'unblocks', 'audit/T-3'));
});

test('item add --parent --split copies the Parent\'s gates; --split goes only with --parent', async () => {
  card('G1', { gates: { prototype: 'no' } });
  assert.equal((await own('--notes', 'Its header.', '--parent', 'G1', '--split')).code, 0);
  assert.deepEqual([items().at(-1).parent, items().at(-1).gates], ['audit/G1', { prototype: 'no' }]);
  const lone = await own('--notes', 'Its footer.', '--relate', 'G1', '--split');
  assert.notEqual(lone.code, 0);
  assert.match(lone.err, /--split copies the Parent's gates, so it goes with --parent <the task split>/);
});

test('a task the orchestrator files names the task it came from: only --parent files it, in its phase', async () => {
  const before = items().length;
  // --relate, --blocked-by and --blocks link or order it; they don't say where it came from.
  for (const flags of [[], ['--relate', 'A1'], ['--blocked-by', 'A1']]) {
    const r = await own('--notes', 'Notes.', ...flags);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /name the task it came from with --parent/);
  }
  assert.deepEqual([asks().length, items().length], [0, before]);
  assert.equal((await own('--notes', 'Notes.', '--parent', 'A1')).code, 0);
  assert.deepEqual([items().at(-1).phase, items().at(-1).from_ask, items().at(-1).parent], ['backlog', undefined, 'audit/A1']);
});

test("the owner's own tasks need no link: an ask through New, its --from-ask filing, and an imported ticket", async () => {
  const events = site('audit', 'data', 'events.jsonl');
  fs.appendFileSync(events, JSON.stringify({ id: 'o1', ts: '2026-11-16T09:00:00Z', kind: 'ask', data: { text: 'Fix the header' } }) + '\n');
  const filed = await board('item', 'add', 'audit/T-7', '--site', 'audit', '--title', 'fix: the header', '--phase', 'discussing', '--from-ask', 'o1', '--text', 'On it');
  assert.equal(filed.code, 0, filed.err);
  const imported = await board('item', 'add', 'audit/T-8', '--site', 'audit', '--title', 'feat: imported', '--phase', 'discussing', '--text', 'First.', '--ticket', 'T-8', '--notes', 'N.');
  assert.doesNotMatch(imported.err, /name the task it came from/);
});

test('item add and item add --ask relate each task their words name that they have no link with, and say so', async () => {
  card('T-2'); card('T-3', { ticket: '#43' }); card('T-5');
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), repo: 'o/audit' });
  const r = await ask('Like T-2 and {ref1}, cache the config', '--parent', 'A1', '--ref', '{"type":"issue","project":"o/audit","id":43}');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /related: audit\/T-2\nrelated: audit\/T-3/);
  assert.deepEqual([born().parent, born().related], ['audit/A1', ['audit/T-2', 'audit/T-3']]);
  assert.ok(named(born().id, 'related', 'audit/T-2'));

  const notes = path.join(home, 'draft.md');
  fs.writeFileSync(notes, '# feat: mine\n\nFound while building ENG-1, after T-2 and under A1.\n');
  const mine = await board('item', 'add', 'audit', '--site', 'audit', '--title', 'feat: mine, like T-5', '--phase', 'discussing', '--text', 'First.', '--notes-from', notes, '--parent', 'A1', '--blocked-by', 'T-2');
  assert.equal(mine.code, 0, mine.err);
  const t = items().at(-1);
  assert.deepEqual([t.parent, t.deps, t.related], ['audit/A1', ['T-2'], ['audit/ENG-1', 'audit/T-5']]);
  assert.match(mine.out, /related: audit\/ENG-1\nrelated: audit\/T-5/);
  assert.ok(named(t.id, 'related', 'audit/ENG-1') && named('ENG-1', 'related', `audit/${t.id}`));
});

test('a name in quotes or code names no task, and a linked one is not listed', async () => {
  card('T-2'); card('T-3'); card('T-4'); card('T-5');
  process.env.HOME = home;
  const { unlinkedNames } = await import('./cards.mjs');
  const words = 'Like T-2.\n"see T-3", “and T-3”, `T-4`\n```\nT-5\n```\nT-2 again';
  assert.deepEqual(await unlinkedNames(site('audit'), words, new Set()), ['audit/T-2']);
  assert.deepEqual(await unlinkedNames(site('audit'), words, new Set(['audit/T-2'])), []);
});

test('item notes on a task links the tasks a new section names as Related, with a line in both threads', async () => {
  card('T-2'); card('T-3'); card('T-4', { parent: 'A1' });
  const draft = path.join(home, 'more.md');
  fs.writeFileSync(draft, 'Overlaps T-2 and its child T-4; "see T-3" is the owner\'s.\n');
  const r = await board('item', 'notes', 'audit/A1', '--site', 'audit', '--heading', 'Found', '--file', draft);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /related: audit\/T-2/);
  assert.deepEqual(item('A1').related, ['audit/T-2']);
  assert.ok(named('A1', 'related', 'audit/T-2') && named('T-2', 'related', 'audit/A1'));
  assert.ok(!named('A1', 'related', 'audit/T-4'), 'its child is linked already');
});

test('item notes on the overnight triage\'s task link nothing, however many tasks they name', async () => {
  card('T-2'); card('T-3');
  const ask = (id, by) => fs.appendFileSync(site('audit', 'data', 'events.jsonl'), JSON.stringify({ id, ts: '2026-11-16T09:00:00Z', kind: 'ask', data: { text: `chore(board): ${by}`, asked: { by, date: '2026-11-16' } } }) + '\n');
  ask('n1', 'triage'); ask('n2', 'nightly');
  process.env.HOME = home;
  const { fileAsk } = await import('./store.mjs');
  const triage = (await fileAsk(site('audit'), 'n1')).split('/')[1];
  const other = (await fileAsk(site('audit'), 'n2')).split('/')[1];
  assert.equal(item(triage).triage, true);
  assert.equal(item(other).triage, undefined);
  const draft = path.join(home, 'night.md');
  fs.writeFileSync(draft, 'Touched T-2 and T-3.\n');
  for (const id of [triage, other]) assert.equal((await board('item', 'notes', `audit/${id}`, '--site', 'audit', '--heading', 'Night', '--file', draft)).code, 0);
  assert.deepEqual([item(triage).related, item(other).related], [undefined, ['audit/T-2', 'audit/T-3']]);
  assert.ok(!named('T-2', 'related', `audit/${triage}`) && !named('T-3', 'related', `audit/${triage}`));
  assert.ok(named('T-2', 'related', `audit/${other}`) && named('T-3', 'related', `audit/${other}`));
});

test('item set and item triage take --blocked-by, and triage --parent with --split; the old flags are refused naming the new', async () => {
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--blocked-by', 'ENG-1')).code, 0);
  assert.deepEqual(item('A1').deps, ['ENG-1']);
  card('G1', { gates: { prototype: 'no' } });
  fs.appendFileSync(site('audit', 'data', 'events.jsonl'), JSON.stringify({ id: 'a1', ts: '2026-11-16T09:00:00Z', kind: 'ask', data: { text: 'Split the header' } }) + '\n');
  process.env.HOME = home;
  const key = await (await import('./store.mjs')).fileAsk(site('audit'), 'a1');
  const t = await board('item', 'triage', key, '--site', 'audit', '--title', 'feat(board): the header half', '--phase', 'discussing', '--parent', 'G1', '--split', '--blocked-by', 'A1');
  assert.equal(t.code, 0, t.err);
  assert.deepEqual([item(key.split('/')[1]).parent, item(key.split('/')[1]).gates, item(key.split('/')[1]).deps], ['audit/G1', { prototype: 'no' }, ['A1']]);
  for (const [args, said] of [
    [['item', 'set', 'audit/A1', '--from', 'A1'], /--from is now --parent/],
    [['item', 'add', 'audit', '--ask', 'x', '--split-of', 'A1'], /--split-of is now --parent <task> --split/],
    [['item', 'add', 'audit', '--ask', 'x', '--after', 'A1'], /--after is now --blocked-by/],
    [['item', 'add', 'audit', '--ask', 'x', '--before', 'A1'], /--before is now --blocks/],
    [['item', 'set', 'audit/A1', '--deps', 'A1'], /--deps is now --blocked-by/],
  ]) {
    const r = run('board.mjs', ['--site', 'audit', ...args]);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.match(r.err, said);
  }
});
