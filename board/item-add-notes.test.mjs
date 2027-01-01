// docs/adr/2026-12-04-2300-item-add-writes-the-lead-sections-and-names-the-source-task.md: item add writes the notes of
// every task it makes in the lead sections: the title, Original task (the owner's words, or the task it came from),
// Orchestrator triage holding the notes file, and an empty Working notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { noteStamp } from './questions.mjs';
import { board, home, site, read, write, run, ticketCli, unmarked } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const items = () => read(audit('data', 'items.json')).items;
const item = (id) => items().find((i) => i.id === id);
const notesOf = (id) => fs.readFileSync(audit('data', item(id).plan), 'utf8');
const draft = (body) => {
  const file = path.join(home, `draft-${Math.random().toString(36).slice(2)}.md`);
  fs.writeFileSync(file, body);
  return file;
};
const add = (...args) => board('item', 'add', 'audit', '--site', 'audit', '--phase', 'discussing', ...(args.includes('--text') ? [] : ['--text', 'First.']), ...args);
const added = async (...args) => {
  const r = await add(...args);
  assert.deepEqual([r.code, r.err], [0, '']);
  return items().at(-1).id;
};
const TS = '2026-11-15T07:00:00Z';
const at = noteStamp(new Date(TS));
const auditAsk = (id, text) => fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id, ts: TS, kind: 'ask', data: { text } })}\n`);
const skeleton = (title, original, triage) => [
  `# ${title}`, '',
  '## Original task', ...original, '',
  '## Orchestrator triage', ...triage, '',
  '## Working notes', '',
].join('\n');

const passed = (id, kind = 'suite-passed') => fs.appendFileSync(audit('data', 'events.jsonl'), `${JSON.stringify({ id, ts: TS, kind, data: { sha: 'abc1234', night: '2026-11-15' } })}\n`);

