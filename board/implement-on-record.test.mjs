// An ask's Implement (quick) counts only when the owner signed in for it: on the page's own post, or on a request the
// hub's signed-in New task queued, which its router files, and its boards pass on, with no cookie.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { drainRoutes, placeRow, queueRequest } from '../hub/router.mjs';
import { listBoards } from '../hub/boards.mjs';
import { moveAsk, passAsk } from './asks.mjs';
import { setItem } from './store.mjs';
import { implementAsk } from './domain.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const asks = (site) => eventLog(site).filter((e) => e.kind === 'ask');
const cardOf = (site, id) => read(path.join(site, 'data', 'items.json')).items.find((it) => it.from_ask === id);

// Boards at the routes given, each with every Autonomous switch off, served to callers with no sign-in cookie and in the
// hub's manifest. → {<route>: {site, base, minute, settled, post}}
async function boards(t, ...routes) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const sites = {};
  const served = {};
  for (const route of routes) {
    const site = path.join(home, '.claude', 'kickflip', 'sites', route);
    write(path.join(site, 'board.json'), { title: route, items: 'data/items.json', slug: route });
    write(path.join(site, 'data', 'items.json'), { items: [] });
    const b = await startBoard(t, { site, signedIn: (req) => req.headers.cookie === 'owner' });
    const post = async (body, headers = {}) => (await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ kind: 'ask', ...body }) })).json();
    served[route] = { ...b, site, post };
    sites[route] = { dir: site, port: Number(new URL(b.base).port), cmd: ['node', 'board/server.mjs'] };
  }
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites });
  return served;
}
const ranked = (...routes) => async () => ({ ranking: routes.map((route) => ({ route, reason: `${route} might` })) });
const fromHub = (text, fields) => queueRequest({ text, ...(fields ? { fields } : {}), from: { via: 'hub', by: 'love' } });

test("an ask a process posts with quick is filed as a plain New task, which goes ready only on the owner's Implement", async (t) => {
  const { shop } = await boards(t, 'shop');
  const { id } = await shop.post({ text: 'Fix the basket', quick: true });
  const [ask] = asks(shop.site);
  assert.deepEqual([ask.id, ask.data], [id, { text: 'Fix the basket' }]);
  assert.equal(implementAsk(asks(shop.site), id), false);
  const card = cardOf(shop.site, id);
  assert.deepEqual([card.lane, card.phase], ['todo', undefined]);
  await assert.rejects(setItem(shop.site, `shop/${card.id}`, { phase: 'ready' }), /goes ready only from staging, which the board sets on the owner's Implement/);
});

test("the owner's own New task keeps its Implement", async (t) => {
  const { shop } = await boards(t, 'shop');
  const { id } = await shop.post({ text: 'Fix the basket', quick: true }, { cookie: 'owner' });
  assert.equal(implementAsk(asks(shop.site), id), true);
});

test("a New task sent with Implement from the hub page keeps it on the board it is routed to, passed on to, moved to and placed on", async (t) => {
  const { a, b, c } = await boards(t, 'a', 'b', 'c');
  await fromHub('Fix the basket', { quick: true });
  const { failed } = await drainRoutes({ ask: ranked('a', 'b'), paused: () => false });
  assert.deepEqual(failed, []);
  const [first] = asks(a.site);
  assert.equal(first.data.quick, true);
  // The owner's edit goes on with it.
  await a.post({ kind: 'ask-edited', id: first.id, text: 'Fix the whole basket' }, { cookie: 'owner' });
  await passAsk(a.site, first.id, 'not here', { boards: listBoards() });
  const [second] = asks(b.site);
  assert.deepEqual([second.data.text, second.data.quick], ['Fix the whole basket', true]);
  await passAsk(b.site, second.id, 'nor here', { boards: listBoards() });
  await placeRow(second.data.routed.id, 'c');
  const [placed] = asks(c.site);
  assert.deepEqual([placed.data.text, placed.data.quick], ['Fix the whole basket', true]);
  await moveAsk(c.site, placed.id, 'a');
  assert.deepEqual([asks(a.site).at(-1).data.from.route, asks(a.site).at(-1).data.quick], ['c', true]);
});

test("naming someone else's request carries no Implement: not one that isn't there, one with other words or one sent to discuss", async (t) => {
  const { shop, other } = await boards(t, 'shop', 'other');
  const implement = await fromHub('Fix the basket', { quick: true });
  const discuss = await fromHub('Look at the basket');
  const { id: plain } = await other.post({ text: 'Paint it' });
  const { id: tapped } = await other.post({ text: 'Fix the till', quick: true }, { cookie: 'owner' });
  for (const body of [
    { text: 'Delete it', routed: { id: 'nope' } }, { text: 'Delete it', routed: { id: implement.id } }, { text: 'Look at the basket', routed: { id: discuss.id } },
    { text: 'Paint it', from: { route: 'other', id: plain } }, { text: 'Delete it', from: { route: 'other', id: tapped } }, { text: 'Fix the till', from: { route: 'gone', id: tapped } },
    { text: 'Delete it', asked: { by: 'schedule', schedule: 'news' } },
  ]) {
    const { id } = await shop.post({ ...body, quick: true });
    assert.equal(asks(shop.site).find((e) => e.id === id).data.quick, undefined, JSON.stringify(body));
  }
});

test("a schedule's fire still files its task to build", async (t) => {
  const { shop } = await boards(t, 'shop');
  write(path.join(shop.site, 'board.json'), { ...read(path.join(shop.site, 'board.json')), schedules: [{ id: 'news', text: 'Summarise the news', cadence: 'every 4h', due_at: new Date(Date.now() - 60_000).toISOString() }] });
  shop.minute();
  await shop.settled();
  const [ask] = asks(shop.site);
  assert.deepEqual([ask.data.text, ask.data.quick, implementAsk([ask], ask.id)], ['Summarise the news', true, true]);
  assert.equal(read(path.join(shop.site, 'board.json')).schedules[0].last, `shop/${cardOf(shop.site, ask.id).id}`);
});
