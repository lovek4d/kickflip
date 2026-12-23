// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md):
// a board write made from what other files hold writes nothing while one of them can't be read, and does its work on the
// next try.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addItem, archiveCount, issueClosedUpstream, setItem } from './cards.mjs';
import { fileAsks, moveAsk } from './asks.mjs';
import { linkedWith, linksOf } from './task-links.mjs';
import { handSlackThread } from './slack-handed.mjs';
import { wavesDir } from './files.mjs';
import { sharedOpen } from './shared-ticket.mjs';
import { closeSplitTicket } from './task-ticket.mjs';
import { runTicketRetries } from '../hub/ticket-retry.mjs';
import { issueEdit, issueEditRun } from '../shared/fake-gh.mjs';
import { eventLog, unreadable } from '../shared/test-helpers.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const jsonl = (list) => list.map((e) => `${JSON.stringify(e)}\n`).join('');
// Boards {route: {items, …board.json}} in the hub's manifest, each over its own item file. → route → its paths
function boards(all) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const dir = (route) => path.join(home, '.claude', 'kickflip', 'sites', route);
  const sites = {};
  for (const [route, { items = [], ...cfg }] of Object.entries(all)) {
    write(path.join(dir(route), 'board.json'), { title: route, items: 'data/items.json', slug: route, ...cfg });
    write(path.join(dir(route), 'data', 'items.json'), { repo: 'o/r', items });
    sites[route] = { dir: dir(route), port: 1, cmd: ['node', '/x/board/server.mjs'] };
  }
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites });
  return (route) => ({ site: dir(route), data: (...p) => path.join(dir(route), 'data', ...p), items: () => read(path.join(dir(route), 'data', 'items.json')).items });
}
const ask = (id, text = 'Fix the export') => ({ id, ts: '2026-12-01T10:00:00.000Z', kind: 'ask', data: { text } });
const unread = (name) => new RegExp(`${name.replaceAll('.', '\\.')} can't be read, so .*: EACCES`);

test('asks are filed only once every file that says which have a task can be read', async () => {
  const one = boards({ one: { items: [{ id: 'T-1', title: 'feat: here', lane: 'todo', from_ask: 'a1' }] } })('one');
  write(one.data('events.jsonl'), jsonl([ask('a1'), ask('a2'), ask('a3', 'Rename it')]));
  write(one.data('ask-links.json'), { links: { a2: 'one/T-1' } });
  for (const file of ['ask-links.json', 'items.json']) {
    await unreadable(one.data(file), () => assert.rejects(fileAsks(one.site), unread(file)));
    assert.deepEqual(one.items().map((it) => it.from_ask), ['a1'], file);
  }
  assert.equal((await fileAsks(one.site)).length, 1);
  assert.deepEqual(one.items().map((it) => it.from_ask), ['a1', 'a3']);
});

test("an ask moves to another board only once what became of it here can be read", async () => {
  const at = boards({ one: {}, two: {} });
  const [one, two] = [at('one'), at('two')];
  write(one.data('events.jsonl'), jsonl([ask('a1')]));
  write(one.data('ask-links.json'), { links: {} });
  for (const file of ['events.jsonl', 'ask-links.json', 'items.json']) {
    await unreadable(one.data(file), () => assert.rejects(moveAsk(one.site, 'a1', 'two'), unread(file)));
    assert.deepEqual(eventLog(two.site), [], file);
  }
  await moveAsk(one.site, 'a1', 'two');
  assert.deepEqual(eventLog(two.site).map((e) => [e.kind, e.data.text]), [['ask', 'Fix the export']]);
});

