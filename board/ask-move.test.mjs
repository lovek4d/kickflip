// [An ask's move is told apart by where it came from](../docs/adr/2027-01-01-0620-a-move-is-told-apart-by-where-it-came-from.md)
// An ask moved to another board is never on neither: there and back is two moves, and a move tried again is one, which
// files one ask and finishes dropping the first.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { moveAsk, passAsk } from './asks.mjs';
import { handoff } from './handoff.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const asks = (site) => eventLog(site).filter((e) => e.kind === 'ask');
const cards = (site) => read(path.join(site, 'data', 'items.json')).items;
const LINE = 'threads/ask__k1.jsonl';

// Boards a and b in the hub's manifest, each served unless down names it, with ask k1 and its card on a. → their folders
async function boards(t, { down = [], data = {} } = {}) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const sites = {}, manifest = {};
  for (const route of ['a', 'b']) {
    const site = path.join(home, '.claude', 'kickflip', 'sites', route);
    write(path.join(site, 'board.json'), { title: route, items: 'data/items.json', slug: route });
    write(path.join(site, 'data', 'items.json'), { items: [] });
    const port = down.includes(route) ? undefined : Number(new URL((await startBoard(t, { site })).base).port);
    manifest[route] = { dir: site, ...(port ? { port } : {}), cmd: ['node', 'board/server.mjs'] };
    sites[route] = site;
  }
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: manifest });
  fs.writeFileSync(path.join(sites.a, 'data', 'events.jsonl'), `${JSON.stringify({ id: 'k1', ts: new Date().toISOString(), kind: 'ask', data: { text: 'Fix the header', ...data } })}\n`);
  write(path.join(sites.a, 'data', 'items.json'), { items: [{ id: 'T-1', title: 'Fix the header', lane: 'todo', from_ask: 'k1' }] });
  return sites;
}
// Runs move, then puts the files of site back as they were before it, as a move that stopped before writing them does.
async function stopped(site, files, move) {
  const paths = files.map((f) => path.join(site, 'data', f));
  const before = paths.map((p) => (fs.existsSync(p) ? fs.readFileSync(p) : null));
  await move();
  paths.forEach((p, n) => (before[n] ? fs.writeFileSync(p, before[n]) : fs.rmSync(p, { force: true })));
}

test('an ask moved away and straight back is on the first board once', async (t) => {
  const { a, b } = await boards(t);
  await moveAsk(a, 'k1', 'b');
  const [there] = asks(b);
  await moveAsk(b, there.id, 'a');
  const back = asks(a).filter((e) => e.data.from);
  assert.deepEqual(back.map((e) => e.data.from.id), [there.id]);
  assert.deepEqual([cards(a).map((c) => c.from_ask), cards(b)], [[back[0].id], []]);
});

for (const down of [[], ['b']]) {
  test(`a move that stopped after filing is tried again as one ask, the other board ${down.length ? 'down' : 'up'}`, async (t) => {
    const { a, b } = await boards(t, { down });
    await stopped(a, ['items.json', LINE], () => moveAsk(a, 'k1', 'b'));
    await moveAsk(a, 'k1', 'b');
    assert.deepEqual([asks(b).length, cards(a)], [1, []]);
    await assert.rejects(moveAsk(a, 'k1', 'b'), /already moved/);
  });
}

test('a try long after the first, past the window for an exact repeat, still files one ask', async (t) => {
  const { a, b } = await boards(t);
  await stopped(a, ['items.json', LINE], () => moveAsk(a, 'k1', 'b'));
  // The other board's log, its ask written an hour ago.
  for (const name of fs.readdirSync(path.join(b, 'data')).filter((n) => n.startsWith('events'))) {
    const log = path.join(b, 'data', name);
    fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replaceAll(asks(b)[0].ts, new Date(Date.now() - 3_600_000).toISOString()));
  }
  await moveAsk(a, 'k1', 'b');
  assert.equal(asks(b).length, 1);
});

/** @type {[string, (a: string) => Promise<unknown>][]} */
const RETRIES = [['ask move', (a) => moveAsk(a, 'k1', 'b')], ['a handoff of its card', (a) => handoff(a, 'a/T-1', { to: 'b' })]];
for (const [how, retry] of RETRIES) {
  test(`a move that stopped before dropping the card is finished by ${how}`, async (t) => {
    const { a, b } = await boards(t, { down: ['a', 'b'] });
    await stopped(a, ['items.json'], () => moveAsk(a, 'k1', 'b'));
    assert.equal(cards(a).length, 1);
    await retry(a);
    assert.deepEqual([cards(a), asks(b).length], [[], 1]);
  });
}

test('passing a routed ask on, tried again after a stop, files one ask and drops the first', async (t) => {
  const { a, b } = await boards(t, { down: ['b'], data: { routed: { id: 'r1', reason: 'a might', next: [{ route: 'b', reason: 'b might' }] } } });
  await stopped(a, ['items.json', LINE], () => passAsk(a, 'k1', 'not here'));
  await passAsk(a, 'k1', 'not this repo');
  assert.deepEqual([asks(b).length, cards(a)], [1, []]);
});
