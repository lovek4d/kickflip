// [An old tap on a task never undoes a newer one](../docs/adr/2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md)
// A board server over the owner's taps from two devices, the first made one written offline and arriving last: what the
// task holds after, where a page's tap or a command changed the same part meanwhile.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { pickUp } from './blockers.mjs';
import { setItem, tagItem } from './cards.mjs';
import { bumpCard, forceItem } from './owner-marks.mjs';
import { boardTimes } from './page-changes.mjs';
import { storedThread } from './snapshot.mjs';

const KEY = 'shop/B1';
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const began = Date.now();
// A time `minutes` before the test began.
const ago = (minutes) => new Date(began - minutes * 60_000).toISOString();

async function shop(t, item = {}) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'Header', lane: 'review', ...item }, { id: 'B2', title: 'Footer', lane: 'todo', phase: 'discussing' }] });
  const b = await startBoard(t, { site });
  let n = 0;
  // A tap as a page sends it: what it sets under setting, made when the owner tapped.
  const send = async (setting, made, body) => {
    const res = await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kickflip-made': made, ...(setting ? { 'x-kickflip-setting': encodeURIComponent(setting) } : {}) }, body: JSON.stringify({ sendId: `s${++n}`, key: KEY, ...body }) });
    return { status: res.status, changed: res.headers.get('x-kickflip-changed'), ...await res.json() };
  };
  const tap = (part, made, body) => send(`${KEY} ${part}`, made, body);
  const item1 = () => read(path.join(site, 'data', 'items.json')).items[0];
  const lines = async () => (await storedThread(site, KEY)).filter((m) => m.who === 'love').map((m) => m.text);
  return { ...b, site, send, tap, item: item1, lines, times: () => read(boardTimes(site)).made };
}
const DONE = { kind: 'card-done' }, REOPEN = { kind: 'card-reopen' };
const tag = (name, on) => ({ kind: 'card-tag', tag: name, on });

test("a Done made with no signal never closes again a task closed and reopened since, and the answer carries the board as it is", async (t) => {
  const s = await shop(t);
  assert.equal((await s.tap('state', ago(8), DONE)).status, 200);
  assert.equal((await s.tap('state', ago(6), REOPEN)).status, 200);
  const before = await s.lines();
  const late = await s.tap('state', ago(12), { ...DONE, sendId: 'phone' });
  assert.deepEqual([late.status, late.already, late.id], [200, 'changed', null]);
  assert.equal(late.board.items.find((i) => i.key === KEY).lane !== 'done', true);
  assert.notEqual(s.item().lane, 'done');
  assert.deepEqual(await s.lines(), before, 'it leaves no line');
  assert.equal((await s.tap('state', ago(12), { ...DONE, sendId: 'phone' })).already, 'changed', 'sent again, it is dropped again');
  assert.equal((await s.tap('state', ago(0), DONE)).already, undefined);
  assert.equal(s.item().lane, 'done');
});

test('a Block made before a landed task that waited on the owner closed changes nothing', async (t) => {
  const s = await shop(t, { lane: 'done', lane_at: ago(20), closed_at: ago(20), closed: { by: 'land', at: ago(20) }, owner_step: 'Try it on the phone' });
  await setItem(s.site, KEY, { ownerStep: '' });
  assert.equal((await s.tap('state', ago(5), { kind: 'card-hold', hold: true, for: '1h' })).already, 'changed');
});

test('an old Block and Unblock change nothing once the task was unblocked or blocked since', async (t) => {
  const s = await shop(t);
  const block = (made) => s.tap('state', made, { kind: 'card-hold', hold: true, for: '1h' });
  const unblock = (made) => s.tap('state', made, { kind: 'card-hold', hold: false });
  await block(ago(8));
  await unblock(ago(6));
  assert.equal((await block(ago(12))).already, 'changed');
  assert.equal(Boolean(s.item().held), false);
  await block(ago(4));
  assert.equal((await unblock(ago(5))).already, 'changed');
  assert.equal(s.item().held, true);
});

test("a Done made with no signal counts though the block's time ran out since, but not once a tap or a command changed the block", async (t) => {
  // Blocked until 9 minutes ago; the phone's Done was made 11 minutes ago.
  const until = ago(9);
  for (const words of [{}, { blocked_until: 'the API ships' }]) {
    const s = await shop(t, { held: true, block_time: until, ...words });
    await pickUp(s.site, KEY, until);
    assert.equal(s.item().held, undefined);
    assert.equal((await s.tap('state', ago(11), DONE)).already, undefined);
    assert.equal(s.item().lane, 'done');
  }

  const tapped = await shop(t, { held: true, block_time: until });
  await pickUp(tapped.site, KEY, until);
  await tapped.tap('state', ago(7), { kind: 'card-hold', hold: true, for: '1h' });
  assert.equal((await tapped.tap('state', ago(11), DONE)).already, 'changed');
  assert.notEqual(tapped.item().lane, 'done');

  const lifted = await shop(t, { blocked_until: 'the API ships', block_time: until });
  await setItem(lifted.site, KEY, { blockedUntil: '' });
  assert.equal((await lifted.tap('state', ago(11), DONE)).already, 'changed');
  assert.notEqual(lifted.item().lane, 'done');
});