test("a task's links aren't given, and no Unrelated line is posted, while an item file that may store one can't be read", async () => {
  const one = boards({ one: { items: 'waves' } })('one');
  write(path.join(one.site, 'board.json'), { title: 'one', items: 'waves' });
  const wave = (name) => path.join(wavesDir(), name, 'wave.json');
  write(wave('a'), { items: [{ id: 'A1', title: 'feat: a', lane: 'todo', phase: 'backlog' }, { id: 'A2', title: 'feat: a2', lane: 'todo', phase: 'backlog' }] });
  write(wave('b'), { items: [{ id: 'B1', title: 'feat: b', lane: 'todo', phase: 'backlog', related: ['a/A1'] }] });
  await unreadable(wave('b'), async () => {
    await assert.rejects(linksOf(one.site, 'a/A1'), unread('wave.json'));
    await assert.rejects(linkedWith(one.site, 'a/A1'), unread('wave.json'));
    await assert.rejects(setItem(one.site, 'a/A1', { relate: 'a/A2' }), unread('wave.json'));
  });
  assert.equal(fs.existsSync(one.data('threads')), false, 'no line in any thread');
  await setItem(one.site, 'a/A1', { relate: 'a/A2' });
  assert.deepEqual([...(await linksOf(one.site, 'a/A1')).related].sort(), ['a/A2', 'b/B1']);
  assert.deepEqual(fs.readFileSync(one.data('threads', 'a__A1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).command), ['related']);
});

test("the archive's count is kept only once the archive can be read", async () => {
  const one = boards({ one: {} })('one');
  write(one.data('done-archive.json'), { cards: [{ key: 'one/T-1', item: { id: 'T-1' } }] });
  await unreadable(one.data('done-archive.json'), () => assert.rejects(archiveCount(one.site), unread('done-archive.json')));
  assert.equal(fs.existsSync(one.data('done-archive-count.json')), false);
  assert.equal(await archiveCount(one.site), 1);
});

test("an issue closed on GitHub closes its task only once its builders' records can be read", async () => {
  const one = boards({ one: { items: [{ id: 'T-1', title: 'feat: one', ticket: '#4', lane: 'todo', phase: 'ready' }], tickets: { source: 'github' } } })('one');
  write(one.data('agents', 'T-1.json'), { name: 'main', kind: 'claude', started: '2026-12-01T10:00:00.000Z' });
  await unreadable(one.data('agents'), () => assert.rejects(issueClosedUpstream(one.site, 'one/T-1', '#4'), unread('agents')));
  await unreadable(one.data('agents', 'T-1.json'), () => assert.rejects(issueClosedUpstream(one.site, 'one/T-1', '#4'), unread('T-1.json')));
  assert.equal(one.items()[0].lane, 'todo', "its builder may be at work, so it isn't closed");
  assert.equal(await issueClosedUpstream(one.site, 'one/T-1', '#4'), 'noted');
});

test("a shared ticket isn't read as nobody else's while another board's tasks can't be read", async () => {
  const task = (id) => ({ id, title: `feat: ${id}`, ticket: '#9', lane: 'progress' });
  const tickets = { source: 'github' };
  const at = boards({ one: { items: [task('T-1')], tickets }, two: { items: [task('T-2')], tickets } });
  const one = at('one');
  const shared = () => sharedOpen(one.site, { file: one.data('items.json'), id: 'T-1' }, '#9', 'o/r');
  await unreadable(at('two').data('items.json'), () => assert.rejects(shared(), unread('items.json')));
  assert.equal(await shared(), true);
});

test("a split task's ticket stays open while its slices can't all be read", async () => {
  const done = { lane: 'done', closed_at: '2026-12-01T10:00:00.000Z' };
  const last = { id: 'S1', title: 'feat: slice', split: true, parent: 'a/A1', ...done };
  const one = boards({ one: {} })('one');
  write(path.join(one.site, 'board.json'), { title: 'one', items: 'waves', tickets: { source: 'github' }, auto_close: true });
  const wave = (name) => path.join(wavesDir(), name, 'wave.json');
  write(wave('a'), { repo: 'o/r', items: [{ id: 'A1', title: 'feat: whole', ticket: '#10', ...done }, last] });
  write(wave('b'), { repo: 'o/r', items: [{ id: 'S2', title: 'feat: other slice', split: true, parent: 'a/A1', lane: 'progress' }] });
  const asked = [];
  const ctx = { run: async (cmd, argv) => { asked.push(argv); return { status: 0, stdout: '' }; } };
  await unreadable(wave('b'), () => assert.rejects(closeSplitTicket(one.site, last, ctx), unread('wave.json')));
  await closeSplitTicket(one.site, last, ctx);
  assert.deepEqual(asked, [], 'its other slice is still open');
});

test("a split task's ticket a failed read left open is closed by the hub's next check", async () => {
  const done = { lane: 'done', closed_at: '2026-12-01T10:00:00.000Z' };
  const last = { id: 'S1', title: 'feat: slice', split: true, parent: 'a/A1', ...done };
  const one = boards({ one: {} })('one');
  write(path.join(one.site, 'board.json'), { title: 'one', items: 'waves', tickets: { source: 'github' }, auto_close: true });
  const wave = (name) => path.join(wavesDir(), name, 'wave.json');
  write(wave('a'), { repo: 'o/r', items: [{ id: 'A1', title: 'feat: whole', ticket: '#10', ticket_created: true, ...done }, last] });
  write(wave('b'), { repo: 'o/r', items: [{ id: 'S2', title: 'feat: other slice', split: true, parent: 'a/A1', ...done }] });
  const closed = [];
  const run = async (cmd, argv) => {
    if (issueEdit(argv)?.[0] === 'close') closed.push(argv);
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'love\n' : argv[1] === 'view' ? '{"state":"OPEN","assignees":[]}' : '' };
  };
  const ctx = { run };
  const check = async () => { const failed = []; await runTicketRetries([{ dir: one.site, route: 'one', files: [] }], failed, ctx); return failed; };
  await unreadable(wave('b'), async () => {
    await assert.rejects(closeSplitTicket(one.site, last, ctx), unread('wave.json'));
    assert.equal((await check()).length, 1, 'still unreadable, so still marked');
  });
  assert.deepEqual(closed, []);
  assert.deepEqual(await check(), []);
  assert.equal(closed.length, 1);
  await check();
  assert.equal(closed.length, 1, 'closed once');
});

test('a Slack thread is handed to another board only once what was heard of it can be read', async () => {
  const at = boards({ one: {}, two: {} });
  const [one, two] = [at('one'), at('two')];
  write(one.data('slack-threads.json'), { threads: { 'D1:1.0': '7.0' }, reactions: {} });
  const from = { id: 'a1', data: { routed: { slack: { channel: 'D1', thread_ts: '1.0', ts: '1.0' } } } };
  const hand = () => handSlackThread(one.site, from, { route: 'two', dir: two.site }, { messages: ['1.0'], owed: [] });
  await unreadable(one.data('slack-threads.json'), () => assert.rejects(hand(), unread('slack-threads.json')));
  assert.equal(fs.existsSync(two.data('slack-threads.json')), false);
  await hand();
  assert.deepEqual(read(two.data('slack-threads.json')).threads, { 'D1:1.0': '7.0' });
  assert.deepEqual(read(one.data('slack-threads.json')).handed, { a1: 'two' });
});

test("a new task's number isn't guessed on a board over the waves folder while one wave can't be read", async () => {
  const one = boards({ one: {} })('one');
  write(path.join(one.site, 'board.json'), { title: 'one', items: 'waves' });
  const wave = (name) => path.join(wavesDir(), name, 'wave.json');
  write(wave('a'), { items: [{ id: 'T-1', title: 'feat: a' }] });
  write(wave('b'), { items: [{ id: 'T-6', title: 'feat: b' }] });
  const add = () => addItem(one.site, 'a', { title: 'feat: new', phase: 'discussing', notes: 'Words.' });
  await unreadable(wave('b'), () => assert.rejects(add(), unread('wave.json')));
  assert.deepEqual(read(wave('a')).items.map((it) => it.id), ['T-1']);
  assert.equal((await add()).key, 'a/T-7');
});
