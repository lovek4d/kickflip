// [A task's sends go in the order written](../docs/adr/2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)
// A board server over a send that says when the owner wrote it: what the event log, the task's thread and item thread
// keep of that time and of the send's arrival.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { readThread } from './cards.mjs';
import { storedThread } from './snapshot.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
// A time written long before the send arrives here, as one written offline is.
const earlier = (minute) => `2026-01-05T10:${minute}:00.000Z`;

async function shop(t) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'Header', lane: 'review' }] });
  write(path.join(site, 'data', 'owner.json'), { items: [{ id: 'q1', topic: 'item:shop/B1', question: 'Which?', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' }] });
  const b = await startBoard(t, { site });
  let n = 0;
  // A tap of the owner's as the page sends it, made saying when it was written.
  const post = async (body, made) => {
    const res = await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...(made ? { 'x-kickflip-made': made } : {}) }, body: JSON.stringify({ sendId: `s${++n}`, ...body }) });
    assert.equal(res.status, 200, await res.text());
  };
  const say = (text, made) => post({ kind: 'item-message', key: 'shop/B1', text, intent: 'reply' }, made);
  const lines = async () => (await storedThread(site, 'shop/B1')).filter((m) => m.who === 'love');
  return { ...b, site, post, say, lines };
}

test('each send keeps the time it was written beside the time it arrived, which stays the line\'s ts', async (t) => {
  const s = await shop(t);
  const written = [earlier(46), earlier(47), earlier(48), earlier(49)];
  const before = new Date().toISOString();
  await s.say('Test', written[0]);
  await s.post({ kind: 'owner-answers', answers: [{ id: 'q1', choice: 'A', sendId: 'set-1' }] }, written[1]);
  await s.post({ kind: 'card-done', key: 'shop/B1', text: 'Mostly works' }, written[2]);
  await s.say('Lastly', written[3]);
  const events = eventLog(s.site).filter((e) => ['item-message', 'owner-answer', 'card-done'].includes(e.kind));
  assert.equal(events.filter((e) => e.kind === 'item-message').length, 3, 'each wakes the orchestrator once, the Done with its words');
  assert.ok(events.every((e) => e.ts >= before), 'the log goes by arrival');
  const lines = await s.lines();
  assert.deepEqual(lines.map((m) => [m.text.split('\n')[0], m.made]), [['Test', written[0]], ['Question 1 · Which?', written[1]], ['Mostly works', written[2]], ['Marked done', written[2]], ['Lastly', written[3]]]);
  assert.ok(lines.every((m) => m.ts >= before));
});

test('a device clock that is ahead counts as the arrival, and a send that names no time has its arrival alone', async (t) => {
  const s = await shop(t);
  await s.say('Ahead', '2999-01-01T00:00:00.000Z');
  await s.say('Unsaid');
  await s.say('Nonsense', 'soon');
  assert.deepEqual((await s.lines()).map((m) => [m.text, 'made' in m]), [['Ahead', false], ['Unsaid', false], ['Nonsense', false]]);
});

test('item thread reads in the order written, with the times written, and says when a late one arrived', async (t) => {
  const s = await shop(t);
  await s.say('Meanwhile');
  const written = earlier(46);
  await s.say('Written first', written);
  await s.say('Just now', new Date().toISOString());
  const read = (await readThread(s.site, 'shop/B1')).filter((line) => line.includes(' love'));
  assert.deepEqual(read.map((line) => line.replace(/^.*?: /, '')), ['Written first', 'Meanwhile', 'Just now']);
  assert.match(read[0], new RegExp(`^${written} love \\(\\w+\\) \\[arrived \\S+Z\\]: `));
  assert.doesNotMatch(read[2], /arrived/);
});