test('an old tag, bump or link changes nothing its own part was changed for since, and any other part goes on', async (t) => {
  const s = await shop(t, { tags: ['phone'] });
  await s.tap('tag phone', ago(8), tag('phone', false));
  await s.tap('tag phone', ago(6), tag('Phone', true));
  assert.equal((await s.tap('tag phone', ago(12), tag('phone', false))).already, 'changed');
  assert.deepEqual(s.item().tags, ['Phone']);
  assert.equal((await s.tap('tag slow', ago(12), tag('slow', true))).already, undefined);
  assert.deepEqual(s.item().tags, ['Phone', 'slow']);

  await s.tap('bump', ago(8), { kind: 'card-bump' });
  await s.tap('bump', ago(6), { kind: 'card-unbump' });
  assert.equal((await s.tap('bump', ago(12), { kind: 'card-bump' })).already, 'changed');
  assert.deepEqual(eventLog(s.site).filter((e) => /bump/.test(e.kind)).map((e) => e.kind), ['card-bump', 'card-unbump']);

  // One link, tapped on each of its two tasks.
  await s.tap('relate shop/B2', ago(8), { kind: 'card-relate', other: 'shop/B2', on: true });
  await s.tap('relate shop/B2', ago(6), { kind: 'card-relate', other: 'shop/B2', on: false });
  const other = await s.send('shop/B2 relate shop/B1', ago(12), { kind: 'card-relate', key: 'shop/B2', other: KEY, on: true });
  assert.equal(other.already, 'changed');
});

test("a command's change of the same part keeps an older tap out, moved or not, and a newer tap applies", async (t) => {
  const s = await shop(t);
  await tagItem(s.site, KEY, { tag: undefined, untag: 'slow', sendId: undefined });
  assert.equal((await s.tap('tag slow', ago(12), tag('slow', true))).already, 'changed');
  assert.equal(s.item().tags, undefined);
  await bumpCard(s.site, KEY);
  assert.equal((await s.tap('bump', ago(12), { kind: 'card-unbump' })).already, 'changed');
  await forceItem(s.site, KEY, true, { who: 'claude' });
  assert.equal((await s.tap('force', ago(12), { kind: 'card-force', on: false })).already, 'changed');
  await setItem(s.site, KEY, { blockedUntil: 'the API ships' });
  assert.equal((await s.tap('state', ago(12), { kind: 'card-block', until: '', on: false })).already, 'changed');
  assert.equal(s.item().blocked_until, 'the API ships');
  const now = new Date().toISOString();
  assert.equal((await s.tap('state', now, { kind: 'card-block', until: '', on: false })).already, undefined);
  assert.equal(s.item().blocked_until, undefined);
});

test("a tap's own change is kept at the time it was made, and one the board refuses moves no time", async (t) => {
  const s = await shop(t);
  await s.tap('state', ago(12), DONE);
  assert.equal(s.times()[`${KEY} state`], ago(12));
  assert.equal((await s.tap('state', ago(3), DONE)).status, 400);
  assert.equal(s.times()[`${KEY} state`], ago(12));
  assert.equal((await s.tap('state', ago(8), REOPEN)).already, undefined);
});

test('what the owner wrote always arrives: a late reply, and the words of a late Done or Start', async (t) => {
  const s = await shop(t, { lane: 'todo', phase: 'discussing' });
  await s.tap('state', ago(8), { kind: 'card-hold', hold: true, for: '1h' });
  assert.equal((await s.send(null, ago(12), { kind: 'item-message', text: 'Still broken', intent: 'reply' })).status, 200);
  const done = { ...DONE, text: 'Mostly works', sendId: 'phone' };
  assert.equal((await s.tap('state', ago(12), done)).already, 'changed');
  await s.tap('state', ago(12), done);
  assert.equal((await s.tap('state', ago(11), { kind: 'item-message', text: 'Build it', intent: 'build' })).already, 'changed');
  assert.deepEqual(eventLog(s.site).filter((e) => e.kind === 'item-message').map((e) => [e.data.text, e.data.intent]), [['Still broken', 'reply'], ['Mostly works', undefined], ['Build it', undefined]]);
  assert.deepEqual([s.item().lane, s.item().phase], ['todo', 'discussing']);
});

test('a Start stands though its conversation moved on since, and a second Start counts as done', async (t) => {
  const s = await shop(t, { lane: 'todo', phase: 'backlog' });
  await s.send(null, ago(2), { kind: 'item-message', text: 'One more thing', intent: 'reply' });
  assert.equal(s.item().phase, 'discussing');
  const start = { kind: 'item-message', text: '', intent: 'build', version: 'todo/discussing' };
  assert.equal((await s.tap('state', ago(12), start)).already, undefined);
  assert.equal(s.item().phase, 'staging');
  assert.equal((await s.tap('state', ago(1), start)).already, 'done');
});

test('an X tapped before the newer change undoes nothing, and one whose tap never came moves no time', async (t) => {
  const s = await shop(t);
  const back = (made, send, tapped, part) => s.send(`${KEY} ${part}`, made, { kind: 'take-back', send, tap: tapped, sendId: undefined });
  await s.tap('tag slow', ago(12), { ...tag('slow', true), sendId: 'phone' });
  await s.tap('tag slow', ago(8), tag('slow', false));
  await s.tap('tag slow', ago(6), tag('slow', true));
  assert.equal((await back(ago(10), 'phone', tag('slow', true), 'tag slow')).taken, 'removed');
  assert.deepEqual(s.item().tags, ['slow']);
  assert.equal((await back(ago(1), 'never', tag('new', true), 'tag new')).taken, 'never');
  assert.equal(s.times()[`${KEY} tag new`], undefined);
});

test('two taps of one part at the same instant run one after the other, and the newer one stands', async (t) => {
  const s = await shop(t);
  await Promise.all([s.tap('tag slow', ago(4), tag('slow', true)), s.tap('tag slow', ago(6), tag('slow', false))]);
  assert.deepEqual(s.item().tags, ['slow']);
});
