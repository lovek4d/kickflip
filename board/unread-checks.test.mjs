// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md):
// the board server's checks write, send and launch nothing while a file they read fails, and do their work on the next
// check after it reads.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog, unreadable } from '../shared/test-helpers.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
// A new modified time, so a read of file is of its bytes and not of the parsed copy this process keeps (files.mjs readLog).
const touch = (file) => fs.utimesSync(file, new Date(), new Date());
let n = 0;
// A board over items, in process, its launches kept off by a manual pause. check(file) tells the server of a change to
// file and waits its checks out.
async function board(t, items, files = {}) {
  t.mock.method(console, 'error', () => {});
  const site = path.join(home, `site-${n++}`);
  const data = (...p) => path.join(site, 'data', ...p);
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items });
  write(data('owner.json'), { items: [] });
  for (const [name, value] of Object.entries(files)) write(data(name), value);
  const { base, changed, settled } = await startBoard(t, { site });
  await settled();
  const post = (body) => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { site, base, data, post, check: async (file) => { changed(file); await settled(); } };
}
const task = (id, over = {}) => ({ id, title: `feat: ${id}`, lane: 'todo', phase: 'backlog', ...over });

test("a page still draws while the item file can't be read, but no read mark, draft, wait or event changes; the next check takes them up", async (t) => {
  const b = await board(t, [task('A1', { phase: 'staging', staged_at: '2026-11-15T08:00:00.000Z' })], { 'drafts.json': { drafts: { 'item:t/A1': { text: 'Half a reply', at: '2026-11-15T08:00:00.000Z' } } } });
  const kept = () => ['read.json', 'drafts.json', 'orchestrator-waits.json'].map((f) => fs.readFileSync(b.data(f), 'utf8'));
  const [before, events] = [kept(), eventLog(b.site).length];
  assert.ok(read(b.data('read.json')).cards['t/A1']);
  assert.equal(read(b.data('orchestrator-waits.json')).waits.length, 1);
  await unreadable(b.data('items.json'), async () => {
    await b.check(b.data('items.json'));
    assert.equal((await fetch(`${b.base}/api/board`)).status, 200);
    assert.deepEqual(kept(), before);
    assert.equal(eventLog(b.site).length, events);
  });
  write(b.data('items.json'), { items: [task('A2')] });
  await b.check(b.data('items.json'));
  assert.deepEqual(Object.keys(read(b.data('read.json')).cards), ['t/A2']);
  assert.deepEqual(read(b.data('drafts.json')).drafts, {});
  assert.deepEqual(read(b.data('orchestrator-waits.json')).waits, []);
});

test("a board that starts while a file can't be read comes up, and picks up no task whose block has ended until it can be", async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const file of ['events.jsonl', 'items.json', 'owner.json', 'agents']) {
    const site = path.join(home, `site-${n++}`);
    const data = (...p) => path.join(site, 'data', ...p);
    write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
    write(data('items.json'), { items: [task('A1', { held: true, pick_up_at: '2026-11-15T08:00:00.000Z' })] });
    write(data('owner.json'), { items: [] });
    write(data('agents', 'A1.json'), { kind: 'claude', started: '2026-11-15T07:00:00.000Z', done: '2026-11-15T07:30:00.000Z' });
    write(data('events.jsonl'), `${JSON.stringify({ id: 'e1', ts: '2026-11-15T07:00:00.000Z', kind: 'ask-withdrawn', data: { id: 'x' } })}\n`);
    // The first start brings the files to today's shape.
    const first = await startBoard(t, { site, now: () => new Date('2026-11-15T07:45:00.000Z') });
    await first.settled();
    await first.close();
    const unblocked = () => eventLog(site).filter((e) => e.kind === 'card-unblocked').length;
    assert.equal(unblocked(), 0, file);
    await unreadable(data(file), async () => {
      touch(data(file));
      const b = await startBoard(t, { site });
      await b.settled();
      assert.equal((await fetch(`${b.base}/_claude/health`)).status, 200, file);
      await b.close();
    });
    assert.equal(unblocked(), 0, file);
    const b = await startBoard(t, { site });
    await b.settled();
    assert.equal(unblocked(), 1, file);
  }
});

test("a message sent again isn't recorded twice while the log that holds the first can't be read", async (t) => {
  const first = { id: 'e1', ts: '2026-11-15T08:00:00.000Z', kind: 'item-message', data: { key: 't/A1', text: 'Use the blue', sendId: 's-1' } };
  const b = await board(t, [task('A1')], { 'events.jsonl': `${JSON.stringify(first)}\n` });
  const messages = () => eventLog(b.site).filter((e) => e.kind === 'item-message').length;
  const again = { kind: 'item-message', key: 't/A1', text: 'Use the blue', sendId: 's-1' };
  await unreadable(b.data('events.jsonl'), async () => {
    touch(b.data('events.jsonl'));
    const r = await b.post(again);
    assert.equal(r.status, 400, 'the page shows it as not sent, with Retry');
    assert.match((await r.json()).error, /events\.jsonl can't be read, so whether this was already sent isn't known and nothing was recorded/);
  });
  assert.equal(messages(), 1);
  assert.equal((await (await b.post(again)).json()).id, 'e1');
  assert.equal(messages(), 1);
});