test('item add refuses a task with no --parent, with and without --relate, in one line, and writes nothing', () => {
  const before = items().length;
  for (const flags of [[], ['--relate', 'audit/A1']]) {
    const r = run('board.mjs', ['item', 'add', 'audit', '--site', 'audit', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: loose', '--notes', 'N.', ...flags]);
    assert.equal(r.code, 1, r.out);
    assert.equal(r.err.trim(), 'name the task it came from with --parent');
  }
  assert.equal(items().length, before);
});

test('item add --from-event files a task the board reported with no parent, its notes naming the nightly run', async () => {
  passed('s1');
  const id = await added('--title', 'chore(release): ship it', '--from-event', 's1', '--notes', 'Release.');
  assert.deepEqual([item(id).parent, item(id).from_event], [undefined, 's1']);
  assert.equal(notesOf(id), skeleton('chore(release): ship it', ['From the nightly suite passing on main at abc1234 for the night of 2026-11-15'], ['Release.']));
});

test('item add --from-event refuses an unknown id, an event of another kind, and a --parent or --from-ask beside it', async () => {
  passed('s2'); passed('g1', 'overnight-triage'); auditAsk('a0', 'Ship');
  const before = items().length;
  /** @type {[string[], RegExp][]} */
  const refused = [
    [['--from-event', 'nope'], /no suite-passed event "nope"/],
    [['--from-event', 'g1'], /no suite-passed event "g1"/],
    [['--from-event', 's2', '--parent', 'audit/A1'], /--from-event files a task with no parent: drop --parent or --from-event/],
    [['--from-event', 's2', '--from-ask', 'a0', '--text', 'On it.'], /pass --from-ask or --from-event, not both/],
  ];
  for (const [flags, message] of refused) {
    const r = await add('--title', 'chore(release): ship', '--notes', 'N.', ...flags);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, message);
  }
  assert.equal(items().length, before);
});

test('item add given one task as --parent and --relate keeps it as the parent only', async () => {
  const id = await added('--title', 'feat: both', '--parent', 'audit/A1', '--relate', 'audit/A1', '--notes', 'N.');
  assert.deepEqual([item(id).parent, item(id).related], ['audit/A1', undefined]);
});

test('item add --parent writes From it, never from a related task, the notes file under Orchestrator triage with its headings one level down, and an empty Working notes', async () => {
  const source = item('A1').title;
  const second = await added('--title', 'feat: other', '--parent', 'audit/A1', '--notes', 'Other.');
  const id = await added('--title', 'feat: child', '--parent', 'audit/A1', '--relate', `audit/${second}`, '--notes-from', draft('# A draft title\n\nWhy.\n\n## Working notes\n```\n# not a heading\n```\n'));
  assert.equal(notesOf(id), skeleton('feat: child', [`From audit/A1: ${source}`], ['Why.', '', '### Working notes', '```', '# not a heading', '```']));
  // Later sections land under the board's Working notes.
  assert.equal((await board('item', 'notes', `audit/${id}`, '--site', 'audit', '--heading', 'Found', '--file', draft('It.'))).code, 0);
  assert.ok(unmarked(notesOf(id)).endsWith('## Working notes\n\n### Found\nIt.\n'), notesOf(id));
});

test('item add --notes writes the text under Orchestrator triage', async () => {
  const id = await added('--title', 'feat: short', '--parent', 'audit/A1', '--notes', 'Short note.');
  assert.equal(notesOf(id), skeleton('feat: short', [`From audit/A1: ${item('A1').title}`], ['Short note.']));
});

test("item add quotes an ask source's own Original task, and a split of a split carries the same quote", async () => {
  auditAsk('a1', 'Fix the header\n\nIt jumps');
  const asked = await added('--title', 'feat: asked', '--from-ask', 'a1', '--text', 'On it.', '--notes', 'Read.');
  const quoted = [`Asked by the owner, ${at}:`, '', '> Fix the header', '>', '> It jumps'];
  assert.equal(notesOf(asked), skeleton('feat: asked', quoted, ['Read.']), "a task an ask becomes holds the owner's words as its Original task");

  const under = quoted.map((l) => (l ? `> ${l}` : '>'));
  const related = await added('--title', 'feat: beside', '--parent', `audit/${asked}`, '--notes', 'N.');
  assert.equal(notesOf(related), skeleton('feat: beside', [`From audit/${asked}: feat: asked`, '', ...under], ['N.']));

  // A split files staged only with Auto start on.
  write(audit('board.json'), { ...read(audit('board.json')), auto_start: true });
  // Only the board stages a task; the owner's tap is stood in for here.
  const stage = (id) => {
    const file = read(audit('data', 'items.json'));
    file.items.find((i) => i.id === id).phase = 'staging';
    fs.writeFileSync(audit('data', 'items.json'), JSON.stringify(file));
  };
  const split = async (parent, title) => {
    stage(parent);
    const r = await board('item', 'add', 'audit', '--site', 'audit', '--phase', 'staging', '--parent', `audit/${parent}`, '--split', '--title', title, '--notes', 'Slice.');
    assert.deepEqual([r.code, r.err], [0, '']);
    return items().at(-1).id;
  };
  const first = await split(asked, 'feat: slice');
  assert.equal(notesOf(first), skeleton('feat: slice', [`Split from audit/${asked}: feat: asked`, '', ...under], ['Slice.']));
  const deeper = await split(first, 'feat: sliver');
  assert.equal(notesOf(deeper), skeleton('feat: sliver', [`Split from audit/${first}: feat: slice`, '', ...under], ['Slice.']));
});

test("an imported ticket needs no source on an empty board: its Original task is the ticket's link, title and body, which a task filed from it carries", async (t) => {
  const { saveBoardSettings, world, cli, ghAnswers, err } = await ticketCli(t);
  write(audit('data', 'items.json'), { ...read(audit('data', 'items.json')), repo: 'o/r', items: [] });
  await saveBoardSettings(audit(), { tickets: { source: 'github' } });
  ghAnswers.words = { title: 'Crash on start', body: 'It crashes.\r\n\r\n## Steps\r\nOpen it.\r\n' };
  const add = (...args) => cli('item', 'add', '--phase', 'discussing', '--text', 'First.', ...args);
  assert.equal(await add('audit/GH-41', '--title', 'fix: crash', '--notes', 'Read.'), 0, err.join('\n'));
  const words = ['Ticket #41, https://github.com/o/r/issues/41:', '', '> Crash on start', '>', '> It crashes.', '>', '> ## Steps', '> Open it.'];
  assert.equal(notesOf('GH-41'), skeleton('fix: crash', words, ['Read.']));
  assert.equal(await add('audit', '--title', 'feat: beside', '--parent', 'audit/GH-41', '--notes', 'N.'), 0, err.join('\n'));
  assert.equal(notesOf(items().at(-1).id), skeleton('feat: beside', ['From audit/GH-41: fix: crash', '', ...words.map((l) => (l ? `> ${l}` : '>'))], ['N.']));

  await saveBoardSettings(audit(), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } });
  world.issues['ENG-61'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null, title: 'Slow list', description: null };
  assert.equal(await add('audit', '--title', 'fix: slow list', '--ticket', 'ENG-61', '--notes', 'N.'), 0, err.join('\n'));
  assert.equal(notesOf('ENG-61'), skeleton('fix: slow list', ['Ticket ENG-61, https://linear.app/acme/issue/ENG-61:', '', '> Slow list'], ['N.']));
});

test('a source that came from no ask has nothing quoted under it, and a task filed from an ask needs no source', async () => {
  const plain = await added('--title', 'feat: plain', '--parent', 'audit/A1', '--notes', 'N.');
  const next = await added('--title', 'feat: next', '--parent', `audit/${plain}`, '--notes', 'N.');
  assert.equal(notesOf(next), skeleton('feat: next', [`From audit/${plain}: feat: plain`], ['N.']));
  auditAsk('a2', 'Cache it');
  const r = await add('--title', 'feat: cache', '--from-ask', 'a2', '--text', 'On it.');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal(notesOf(items().at(-1).id), `# feat: cache\n\n## Original task\nAsked by the owner, ${at}:\n\n> Cache it\n\n## Orchestrator triage\n\n## Working notes\n`);
});
