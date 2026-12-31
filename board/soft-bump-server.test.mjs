// [What blocks a bumped task gets a soft bump](../docs/adr/2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md)
// The board server moves a land already waiting as another task's bump or block changes its rank.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { queuedAsks } from './land-queue.mjs';
import { RANK } from './page-enums.mjs';
import { startBoard } from '../shared/start-board.mjs';

const kick = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

test("a waiting land moves ahead with the bump of the task it blocks, and back once the block is taken off", async (t) => {
  const site = kick('sites', 'soft-bump');
  const task = (id, more) => ({ id, title: `feat: ${id}`, lane: 'todo', phase: 'discussing', ...more });
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(path.join(site, 'data', 'items.json'), { items: [task('A1', { deps: ['A2'] }), task('A2'), task('A3')] });
  write(path.join(site, 'data', 'owner.json'), { items: [] });
  const b = await startBoard(t, { site });
  await b.settled();
  const ask = (id, n) => write(kick('land.queue', `${String(n).padStart(15, '0')}-00000${n}-${process.pid}`), { card: id, site, key: `t/${id}`, first: 0 });
  ask('A3', 1);
  ask('A2', 2);
  const after = async (body) => {
    const res = await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 't/A1', ...body }) });
    assert.equal(res.status, 200);
    await b.settled();
    return (await queuedAsks('land')).map((a) => [a.card, a.first]);
  };
  assert.deepEqual(await after({ kind: 'card-bump', sendId: 's1' }), [['A2', RANK.soft], ['A3', 0]]);
  assert.deepEqual(await after({ kind: 'card-block', dep: 't/A2', on: false, sendId: 's2' }), [['A3', 0], ['A2', 0]]);
});
