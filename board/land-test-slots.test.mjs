import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { holdingTestSlot, moveQueuedLand } from './land-queue.mjs';
import { MAX_LAND_TESTS, readLandTests, setLandTests } from '../shared/hub-settings.mjs';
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
  const done = holdingTestSlot(card, async () => { started.open(); await release.opened; }, opts);
  return { started: started.opened, release: release.open, done };
}
// A run that waits for a slot; waits resolves with the card it waits for.
function waiting(card, opts, order) {
  const waits = gate();
  const done = holdingTestSlot(card, async () => { order?.push(card); }, { ...opts, onWait: (who) => waits.open(who) });
  return { waits: waits.opened, done };
}

// docs/adr/2026-11-16-0700-land-test-runs-take-turns-on-the-host.md
test('land test runs go one at a time by default, in the order asked, each saying whom it waits for', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { slots: 1 });
  await first.started;
  const second = waiting('#2', { slots: 1 }, order);
  assert.equal(await second.waits, '#1');
  const third = waiting('#3', { slots: 1 }, order);
  assert.equal(await third.waits, '#2');
  first.release();
  await Promise.all([first.done, second.done, third.done]);
  assert.deepEqual(order, ['#2', '#3']);
});

test('a setting of two lets two run at once and holds the third', async (t) => {
  home(t);
  const one = held('#1', { slots: 2 });
  const two = held('#2', { slots: 2 });
  await Promise.all([one.started, two.started]);
  const third = waiting('#3', { slots: 2 });
  await third.waits;
  one.release();
  two.release();
  await Promise.all([one.done, two.done, third.done]);
});

test('a bumped land test run goes ahead of the ones asked before it', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { slots: 1 });
  await first.started;
  const second = waiting('#2', { slots: 1, site: '/s', key: 'w/2' }, order);
  await second.waits;
  const third = waiting('#3', { slots: 1, site: '/s', key: 'w/3' }, order);
  await third.waits;
  assert.equal(moveQueuedLand('/s', 'w/3', '2026-11-16T10:00:00.000Z'), 1);
  first.release();
  await Promise.all([first.done, second.done, third.done]);
  assert.deepEqual(order, ['#3', '#2']);
});

// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md
test('bumped land test runs go earliest bump first, as every queue takes them', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { slots: 1 });
  await first.started;
  const runs = [];
  for (const [card, bump] of [['#2', null], ['#3', '2026-11-16T11:00:00.000Z'], ['#4', '2026-11-16T10:00:00.000Z']]) {
    const run = waiting(card, { slots: 1, site: '/s', key: `w/${card.slice(1)}`, first: bump }, order);
    await run.waits;
    runs.push(run);
  }
  first.release();
  await Promise.all([first.done, ...runs.map((r) => r.done)]);
  assert.deepEqual(order, ['#4', '#3', '#2']);
});

// [Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)
test('a land waiting for the turn runs before a hand-back that asked before or after it; a blocked task goes last and a bumped one first', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { slots: 1 });
  await first.started;
  const runs = [];
  for (const { card, ...ask } of [
    { card: 'blocked check', check: true, blocked: true },
    { card: 'check', check: true },
    { card: 'blocked land', blocked: true },
    { card: 'land' },
    { card: 'later check', check: true },
    { card: 'bumped check', check: true, first: '2026-11-16T10:00:00.000Z' },
  ]) {
    const run = waiting(card, { slots: 1, site: '/s', key: `w/${card}`, ...ask }, order);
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
  const first = held('#1', { slots: 1 });
  await first.started;
  const landing = waiting('#2', { slots: 1, site: '/s', key: 'w/2' }, order);
  await landing.waits;
  const check = waiting('#3', { slots: 1, site: '/s', key: 'w/3', check: true }, order);
  await check.waits;
  assert.equal(moveQueuedLand('/s', 'w/3', '2026-11-16T10:00:00.000Z'), 0);
  first.release();
  await Promise.all([first.done, landing.done, check.done]);
  assert.deepEqual(order, ['#3', '#2']);
});

test('asks that arrive together never take more turns than there are', async (t) => {
  home(t);
  let running = 0;
  await Promise.all(Array.from({ length: 6 }, (_, i) => holdingTestSlot(`#${i}`, async () => {
    assert.equal(++running, 1);
    await new Promise(setImmediate);
    running--;
  }, { slots: 1, check: i % 2 === 0, first: i === 5 ? '2026-11-16T10:00:00.000Z' : null })));
});

test('a slot held by a process that is gone is taken over', async (t) => {
  const dir = home(t);
  const running = path.join(dir, '.claude', 'kickflip', 'landtest.running');
  fs.mkdirSync(running, { recursive: true });
  fs.writeFileSync(path.join(running, `000000000000001-000000-${2 ** 22 + 1}`), JSON.stringify({ card: '#9' }));
  let ran = false;
  await holdingTestSlot('#5', async () => { ran = true; }, { slots: 1 });
  assert.equal(ran, true);
  assert.deepEqual(fs.readdirSync(running), []);
});

test("the setting is the hub's one number: 1 unless it is saved as 1 to 99, whichever board saves or reads it", async (t) => {
  const dir = home(t);
  assert.equal(MAX_LAND_TESTS, 1);
  assert.equal(readLandTests(dir), 1);
  assert.equal(await setLandTests('3', dir), 3);
  assert.equal(readLandTests(dir), 3);
  await assert.rejects(() => setLandTests('0', dir), { status: 400 });
  await assert.rejects(() => setLandTests('100', dir), { status: 400 });
  await assert.rejects(() => setLandTests('1.5', dir), { status: 400 });
  assert.equal(readLandTests(dir), 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'kickflip', 'settings.json'), 'utf8')).landTests, 3);
});

// docs/adr/2026-11-18-1400-a-wait-line-goes-quiet-when-its-wait-is-over.md
test('a test run says its wait is over once it holds a slot, and says nothing when it never waited', async (t) => {
  home(t);
  const said = [];
  const first = held('#1', { slots: 1 });
  await first.started;
  const second = holdingTestSlot('#2', async () => { said.push('ran'); }, { slots: 1, onWait: () => { said.push('wait'); first.release(); }, onTurn: () => said.push('turn') });
  await Promise.all([first.done, second]);
  assert.deepEqual(said, ['wait', 'turn', 'ran']);
  await holdingTestSlot('#3', async () => { said.push('ran again'); }, { slots: 1, onTurn: () => said.push('turn again') });
  assert.deepEqual(said, ['wait', 'turn', 'ran', 'ran again']);
});

// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
test('land test runs take turns round the boards, one each, from the board after the last served', async (t) => {
  home(t);
  const order = [];
  const first = held('#1', { slots: 1, site: '/a', key: 'a/1' });
  await first.started;
  const runs = [];
  for (const [card, site] of [['#2', '/a'], ['#3', '/a'], ['#4', '/b']]) {
    const run = waiting(card, { slots: 1, site, key: `${site.slice(1)}/${card.slice(1)}` }, order);
    await run.waits;
    runs.push(run);
  }
  first.release();
  await Promise.all([first.done, ...runs.map((r) => r.done)]);
  assert.deepEqual(order, ['#4', '#2', '#3'], 'board a asked first twice, but b had the next turn');
});
