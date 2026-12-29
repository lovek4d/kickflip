// [A reply's time is stored, not its file's date](../docs/adr/2026-12-29-1417-a-replys-time-is-stored-not-its-files-date.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard } from './domain.mjs';
import { runMigrations } from './migrations.mjs';
import { allReplyTimes, repliedTimes, writeReplyFile } from './reply-files.mjs';
import { outsideData, readSnapshot, withReply } from './snapshot.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const at = (day, minute, ms = 0) => new Date(Date.UTC(2026, 11, day, 10, minute, 0, ms)).toISOString();
// An event id as the board makes one at ts (files.mjs eventId), its five random characters fixed.
const idAt = (ts) => `e${Date.parse(ts).toString(36)}abcde`;
const MOVED = at(28, 0);

function boardSite(name, { items = [{ id: 'A1', title: 'feat: one', lane: 'todo', created: at(1, 0) }], events = [] } = {}) {
  const site = path.join(home, '.claude', 'kickflip', 'sites', name);
  const data = (...p) => path.join(site, 'data', ...p);
  write(path.join(site, 'board.json'), { title: name, items: 'data/items.json', slug: 'w' });
  write(data('items.json'), { items });
  write(data('owner.json'), { items: [] });
  write(data('events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  const reply = (file, ts) => { write(data('replies', file), `Reply ${file}`); fs.utimesSync(data('replies', file), new Date(ts), new Date(ts)); };
  const stored = () => JSON.parse(fs.readFileSync(data('reply-times.json'), 'utf8')).times;
  return { site, data, reply, stored };
}
const message = (ts, more = {}) => ({ id: idAt(ts), ts, kind: 'item-message', data: { key: 'w/A1', text: 'Is it done?' }, ...more });
const migrate = (site) => runMigrations('board', { site, log: () => {}, error: (...said) => assert.fail(said.join(' ')) });
const mended = (site) => migrate(site).then((ran) => assert.ok(ran.includes('reply-times')));
const built = async (site) => buildBoard(await readSnapshot(site, await outsideData(site)));

test('a reply keeps the time it was written at when its file is written again, and one with none stored has its file’s', async () => {
  const { site, data, reply } = boardSite('stored');
  const before = new Date().toISOString();
  await writeReplyFile(site, 'e1', 'First', []);
  const own = (await withReply(site, { id: 'e1' })).reply.at;
  assert.ok(own >= before && own <= new Date().toISOString());
  fs.utimesSync(data('replies', 'e1.md'), 1000, 1000);
  assert.equal((await withReply(site, { id: 'e1' })).reply.at, own);
  reply('e2.md', at(3, 0));
  assert.deepEqual([(await withReply(site, { id: 'e2' })).reply.at, await repliedTimes(site, 'e2')], [at(3, 0), [at(3, 0)]]);
  assert.deepEqual(await allReplyTimes(site), { 'e1.md': own, 'e2.md': at(3, 0) });
});

test('the migration puts each reply an import wrote back at its answer, its wait’s end, its message’s reading or its message, and leaves a later one', async () => {
  const sent = [1, 2, 3, 4, 5, 6].map((day) => at(day, 0));
  const [exact, waited, seen, gone, other, elsewhere] = sent.map((ts) => message(ts));
  const later = message(at(29, 0));
  const { site, data, reply, stored } = boardSite('moved', { events: [exact, waited, seen, other, elsewhere, later] });
  write(data('messages.json'), { since: at(1, 0), messages: {
    [exact.id]: { read: at(1, 1), taken: at(1, 1), answered: { at: at(1, 5), by: 'reply' } },
    // A record from before the board kept what answered a message holds when it was read.
    [other.id]: { read: at(5, 2), taken: null, answered: { at: at(5, 2), by: null } },
  } });
  write(data('delivered.json'), { since: at(1, 0), events: { [waited.id]: at(2, 1), [seen.id]: at(3, 1), [other.id]: at(5, 1), [elsewhere.id]: at(6, 1) } });
  const wait = (key, since, cleared) => ({ id: idAt(cleared), ts: cleared, kind: 'waits-history', data: { opened: [], cleared: [{ key, kind: 'reply', since, cleared }] } });
  // The wait that was open as a message came ends with its reply; another task's, one from after it, and one that ended
  // before the message was read are not its own.
  write(data('waits-history-2026-12-02.jsonl'), [wait('w/A1', at(2, 0), at(2, 7)), wait('w/A1', at(5, 0), at(5, 0, 500)),wait('w/B2', at(6, 0), at(6, 9)), wait('w/A1', at(6, 5), at(6, 9))].map((e) => `${JSON.stringify(e)}\n`).join(''));
  for (const [n, e] of [exact, waited, seen, gone, other, elsewhere].entries()) reply(`${e.id}.md`, new Date(Date.parse(MOVED) + n * 10).toISOString());
  reply(`${exact.id}~2.md`, MOVED);
  reply(`${later.id}.md`, at(29, 3));
  await mended(site);
  const times = {
    [`${exact.id}.md`]: at(1, 5), [`${exact.id}~2.md`]: at(1, 5, 1), [`${waited.id}.md`]: at(2, 7), [`${seen.id}.md`]: at(3, 1, 1),
    [`${gone.id}.md`]: at(4, 0, 1), [`${other.id}.md`]: at(5, 1, 1), [`${elsewhere.id}.md`]: at(6, 1, 1), [`${later.id}.md`]: at(29, 3),
  };
  assert.deepEqual(stored(), times);
  const { replaced } = JSON.parse(fs.readFileSync(data('reply-times-replaced.json'), 'utf8'));
  assert.deepEqual([replaced[`${exact.id}.md`], replaced[`${seen.id}.md`].from, Object.keys(replaced).length], [{ was: MOVED, from: 'answered' }, 'seen', 7]);
  assert.ok(!(await migrate(site)).includes('reply-times'), 'it runs once');
  const { threadViews } = await built(site);
  assert.deepEqual(threadViews['w/A1'].filter((m) => m.reply).map((m) => [m.eventId, m.replies.map((r) => r.at)]),
    [exact, waited, seen, other, elsewhere, later].map((e) => [e.id, Object.keys(times).filter((name) => name.startsWith(e.id)).map((name) => times[name])]));
});

test('a board no import wrote keeps its replies’ times, a burst of answers to fresh messages among them', async () => {
  const fresh = [0, 1, 2, 3, 4, 5].map((minute) => message(at(10, minute)));
  const { site, data, reply, stored } = boardSite('home', { events: fresh });
  for (const e of fresh) reply(`${e.id}.md`, at(10, 6));
  reply('other.html', at(9, 0));
  await mended(site);
  assert.deepEqual(stored(), { ...Object.fromEntries(fresh.map((e) => [`${e.id}.md`, at(10, 6)])), 'other.html': at(9, 0) });
  assert.ok(!fs.existsSync(data('reply-times-replaced.json')));
});

test('a reply put back opens no wait it had ended and makes nothing unread', async () => {
  const sent = [10, 11, 12, 13, 14].map((day) => message(at(day, 0)));
  const { site, data, reply, stored } = boardSite('waits', { events: sent });
  write(data('delivered.json'), { since: at(1, 0), events: Object.fromEntries(sent.map((e) => [e.id, e.ts])) });
  // A reader ended after its task's last message was seen, and only the reply answered it.
  write(data('agents', 'A1@reader.json'), { kind: 'reader', label: 'Reader', started: at(14, 1), done: at(14, 20) });
  for (const e of sent) reply(`${e.id}.md`, MOVED);
  const card = async () => (await built(site)).items.find((i) => i.key === 'w/A1');
  const before = await card();
  assert.deepEqual(before.waits.map((w) => w.kind).filter((kind) => kind === 'run'), []);
  await mended(site);
  const after = await card();
  assert.deepEqual(after.waits.map((w) => w.kind), before.waits.map((w) => w.kind));
  assert.equal(stored()[`${sent[4].id}.md`], at(14, 20, 1));
  for (const seen of [at(9, 0), at(12, 0), at(20, 0), at(28, 1)]) {
    const unread = (it) => it.othersAt.filter((t) => t > seen).length;
    assert.ok(unread(after) <= unread(before));
  }
});
