import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { moveQueuedLand } from './land-queue.mjs';
import { holdingTurn, runningNow } from './turn-line.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

function home(t) {
  const dir = tempDir('land-test-slots-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  return dir;
}
const gate = () => { let open; const opened = new Promise((r) => { open = r; }); return { opened, open }; };
// A run that holds its slot until its gate opens; started resolves once it holds the slot.
function held(card, opts) {
  const started = gate(), release = gate();
  const done = holdingTurn(card, async () => { started.open(); await release.opened; }, opts);
  return { started: started.opened, release: release.open, done };
}
// A run that waits for a slot; waits resolves with the card it waits for.
function waiting(card, opts, order) {
  const waits = gate();
  const done = holdingTurn(card, async () => { order?.push(card); }, { ...opts, onWait: (who) => waits.open(who) });
  return { waits: waits.opened, done };
}

// docs/adr/2026-11-16-0700-land-test-runs-take-turns-on-the-host.md
test('land test runs go one at a time, in the order asked, each saying whom it waits for', async (t) => {
  home(t);
  const order = [];
  const first = held('#1');
  await first.started;
  const second = waiting('#2', {}, order);
  assert.equal(await second.waits, '#1');
  const third = waiting('#3', {}, order);
  assert.equal(await third.waits, '#2');
  first.release();
  await Promise.all([first.done, second.done, third.done]);
  assert.deepEqual(order, ['#2', '#3']);
});

test('a bumped land test run goes ahead of the ones asked before it', async (t) => {
  home(t);
  const order = [];
  const first = held('#1');
  await first.started;
  const second = waiting('#2', { site: '/s', key: 'w/2' }, order);
  await second.waits;
  const third = waiting('#3', { site: '/s', key: 'w/3' }, order);
  await third.waits;
  assert.equal(await moveQueuedLand('/s', 'w/3', true), 1);
  first.release();
  await Promise.all([first.done, second.done, third.done]);
  assert.deepEqual(order, ['#3', '#2']);
});

// [A bump says whether a task goes first, never where among the bumped](../docs/adr/2026-12-22-1213-a-bump-says-whether-a-task-goes-first-never-where.md)
// An ask queued before the change holds its bump's time as first, which reads as bumped.
test('bumped land test runs go in the order they were asked, however each was bumped', async (t) => {
  home(t);
  const order = [];
  const first = held('#1');
  await first.started;
  const runs = [];
  for (const [card, bumped] of /** @type {[string, any][]} */ ([['#2', false], ['#3', '2026-11-16T11:00:00.000Z'], ['#4', true]])) {
    const run = waiting(card, { site: '/s', key: `w/${card.slice(1)}`, first: bumped }, order);
    await run.waits;
    runs.push(run);
  }
  // The newest ask bumped again moves nothing.
  assert.equal(await moveQueuedLand('/s', 'w/4', true), 1);
  first.release();
  await Promise.all([first.done, ...runs.map((r) => r.done)]);
  assert.deepEqual(order, ['#3', '#4', '#2']);
});

// [Force run is a group of its own, one step above a bump](../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
test('forced runs asked last go ahead of bumped ones on two boards, in the order they were asked, and none stops the one running', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { site: '/a', key: 'w/1' });
  await first.started;
  const runs = [];
  for (const [card, site, rank] of /** @type {[string, string, any][]} */ ([['#2', '/a', 1], ['#3', '/b', true], ['#4', '/a', 0], ['#5', '/b', 2], ['#6', '/a', 0]])) {
    const run = waiting(card, { site, key: `w/${card.slice(1)}`, first: rank }, order);
    await run.waits;
    runs.push(run);
  }
  assert.equal(await moveQueuedLand('/a', 'w/6', 2), 1);
  assert.deepEqual([(await runningNow()).map((e) => e.card), order], [['#1'], []]);
  first.release();
  await Promise.all([first.done, ...runs.map((r) => r.done)]);
  assert.deepEqual(order, ['#5', '#6', '#2', '#3', '#4']);
});

