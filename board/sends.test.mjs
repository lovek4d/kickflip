// [A failed send retries by itself, and an X takes it back](../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
// What the board server answers a send that comes again and one the owner takes back.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog, unreadable } from '../shared/test-helpers.mjs';
import { readInbox } from '../bin/event-lines.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const task = (id, over = {}) => ({ id, title: `feat: ${id}`, lane: 'todo', phase: 'discussing', ...over });
let n = 0;
async function board(t, items, owner = []) {
  const site = path.join(home, '.claude', 'kickflip', 'sites', `sends-${n++}`);
  const data = (...p) => path.join(site, 'data', ...p);
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items });
  write(data('owner.json'), { items: owner });
  const b = await startBoard(t, { site });
  await b.settled();
  const send = async (body) => {
    const res = await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const takeBack = async (id, /** @type {any} */ { key = 't/A1', ...tap } = {}) => {
    const { status, taken, why } = await send({ kind: 'take-back', send: id, key, ...(tap.kind ? { tap } : {}) });
    assert.equal(status, 200);
    return why ? [taken, why] : [taken];
  };
  const item = (id = 'A1') => JSON.parse(fs.readFileSync(data('items.json'), 'utf8')).items.find((i) => i.id === id);
  const thread = async (key = 't/A1') => (await (await fetch(`${b.base}/api/thread?key=${key}`)).json());
  const words = async (key) => (await thread(key)).map((m) => m.text).filter(Boolean);
  const question = (id) => JSON.parse(fs.readFileSync(data('owner.json'), 'utf8')).items.find((q) => q.id === id);
  return { ...b, site, data, send, takeBack, item, thread, words, question };
}
const message = (sendId, text = 'Use the blue') => ({ kind: 'item-message', key: 't/A1', text, sendId });

test('a message taken back before the orchestrator read it leaves the thread and the inbox, and a later try of it is refused', async (t) => {
  const b = await board(t, [task('A1')]);
  assert.equal((await b.send(message('s1'))).status, 200);
  assert.deepEqual(await b.words(), ['Use the blue']);
  assert.deepEqual(await b.takeBack('s1'), ['removed']);
  assert.deepEqual(await b.words(), []);
  assert.match((await readInbox(b.site)).lines[0], /^nothing unread/);
  const again = await b.send(message('s1'));
  assert.deepEqual([again.status, again.error], [409, 'You took this back, so nothing was sent.']);
  assert.deepEqual(await b.takeBack('s1'), ['removed'], 'a take-back sent again answers the same');
  assert.equal(eventLog(b.site).filter((e) => e.kind === 'send-withdrawn').length, 1);
});

test('a take-back that reaches the board before its send answers never, and the send is refused when it comes', async (t) => {
  const b = await board(t, [task('A1')]);
  assert.deepEqual(await b.takeBack('s1'), ['never']);
  assert.equal((await b.send(message('s1'))).status, 409);
  assert.deepEqual(await b.words(), []);
  assert.equal((await b.send(message('s2'))).status, 200, 'another send goes through');
});

test('a message the orchestrator read stays, and says it was read', async (t) => {
  const b = await board(t, [task('A1')]);
  await b.send(message('s1'));
  await readInbox(b.site);
  assert.deepEqual(await b.takeBack('s1'), ['late', 'read']);
  assert.deepEqual(await b.words(), ['Use the blue']);
  assert.equal((await b.send(message('s1'))).status, 200, 'its send answers as recorded');
});

test('a send repeated under its id applies once', async (t) => {
  const b = await board(t, [task('A1')]);
  const sent = await Promise.all([1, 2, 3].map(() => b.send(message('s1'))));
  assert.deepEqual(sent.map((r) => r.status), [200, 200, 200]);
  assert.equal(new Set(sent.map((r) => r.id)).size, 1);
  for (let i = 0; i < 2; i++) assert.equal((await b.send({ kind: 'card-tag', key: 't/A1', tag: 'Phone', on: true, sendId: 's2' })).status, 200);
  assert.deepEqual(b.item().tags, ['Phone']);
});

