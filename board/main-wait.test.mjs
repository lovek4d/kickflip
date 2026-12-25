// [A failing main waits on one board's orchestrator](../docs/adr/2026-12-25-1700-a-failing-main-waits-on-one-boards-orchestrator.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { mainCIFile } from '../hub/main-ci.mjs';
import { runCommand } from './commands.mjs';
import { mainWaits } from './main-wait.mjs';
import { waitsStep } from './domain.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const at = (min) => new Date(Date.parse('2026-12-25T03:00:00.000Z') + min * 60000);
const iso = (min) => at(min).toISOString();

const site = (route) => path.join(home, route);
write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: Object.fromEntries(['shop', 'shop-two'].map((route) => [route, { dir: site(route), port: 1, cmd: ['node', '/k/board/server.mjs'] }])) });
for (const route of ['shop', 'shop-two']) {
  write(path.join(site(route), 'board.json'), { title: route, items: 'data/items.json', slug: 't' });
  write(path.join(site(route), 'data', 'items.json'), { items: [{ id: 'A1', title: 'Fix the cart', lane: 'progress' }, { id: 'A2', title: 'Old', lane: 'done', closed_at: iso(0) }] });
  write(path.join(site(route), 'data', 'owner.json'), { items: [] });
}

const RUN = 'https://github.com/o/shop/actions/runs/';
const fault = (more = {}) => ({ repo: 'o/shop', branch: 'main', workflow: 'test', url: `${RUN}1`, failure: 'a cart keeps its lines (cart.test.mjs:3)', since: iso(0), failed_since: iso(0), board: 'shop', ...more });
const red = (more) => write(mainCIFile(), { 'o/shop@main': fault(more) });
const green = () => write(mainCIFile(), {});
const fixOf = (route) => path.join(site(route), 'data', 'main-fix.json');
const reset = () => { fs.rmSync(fixOf('shop'), { force: true }); red(); };
const card = (key, lane, sortAt = null) => ({ key, lane, sortAt });
const open = [card('t/A1', 'progress')];
const waits = (items = open, min = 1, route = 'shop') => mainWaits(site(route), items, at(min).getTime());

test('a failing main waits on the one board the fault names, saying the workflow, the failing test and the run', () => {
  reset();
  const [wait, ...more] = waits();
  assert.deepEqual(more, []);
  assert.deepEqual([wait.key, wait.ref, wait.kind, wait.since, wait.picked], ['main:o/shop@main', 'GitHub · main', 'main', iso(0), null]);
  assert.equal(wait.title, "shop's main failed its test run: a cart keeps its lines (cart.test.mjs:3)");
  for (const words of [`${RUN}1`, 'item add', 'main fix <file>/<id>', 'release is refused until main passes']) assert.ok(wait.next.includes(words), words);
  assert.deepEqual(waits(open, 1, 'shop-two'), [], 'the other board on the repo is told nothing');
});

test('it wakes once for a fault: a newer run of the same failing test only changes the link, another test wakes again, and passing ends it', () => {
  reset();
  const first = waitsStep([], waits(), at(1));
  assert.deepEqual(first.waking.map((w) => w.kind), ['main']);
  red({ url: `${RUN}2` });
  const same = waitsStep(first.waits, waits(open, 2), at(2));
  assert.deepEqual([same.waking, same.cleared], [[], []]);
  assert.ok(same.waits[0].next.includes(`${RUN}2`));
  red({ url: `${RUN}3`, failure: 'a cart empties (cart.test.mjs:9)', failed_since: iso(3) });
  assert.deepEqual(waitsStep(same.waits, waits(open, 4), at(4)).waking.map((w) => w.since), [iso(3)]);
  green();
  assert.deepEqual(waits(), []);
});

test('main fix names the open task that fixes it, which answers the wait until main fails another test', async () => {
  reset();
  await assert.rejects(runCommand('main fix', ['t/A9'], {}, { site: site('shop') }), /t\/A9 is no open task/);
  await assert.rejects(runCommand('main fix', ['t/A2'], {}, { site: site('shop') }), /t\/A2 is no open task/);
  await assert.rejects(runCommand('main fix', ['t/A1'], {}, { site: site('shop-two') }), /no failing main waits on this board/);
  await runCommand('main fix', ['t/A1'], {}, { site: site('shop') });
  assert.deepEqual(waits(), []);
  red({ url: `${RUN}2` });
  assert.deepEqual(waits(), [], 'a newer run of the same test stays answered');
  red({ failure: 'a cart empties', failed_since: iso(5) });
  assert.equal(waits().length, 1);
});

test('the wait comes back once main still fails an hour after its fix is done, or when the fix is gone', async () => {
  reset();
  await runCommand('main fix', ['t/A1'], {}, { site: site('shop') });
  const done = [card('t/A1', 'done', iso(10))];
  assert.deepEqual(waits(done, 69), [], "the fix's own run may still be going");
  assert.deepEqual(waits(done, 70).map((w) => w.since), [iso(70)]);
  assert.deepEqual(waits([], 2).map((w) => w.since), [iso(0)], 'a deleted task answers nothing');
});

test("the board's waits hold it, and drop it once the fix is named", async (t) => {
  reset();
  const { settled } = await startBoard(t, { site: site('shop') });
  await settled();
  const kinds = () => JSON.parse(fs.readFileSync(path.join(site('shop'), 'data', 'orchestrator-waits.json'), 'utf8')).waits.map((w) => w.kind);
  assert.ok(kinds().includes('main'));
  await runCommand('main fix', ['t/A1'], {}, { site: site('shop') });
  await settled();
  assert.ok(!kinds().includes('main'));
});