// [Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)
test('a land waiting for the turn runs before a hand-back that asked before or after it; a blocked task goes last and a bumped one first', async (t) => {
  home(t);
  const order = [];
  const first = held('#1');
  await first.started;
  const runs = [];
  for (const { card, ...ask } of [
    { card: 'blocked check', check: true, blocked: true },
    { card: 'check', check: true },
    { card: 'blocked land', blocked: true },
    { card: 'land' },
    { card: 'later check', check: true },
    { card: 'bumped check', check: true, first: true },
  ]) {
    const run = waiting(card, { site: '/s', key: `w/${card}`, ...ask }, order);
    await run.waits;
    runs.push(run);
  }
  first.release();
  await Promise.all([first.done, ...runs.map((r) => r.done)]);
  assert.deepEqual(order, ['bumped check', 'land', 'check', 'later check', 'blocked land', 'blocked check']);
});

test("a bump moves a waiting hand-back's test run and counts only the lands it moved", async (t) => {
  home(t);
  const order = [];
  const first = held('#1');
  await first.started;
  const landing = waiting('#2', { site: '/s', key: 'w/2' }, order);
  await landing.waits;
  const check = waiting('#3', { site: '/s', key: 'w/3', check: true }, order);
  await check.waits;
  assert.equal(await moveQueuedLand('/s', 'w/3', true), 0);
  first.release();
  await Promise.all([first.done, landing.done, check.done]);
  assert.deepEqual(order, ['#3', '#2']);
});

test('asks that arrive together never take more turns than there are', async (t) => {
  home(t);
  let running = 0;
  await Promise.all(Array.from({ length: 6 }, (_, i) => holdingTurn(`#${i}`, async () => {
    assert.equal(++running, 1);
    await new Promise(setImmediate);
    running--;
  }, { check: i % 2 === 0, first: i === 5 })));
});

test('a slot held by a process that is gone is taken over', async (t) => {
  const dir = home(t);
  const running = path.join(dir, '.claude', 'kickflip', 'landtest.running');
  fs.mkdirSync(running, { recursive: true });
  fs.writeFileSync(path.join(running, `000000000000001-000000-${2 ** 22 + 1}`), JSON.stringify({ card: '#9' }));
  let ran = false;
  await holdingTurn('#5', async () => { ran = true; });
  assert.equal(ran, true);
  assert.deepEqual(fs.readdirSync(running), []);
});

// docs/adr/2026-11-18-1400-a-wait-line-goes-quiet-when-its-wait-is-over.md
test('a test run says its wait is over once it holds a slot, and says nothing when it never waited', async (t) => {
  home(t);
  const said = [];
  const first = held('#1');
  await first.started;
  const second = holdingTurn('#2', async () => { said.push('ran'); }, { onWait: () => { said.push('wait'); first.release(); }, onTurn: () => said.push('turn') });
  await Promise.all([first.done, second]);
  assert.deepEqual(said, ['wait', 'turn', 'ran']);
  await holdingTurn('#3', async () => { said.push('ran again'); }, { onTurn: () => said.push('turn again') });
  assert.deepEqual(said, ['wait', 'turn', 'ran', 'ran again']);
});

// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
test('land test runs take turns round the boards, one each, from the board after the last served', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { site: '/a', key: 'a/1' });
  await first.started;
  const runs = [];
  for (const [card, site] of [['#2', '/a'], ['#3', '/a'], ['#4', '/b']]) {
    const run = waiting(card, { site, key: `${site.slice(1)}/${card.slice(1)}` }, order);
    await run.waits;
    runs.push(run);
  }
  first.release();
  await Promise.all([first.done, ...runs.map((r) => r.done)]);
  assert.deepEqual(order, ['#4', '#2', '#3'], 'board a asked first twice, but b had the next turn');
});
