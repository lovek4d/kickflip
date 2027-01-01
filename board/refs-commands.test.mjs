import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, board, home, lines, question, read, site, unmarked, write } from './board-fixture.mjs';

// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md
const PR = '{"type":"pr","project":"lovek4d/kickflip","id":1478}';
const ISSUE = '{"type":"issue","project":"lovek4d/other","id":7}';
const thread = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
const refused = (r, pattern) => { assert.notEqual(r.code, 0, r.out); assert.match(r.err, pattern); };

test('a thread line keeps its refs and their placeholders, and reads written out; words that disagree with their refs are refused', async () => {
  const r = await board('thread', 'w/A1', '--site', 'orch', '--text', 'Landed in {ref1}, closing {ref2}.', '--ref', PR, '--ref', ISSUE);
  assert.equal(r.code, 0, r.err);
  const line = thread().at(-1);
  assert.equal(line.text, 'Landed in {ref1}, closing {ref2}.');
  assert.deepEqual(line.refs, [{ type: 'pr', project: 'lovek4d/kickflip', id: 1478 }, { type: 'issue', project: 'lovek4d/other', id: 7 }]);
  assert.match((await board('item', 'thread', 'w/A1', '--site', 'orch')).out, /claude: Landed in lovek4d\/kickflip#1478, closing lovek4d\/other#7\./);

  const before = thread().length;
  refused(await board('thread', 'w/A1', '--site', 'orch', '--text', 'Fixed in #12.'), /name a PR or issue bare.*pass #12 as --ref '\{"type":"pr","project":"owner\/repo","id":12\}' \("issue" for an issue\) with \{ref1\} in its place/);
  refused(await board('thread', 'w/A1', '--site', 'orch', '--text', 'See lovek4d/other#7.'), /--ref '\{"type":"pr","project":"lovek4d\/other","id":7\}'/);
  refused(await board('thread', 'w/A1', '--site', 'orch', '--text', 'See {ref2}.', '--ref', PR), /\{ref2\} has no --ref/);
  refused(await board('thread', 'w/A1', '--site', 'orch', '--text', 'See it.', '--ref', PR), /--ref 1 \(lovek4d\/kickflip#1478\) is placed nowhere/);
  refused(await board('thread', 'w/A1', '--site', 'orch', '--text', 'See {ref1}.', '--ref', '#12'), /--ref takes a JSON object/);
  refused(await board('thread', 'w/A1', '--site', 'orch', '--text', 'x {ref1}', '--who', 'Jamie', '--via', 'github', '--ref', PR), /--ref goes with your own words/);
  assert.deepEqual(thread().slice(before), [], 'a refused line writes nothing');

  // T-N keys, Linear ids, URLs and fenced code pass; a comment brought in stays as its author wrote it.
  const passes = await board('thread', 'w/A1', '--site', 'orch', '--text', 'A1 and ENG-1; https://github.com/a/b/pull/3\n```\nfix (#1496)\n```');
  assert.equal(passes.code, 0, passes.err);
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--text', 'Fixed by #12', '--who', 'Jamie', '--via', 'github')).code, 0);
});

test('a reply to an event and a notes section have each placeholder written as its link', async () => {
  assert.equal((await board('reply', 'e1', '--site', 'orch', '--text', 'See {ref1}.', '--ref', ISSUE)).code, 0);
  const replies = site('orch', 'data', 'replies');
  assert.equal(fs.readFileSync(path.join(replies, fs.readdirSync(replies).find((f) => f.startsWith('e1'))), 'utf8'), 'See [lovek4d/other#7](https://github.com/lovek4d/other/issues/7).');
  refused(await board('reply', 'e1', '--site', 'orch', '--text', 'See #7.'), /name a PR or issue bare/);

  const draft = path.join(home, 'section.md');
  write(draft, 'Found in {ref1}.');
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Read', '--file', draft, '--ref', PR)).code, 0, 'notes');
  const notes = fs.readFileSync(path.join(path.dirname(site('orch', 'board.json')), '..', '..', '..', 'waves', 'w', read(path.join(home, '.claude', 'waves', 'w', 'wave.json')).items[0].plan), 'utf8');
  assert.match(unmarked(notes), /## Read\n+Found in \[lovek4d\/kickflip#1478\]\(https:\/\/github.com\/lovek4d\/kickflip\/pull\/1478\)\./);
  write(draft, 'Found in #1478.');
  refused(await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Again', '--file', draft), /name a PR or issue bare/);
});

test('question add writes each placeholder out in the question and its context, and refuses one written bare', async () => {
  const file = path.join(home, 'q.json');
  write(file, question('q-ref', { question: 'Close {ref1}?', context: 'It duplicates {ref2}.' }));
  const r = await board('question', 'add', '--site', 'orch', '--file', file, '--ref', ISSUE, '--ref', PR);
  assert.equal(r.code, 0, r.err);
  const asked = read(site('orch', 'data', 'owner.json')).items.find((q) => q.id === 'q-ref');
  assert.equal(asked.question, 'Close lovek4d/other#7?');
  assert.equal(asked.context, 'It duplicates [lovek4d/kickflip#1478](https://github.com/lovek4d/kickflip/pull/1478).');
  write(file, question('q-bare', { options: [{ id: 'A', label: 'Keep', recommended: true, detail: 'as in #3' }, { id: 'B', label: 'Drop' }] }));
  refused(await board('question', 'add', '--site', 'orch', '--file', file), /pass #3 as --ref/);
});

test('item add, item triage and builder resume take --ref with their words, and refuse a PR or issue written bare', async () => {
  const r = await board('item', 'add', 'w', '--site', 'orch', '--title', 'feat: talk', '--parent', 'A1', '--phase', 'discussing', '--text', 'Follows {ref1}.', '--ref', PR);
  assert.equal(r.code, 0, r.err);
  const key = /added as (w\/\S+)/.exec(r.out)[1];
  const added = lines(site('orch', 'data', 'threads', `${key.replace('/', '__')}.jsonl`)).find((m) => m.refs);
  assert.deepEqual([added.text, added.refs[0].id], ['Follows {ref1}.', 1478]);
  refused(await board('item', 'add', 'w', '--site', 'orch', '--by', 'builder', '--parent', 'A1', '--ask', 'Redo #12'), /pass #12 as --ref/);
  refused(await board('item', 'triage', 'w/A1', '--site', 'orch', '--title', 'feat: x', '--phase', 'discussing', '--summary', 'Like #12'), /pass #12 as --ref/);
  refused(await board('builder', 'resume', 'w/A1', '--site', 'orch', '--text', 'Rebase on #12'), /pass #12 as --ref/);
});

test('item set --text and item add --notes take --ref: the notes get links, the readied line the long form, and a bare ref is refused', async () => {
  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items[0], { plan: 'a1.md', phase: 'staging', staged_at: '2026-11-06T10:00:00.000Z', size: 'large' });
  write(at('waves', 'w', 'wave.json'), wave);
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  refused(await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Not #12.'), /pass #12 as --ref/);
  const r = await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Not {ref1}.', '--ref', ISSUE);
  assert.equal(r.code, 0, r.err);
  assert.equal(thread().at(-1).text, 'Marked as ready · Not lovek4d/other#7.');
  assert.match(fs.readFileSync(at('waves', 'w', 'a1.md'), 'utf8'), /Not \[lovek4d\/other#7\]\(https:\/\/github.com\/lovek4d\/other\/issues\/7\)\./);

  refused(await board('item', 'add', 'w', '--site', 'orch', '--title', 'feat: b', '--parent', 'A1', '--phase', 'discussing', '--text', 'First.', '--notes', 'After #12.'), /pass #12 as --ref/);
  const draft = path.join(home, 'draft.md');
  write(draft, '# feat: c\n\nAfter {ref1}.\n');
  const added = await board('item', 'add', 'w', '--site', 'orch', '--title', 'feat: c', '--parent', 'A1', '--phase', 'discussing', '--text', 'First.', '--notes-from', draft, '--ref', PR);
  assert.equal(added.code, 0, added.err);
  const plan = read(at('waves', 'w', 'wave.json')).items.find((it) => it.title === 'feat: c').plan;
  assert.match(fs.readFileSync(at('waves', 'w', plan), 'utf8'), /After \[lovek4d\/kickflip#1478\]\(https:\/\/github.com\/lovek4d\/kickflip\/pull\/1478\)\./);
});

test('item split and slack task take --ref with their notes and refuse a bare ref', async () => {
  const draft = path.join(home, 'slice.md');
  write(draft, 'After #3.\n');
  refused(await board('item', 'split', 'w/A1', '--site', 'orch', '--into', `feat: one|${draft}`), /pass #3 as --ref/);
  refused(await board('item', 'split', 'w/A1', '--site', 'orch', '--into', `feat: one|${draft}`, '--ref', '{bad'), /--ref takes a JSON object/);

  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'slack-question', data: { text: 'Can you fix it?', from: 'owner', channel: 'C1', ts: '1.2', thread_ts: '1.0' } }) + '\n');
  refused(await board('slack', 'task', 'e2', 'w', '--site', 'orch', '--title', 'feat: fix', '--notes', 'Like #3.'), /pass #3 as --ref/);
  const r = await board('slack', 'task', 'e2', 'w', '--site', 'orch', '--title', 'feat: fix', '--notes', 'Like {ref1}.', '--ref', PR);
  assert.equal(r.code, 0, r.err);
  const plan = read(at('waves', 'w', 'wave.json')).items.find((it) => it.title === 'feat: fix').plan;
  assert.match(fs.readFileSync(at('waves', 'w', plan), 'utf8'), /Like \[lovek4d\/kickflip#1478\]\(https:\/\/github.com\/lovek4d\/kickflip\/pull\/1478\)\./);
});

test('a task named through --ref by its ticket on the board repo is related by item notes and by item add', async () => {
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.repo = 'o/r';
  wave.items.push({ id: 'B5', title: 'feat: five', ticket: '#5' });
  write(at('waves', 'w', 'wave.json'), wave);
  const TICKET = '{"type":"issue","project":"o/r","id":5}';
  const draft = path.join(home, 'section.md');
  write(draft, 'Overlaps {ref1}.');
  const r = await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Read', '--file', draft, '--ref', TICKET);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /related: w\/B5/);
  const added = await board('item', 'add', 'w', '--site', 'orch', '--title', 'feat: d', '--parent', 'A1', '--phase', 'discussing', '--text', 'First.', '--notes', 'Like {ref1}.', '--ref', TICKET);
  assert.match(added.out, /related: w\/B5/);
});