test('a tap taken back is undone, its line and the undoing out of the thread, and one whose work began stays', async (t) => {
  const b = await board(t, [task('A1'), task('A2', { lane: 'progress' })]);
  const tag = { kind: 'card-tag', tag: 'Phone', on: true };
  await b.send({ ...tag, key: 't/A1', sendId: 's1' });
  assert.deepEqual(b.item().tags, ['Phone']);
  assert.deepEqual(await b.takeBack('s1', tag), ['removed']);
  assert.deepEqual(b.item().tags ?? [], []);
  assert.deepEqual(await b.words(), []);

  const block = { kind: 'card-hold', hold: true, for: '1h' };
  await b.send({ ...block, key: 't/A1', text: 'Wait for the design', sendId: 's2' });
  assert.equal(b.item().held, true);
  assert.deepEqual(await b.takeBack('s2', { ...block, text: 'Wait for the design' }), ['removed']);
  assert.equal(Boolean(b.item().held), false);
  assert.deepEqual(await b.words(), []);

  const bump = { kind: 'card-bump' };
  await b.send({ ...bump, key: 't/A1', sendId: 's3' });
  const bumped = async () => Boolean((await (await fetch(`${b.base}/api/board`)).json()).items.find((i) => i.key === 't/A1').bumpedAt);
  assert.equal(await bumped(), true);
  assert.deepEqual(await b.takeBack('s3', bump), ['removed']);
  assert.equal(await bumped(), false);
  assert.deepEqual(await b.words(), []);

  await b.send({ kind: 'card-hold', hold: true, for: '1h', key: 't/A1', sendId: 's4' });
  const unblock = { kind: 'card-hold', hold: false };
  await b.send({ ...unblock, key: 't/A1', sendId: 's5' });
  assert.deepEqual(await b.takeBack('s5', unblock), ['late', 'unblocked']);
  assert.equal(Boolean(b.item().held), false);
});

test('a Start taken back leaves staging, with its message', async (t) => {
  const b = await board(t, [task('A1'), task('A2')]);
  const start = { kind: 'item-message', intent: 'build' };
  await b.send({ ...start, key: 't/A1', text: 'Keep it small', sendId: 's1' });
  assert.equal(b.item().phase, 'staging');
  assert.deepEqual((await b.thread()).map((m) => [m.text, m.sendId, m.saidWith]), [['Keep it small', 's1', undefined], ['Marked as staged', undefined, 's1']], 'the line names the Start it came with');
  assert.deepEqual(await b.takeBack('s1', { ...start, text: 'Keep it small' }), ['removed']);
  assert.equal(b.item().phase, 'discussing');
  assert.deepEqual(await b.words(), ['Marked as staged', 'Cancelled Start']);

  await b.send({ ...start, key: 't/A2', sendId: 's2' });
  assert.equal(b.item('A2').phase, 'staging');
  assert.deepEqual(await b.takeBack('s2', { ...start, key: 't/A2' }), ['removed']);
  assert.notEqual(b.item('A2').phase, 'staging');
  assert.deepEqual(await b.words('t/A2'), [], 'a bare Start leaves no line');
});

test('a request taken back leaves the brief the others it answers, each with its own words', async (t) => {
  const b = await board(t, [task('A1')]);
  const grill = (sendId, text) => ({ kind: 'grill-more', key: 't/A1', text, sendId });
  const owed = (kind) => b.item().briefs?.find((x) => x.kind === kind);
  await b.send(grill('s1', 'How does it fold?'));
  await b.send(grill('s2', 'What does it cost?'));
  assert.equal(owed('grill').requests.length, 2);
  assert.deepEqual(await b.takeBack('s2'), ['removed']);
  assert.deepEqual([owed('grill').requests.length, owed('grill').ask, b.item().phase], [1, { text: 'How does it fold?' }, 'discussing']);
  assert.deepEqual(await b.takeBack('s1'), ['removed']);
  assert.deepEqual([owed('grill'), b.item().phase], [undefined, 'backlog']);

  const draw = (sendId, text) => ({ kind: 'prototype-request', key: 't/A1', text, sendId });
  for (const [id, text] of [['s3', 'The menu'], ['s4', 'The sheet'], ['s5', 'The menu']]) await b.send(draw(id, text));
  assert.deepEqual(await b.takeBack('s3'), ['removed']);
  assert.deepEqual([owed('prototype').requests.length, owed('prototype').asks.map((a) => a.text)], [2, ['The sheet', 'The menu']]);
});

test("a Grill or Prototype taken back leaves the task where it was: in Backlog with its investigation owed again, or in the owner's conversation", async (t) => {
  const TRIAGED = '2026-12-26T08:00:00.000Z';
  const TALKED = '2026-12-26T08:30:00.000Z';
  const b = await board(t, [
    task('A1', { phase: 'backlog', triaged: { at: TRIAGED, phase: 'backlog' } }),
    task('A2', { talked_at: TALKED, triaged: { at: TRIAGED, phase: 'discussing', investigated_at: TALKED } }),
  ]);
  for (const [n, kind] of ['grill-more', 'prototype-request'].entries()) {
    for (const id of ['A1', 'A2']) {
      const { briefs: _, ...before } = b.item(id);
      await b.send({ kind, key: `t/${id}`, sendId: `${id}-${n}` });
      assert.deepEqual([b.item(id).phase, b.item(id).briefs.length, Boolean(b.item(id).triaged.investigated_at)], ['discussing', 1, true], `${kind} on ${id}`);
      assert.deepEqual(await b.takeBack(`${id}-${n}`, { key: `t/${id}` }), ['removed']);
      const { briefs = [], ...after } = b.item(id);
      assert.deepEqual([after, briefs], [before, []], `${kind} on ${id} taken back`);
    }
  }
});

