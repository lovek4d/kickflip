// [A split's slice gets its own ticket](../docs/adr/2026-12-14-0350-a-splits-slice-gets-its-own-ticket.md): each slice of a
// ticketed task gets a ticket of its own, filed as part of its Parent's, so slices never share a branch or a PR; the
// Parent's ticket closes when its last slice does with the Close switch on (off, split-parent-done.test.mjs), and a PR found on the wrong task can come off it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addItem, setItem } from './store.mjs';
import { closeCard } from './close.mjs';
import { boardBranch } from './worktree.mjs';
import { issueEditRun, issueEdits } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

function world(t, items) {
  const home = tempDir('split-tickets-home-');
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome; });
  const site = tempDir('split-tickets-');
  const data = path.join(site, 'data');
  fs.mkdirSync(data);
  const tickets = { source: 'github' };
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't', tickets, auto_start: true, auto_close: true }));
  fs.writeFileSync(path.join(data, 'notes.md'), '# Task\n');
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ repo: 'o/r', items }));
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [] }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  const itemFile = () => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8'));
  const read = (id) => itemFile().items.find((it) => it.id === id);
  const thread = (id) => fs.readFileSync(path.join(data, 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const branch = (id) => boardBranch({ files: [{ itemFile: itemFile() }], tickets, githubLogin: 'me', title: 'Hub' }, id);
  // A gh that files issues #11 on, reads each as open and mine, and closes them.
  const gh = [];
  let next = 10;
  const run = async (cmd, argv) => {
    gh.push(argv);
    const edited = issueEditRun(argv);
    if (edited) return edited;
    if (argv[0] === 'api') return { status: 0, stdout: 'me\n' };
    if (argv[1] === 'create') return { status: 0, stdout: `https://github.com/o/r/issues/${++next}\n` };
    if (argv[1] === 'view' && argv.includes('state,assignees')) return { status: 0, stdout: JSON.stringify({ state: 'OPEN', assignees: [{ login: 'me' }] }) };
    if (argv[1] === 'view') return { status: 0, stdout: JSON.stringify({ number: Number(argv[2]), url: `https://github.com/o/r/issues/${argv[2]}`, title: 'An issue', body: '' }) };
    return { status: 0, stdout: '' };
  };
  const closed = () => issueEdits(gh).map(([, number]) => number);
  return { site, read, thread, branch, gh, run, closed };
}
const staged = () => ({ lane: 'todo', phase: 'staging', staged_at: new Date().toISOString(), plan: 'notes.md' });
const slice = (title) => ({ title, notes: 'A slice of t/A1.', parent: 't/A1', split: true, phase: 'staging', intake: true, filed: true });

test("a split's slices each get their own ticket, filed as part of the Parent's, and so their own branches", async (t) => {
  const w = world(t, [{ id: 'A1', title: 'feat(board): the whole', ...staged(), ticket: '#10', ticket_created: true }]);
  const one = (await addItem(w.site, 't', slice('feat(board): slice one'))).key;
  const two = (await addItem(w.site, 't', slice('feat(board): slice two'))).key;
  await closeCard(w.site, 't/A1', 'split', { splitInto: [one, two].join(',') }, { run: w.run });
  assert.deepEqual(w.closed(), [], "the split close keeps the Parent's ticket open while its slices are");
  for (const key of [one, two]) await setItem(w.site, key, { phase: 'ready', size: 'small', text: 'Checked the slice.' }, { run: w.run });
  const [a, b] = [one, two].map((k) => w.read(k.split('/')[1]));
  assert.deepEqual([a.ticket, b.ticket], ['#11', '#12']);
  for (const create of w.gh.filter((g) => g[1] === 'create')) assert.match(create[create.indexOf('--body') + 1], /^Part of #10\.\n\n/);
  assert.notEqual(await w.branch(a.id), await w.branch(b.id), 'each slice builds on a branch of its own');
  await closeCard(w.site, one, 'land', { text: 'Landed.' }, { run: w.run });
  assert.deepEqual(w.closed(), [11],"the Parent's ticket waits for its other slice");
  await closeCard(w.site, two, 'land', { text: 'Landed.' }, { run: w.run });
  assert.deepEqual(w.closed(), [11, 12, 10], "the last slice's close closes the Parent's ticket");
  const line = w.thread('A1').at(-1);
  assert.deepEqual([line.text, line.refs.map((r) => r.id)], ['Closed {ref1} on GitHub', [10]]);
});

test('a ticket another open task holds is refused, naming that task; a task relinks its own', async (t) => {
  const w = world(t, [
    { id: 'A1', title: 'feat(board): one', ...staged(), ticket: '#10' },
    { id: 'B1', title: 'feat(board): two', ...staged() },
    { id: 'C1', title: 'feat(board): done', lane: 'done', closed_at: new Date().toISOString(), ticket: '#20' },
  ]);
  await assert.rejects(setItem(w.site, 't/B1', { ticket: '#10' }, { run: w.run }), /#10 is t\/A1's ticket/);
  await assert.rejects(addItem(w.site, 't/D1', { title: 'feat(board): three', ticket: '#10', intake: false }, { run: w.run }), /#10 is t\/A1's ticket/);
  await setItem(w.site, 't/A1', { ticket: '#10' }, { run: w.run });
  await setItem(w.site, 't/B1', { ticket: '#20' }, { run: w.run });
  assert.equal(w.read('B1').ticket, '#20', "a closed task's ticket is free to link");
});

test('--new-ticket gives a task sharing its ticket one of its own, filed as part of the shared one', async (t) => {
  const w = world(t, [
    { id: 'A1', title: 'feat(board): one', ...staged(), ticket: '#10' },
    { id: 'B1', title: 'feat(board): two', ...staged(), ticket: '#10' },
  ]);
  await setItem(w.site, 't/B1', { newTicket: true }, { run: w.run });
  assert.equal(w.read('B1').ticket, '#11');
  assert.match(w.gh.at(-1)[w.gh.at(-1).indexOf('--body') + 1], /^Part of #10\./);
  await assert.rejects(setItem(w.site, 't/B1', { newTicket: true }, { run: w.run }), /t\/B1 already has ticket #11/);
});

test('--unpr takes a PR off a task, which goes back to Todo when nothing else holds it In Review', async (t) => {
  const at = new Date().toISOString();
  const w = world(t, [
    { id: 'A1', title: 'feat(board): one', lane: 'review', lane_at: at, prs: [{ number: 5 }] },
    { id: 'B1', title: 'feat(board): two', lane: 'review', lane_at: at, prs: [{ number: 5 }, { number: 6 }] },
  ]);
  await setItem(w.site, 't/A1', { unpr: '5' });
  assert.deepEqual([w.read('A1').prs, w.read('A1').lane, w.read('A1').phase], [[], 'todo', 'backlog'], 'a task never readied or talked about is back to Backlog');
  const moved = w.thread('A1').at(-1);
  assert.deepEqual([moved.text, moved.refs], ['Moved to Todo: PR {ref1} taken off', [{ type: 'pr', project: 'o/r', id: 5 }]]);
  await setItem(w.site, 't/B1', { unpr: '#5' });
  assert.deepEqual([w.read('B1').prs, w.read('B1').lane], [[{ number: 6 }], 'review']);
  await assert.rejects(setItem(w.site, 't/B1', { unpr: '5' }), /t\/B1 holds no PR #5/);
});
