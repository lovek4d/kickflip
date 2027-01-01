// [A new ask has a Start while it waits](../docs/adr/2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md):
// the Start tapped on a New ask, as the board server takes it before and after the ask is sorted.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { relateAsk, triageItem } from './asks.mjs';
import { implementAsk } from './ask-start.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

async function shop(t) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'Header', lane: 'todo', phase: 'discussing' }] });
  const b = await startBoard(t, { site, signedIn: () => true });
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: Number(new URL(b.base).port), cmd: ['node', 'board/server.mjs'] } } });
  const post = async (body) => {
    const res = await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const ask = (text, fields) => post({ kind: 'ask', text, ...fields }).then((r) => r.id);
  let n = 0;
  const start = (id) => post({ kind: 'item-message', key: `ask:${id}`, intent: 'build', sendId: `s${++n}` });
  const items = () => read(path.join(site, 'data', 'items.json')).items;
  const cardOf = (id) => items().find((it) => it.from_ask === id);
  const onBoard = async (id) => (await (await fetch(`${b.base}/api/board`)).json()).items.find((it) => it.ask?.eventId === id);
  const starts = () => eventLog(site).filter((e) => e.kind === 'item-message');
  return { ...b, site, post, ask, start, items, cardOf, onBoard, starts };
}
const sort = (s, id) => triageItem(s.site, `shop/${s.cardOf(id).id}`, /** @type {any} */ ({ title: 'feat: a thing', phase: 'discussing', summary: 'A thing.' }), {});

test("a New ask reads the owner's Start from a stored field: its quick or the Start tapped on it; a Slack message has none", async (t) => {
  const s = await shop(t);
  const plain = await s.ask('Fix the header');
  const quick = await s.ask('Fix the footer', { quick: true });
  const slack = await s.ask('Maya: receipts?', { routed: { via: 'slack', by: 'Maya', reason: 'Receipts.', at: new Date().toISOString() } });
  await s.settled();
  assert.deepEqual([(await s.onBoard(plain)).ask.start, (await s.onBoard(quick)).ask.start, (await s.onBoard(slack)).ask.start], [false, true, undefined]);
  assert.equal((await s.start(plain)).status, 200);
  assert.equal((await s.onBoard(plain)).ask.start, true);
  assert.equal(implementAsk(eventLog(s.site), plain), true);
});

test('a Start that arrives after the ask was sorted goes to the task it became, as its own Start would, and is done already once the task has had one', async (t) => {
  const s = await shop(t);
  const id = await s.ask('Fix the header');
  await s.settled();
  await sort(s, id);
  assert.equal((await s.start(id)).status, 200);
  assert.equal(s.cardOf(id).phase, 'staging');
  assert.deepEqual(s.starts(), [], 'staged as the task, with no message left on the ask');
  const again = await s.start(id);
  assert.deepEqual([again.status, again.already, s.cardOf(id).phase], [200, 'done', 'staging']);
});

test('a resend of a Start the board already took answers as recorded', async (t) => {
  const s = await shop(t);
  const id = await s.ask('Fix the header');
  await s.settled();
  await sort(s, id);
  const tap = () => s.post({ kind: 'item-message', key: `ask:${id}`, intent: 'build', sendId: 'same' });
  assert.equal((await tap()).status, 200);
  assert.equal((await tap()).status, 200);
});

test('a Start on an ask folded into another task starts nothing and says so', async (t) => {
  const s = await shop(t);
  const id = await s.ask('Also the footer');
  await s.settled();
  await relateAsk(s.site, id, 'shop/B1', 'The footer too', [], false);
  await s.settled();
  const target = () => s.items().find((it) => it.id === 'B1').phase;
  const before = target();
  const tap = await s.start(id);
  assert.equal(tap.status, 400);
  assert.match(tap.error, /Not started.*B1/);
  assert.deepEqual([target(), s.starts()], [before, []]);
});