test('a Done taken back puts the task back as it was, its question open', async (t) => {
  const asked = { id: 'q1', topic: 'item:t/A3', question: 'Which blue?', asked_at: '2026-12-26T08:00:00.000Z' };
  const items = [
    task('A1', { phase: 'ready', ready_at: '2026-12-26T07:00:00.000Z', lane_at: '2026-12-25T07:00:00.000Z', go_ahead: { by: 'tap', at: '2026-12-26T07:00:00.000Z' }, held: true, deps: ['A4'] }),
    task('A2', { lane: 'review', phase: undefined, lane_at: '2026-12-25T07:00:00.000Z', next: 'Try it on the phone' }),
    task('A3'), task('A4'),
    // It landed and waits on the owner's step.
    task('A5', { lane: 'done', phase: 'merged', lane_at: '2026-12-25T07:00:00.000Z', closed_at: '2026-12-25T07:00:00.000Z', closed: { by: 'land', at: '2026-12-25T07:00:00.000Z' }, owner_step: 'Try it on the phone' }),
  ];
  const b = await board(t, items, [asked]);
  // The task but for the log of when it waited on the owner, which keeps the moment between the two taps.
  const kept = ({ owner_waits, ...item }) => item;
  for (const id of ['A1', 'A2', 'A3', 'A5']) {
    const [before, said] = [kept(b.item(id)), await b.words(`t/${id}`)];
    assert.equal((await b.send({ kind: 'card-done', key: `t/${id}`, sendId: id })).status, 200);
    await b.settled();
    assert.equal(b.item(id).lane, 'done');
    assert.deepEqual(await b.takeBack(id, { key: `t/${id}`, kind: 'card-done' }), ['removed']);
    assert.deepEqual(kept(b.item(id)), before);
    assert.deepEqual(await b.words(`t/${id}`), said);
  }
  assert.deepEqual(b.question('q1'), asked);
});

test('an answer taken back opens its question again, and the same question takes another answer', async (t) => {
  const asked = { id: 'q1', topic: 'item:t/A1', question: 'Which blue?', options: [{ id: 'a', label: 'Sky' }, { id: 'b', label: 'Navy' }], asked_at: '2026-12-26T08:00:00.000Z' };
  const b = await board(t, [task('A1')], [asked]);
  const answer = (sendId, choice) => ({ kind: 'owner-answers', answers: [{ id: 'q1', question: 'Which blue?', choice, sendId }] });
  assert.equal((await b.send(answer('s1', 'a'))).status, 200);
  await b.settled();
  assert.ok(b.question('q1').resolved);
  assert.deepEqual(await b.takeBack('s1'), ['removed']);
  assert.deepEqual(b.question('q1'), asked);
  assert.equal((await b.send(answer('s1', 'a'))).status, 409);
  assert.equal((await b.send(answer('s2', 'b'))).status, 200);
  assert.ok(b.question('q1').resolved);
});

test("a new task taken back drops the card it became", async (t) => {
  const b = await board(t, [task('A1')]);
  await b.send({ kind: 'ask', text: 'Fix the header', sendId: 'ask-1' });
  await b.settled();
  const items = () => JSON.parse(fs.readFileSync(b.data('items.json'), 'utf8')).items.map((i) => i.from_ask ?? i.id);
  assert.deepEqual(items(), ['A1', 'ask-1']);
  assert.deepEqual(await b.takeBack('ask-1', { key: undefined }), ['removed']);
  assert.deepEqual(items(), ['A1']);
  assert.equal((await b.send({ kind: 'ask', text: 'Fix the header', sendId: 'ask-1' })).status, 409);
});

test('every refusal says why, and a failed read or a fault is none', async (t) => {
  t.mock.method(console, 'error', () => {});
  const b = await board(t, [task('A1')]);
  const post = (body) => fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  for (const [body, status] of /** @type {[string, number][]} */ ([['{', 400], [JSON.stringify({ text: 'x'.repeat(600 * 1024) }), 413], [JSON.stringify({ kind: 'card-reopen', key: 't/A1' }), 400], [JSON.stringify({ kind: 'card-ready', key: 't/none' }), 400]])) {
    const res = await post(body);
    assert.equal(res.status, status);
    assert.ok((await res.json()).error, `${status} says why`);
  }
  fs.utimesSync(b.data('items.json'), new Date(), new Date());
  await unreadable(b.data('items.json'), async () => {
    const res = await b.send({ kind: 'card-tag', key: 't/A1', tag: 'Phone', on: true, sendId: 's1' });
    assert.ok(res.status >= 500, `${res.status}: ${res.error}`);
  });
});
