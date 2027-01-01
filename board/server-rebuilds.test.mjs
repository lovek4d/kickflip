import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';

// The board server serves its rebuild counts at /api/rebuilds (docs/adr/2026-12-09-2100-the-board-server-counts-its-rebuilds.md).
test('a board read builds once, and /api/rebuilds counts it with its cause and request', async (t) => {
  const site = fs.mkdtempSync(path.join(home, 'rebuilds-'));
  const b = await startBoard(t, { site });
  await b.settled();
  const before = await (await fetch(`${b.base}/api/rebuilds`)).json();
  const r = await fetch(`${b.base}/api/board`);
  assert.equal(r.status, 200);
  const sum = await (await fetch(`${b.base}/api/rebuilds`)).json();
  assert.ok(sum.count >= 1 && sum.count >= before.count);
  assert.ok(sum.requests.some((x) => x.name.startsWith('GET /')) || sum.requests.some((x) => x.name === 'board'));
  assert.ok(sum.causes.length >= 1);
  assert.ok(sum.p95Ms >= sum.p50Ms && sum.p50Ms >= 0);
  const again = await (await fetch(`${b.base}/api/rebuilds`)).json();
  assert.equal(again.count, sum.count, 'reading the summary builds nothing');
});

test('a watcher heartbeat serves the cached board, and a turn change rebuilds it', async (t) => {
  const site = fs.mkdtempSync(path.join(home, 'heartbeat-'));
  const b = await startBoard(t, { site });
  await b.settled();
  const file = path.join(site, 'data', 'watcher.json');
  const count = async () => (await (await fetch(`${b.base}/api/rebuilds`)).json()).count;
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, since: 'a', checks: 0 }));
  await fetch(`${b.base}/api/board`);
  const built = await count();
  for (let checks = 1; checks <= 3; checks++) {
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, since: 'a', checks }));
    await fetch(`${b.base}/api/board`);
  }
  assert.equal(await count(), built, 'heartbeats rebuild nothing');
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, since: 'a', exited_at: 'b' }));
  await fetch(`${b.base}/api/board`);
  assert.equal(await count(), built + 1, 'an exit rebuilds once');
});

test('a change counted while the lane pass waits still shows in the next board', async (t) => {
  const site = fs.mkdtempSync(path.join(home, 'settling-'));
  const data = path.join(site, 'data');
  const items = path.join(data, 'items.json');
  const plan = path.join(data, 'a.md');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  const putTitle = (title) => fs.writeFileSync(items, JSON.stringify({ items: [{ id: 'a', title, lane: 'todo', plan: 'a.md' }] }));
  putTitle('feat(board): before');
  fs.writeFileSync(plan, 'Notes.');
  // Long enough that the lane pass has ended before the second change's own passes start.
  const changeQuiet = 200;
  const b = await startBoard(t, { site, changeQuiet });
  await b.settled();
  // Only a board build reads a card's notes, so holding that read keeps the lane pass waiting on its build.
  const read = fs.promises.readFile;
  const reading = Promise.withResolvers();
  const held = Promise.withResolvers();
  t.mock.method(fs.promises, 'readFile', async (file, ...rest) => {
    if (String(file).endsWith(`${path.sep}a.md`)) {
      reading.resolve(undefined);
      await held.promise;
    }
    return read(file, ...rest);
  });
  fs.writeFileSync(plan, 'Notes, edited.');
  b.changed(plan);
  await reading.promise;
  putTitle('feat(board): counted while settling');
  b.changed(items);
  held.resolve(undefined);
  await b.settled();
  const board = await (await fetch(`${b.base}/api/board`)).json();
  assert.deepEqual(board.items.map((i) => i.title), ['feat(board): counted while settling']);
});
