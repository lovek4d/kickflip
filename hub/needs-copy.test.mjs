import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { needsCopies } from './needs-copy.mjs';

// A board's GET /_claude/needs: asks counts the reads, count is what it answers, failing makes it answer 500, and
// hold() keeps each later answer back until the function it returns is called.
async function board(t) {
  let held = null;
  const state = { asks: 0, count: 1, failing: false };
  const server = http.createServer(async (req, res) => {
    state.asks += 1;
    const { count, failing } = state;
    await held;
    res.writeHead(failing ? 500 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [], actionNeeded: count }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => { server.closeAllConnections(); server.close(); });
  state.hold = () => { let release; held = new Promise((resolve) => { release = resolve; }); return () => { held = null; release(); }; };
  state.row = { route: 'a', owner: {}, port: /** @type {import('node:net').AddressInfo} */ (server.address()).port, state: 'up' };
  return state;
}

// The hub's needs copies on a clock the test moves. look and read answer the board's row.
function hub(b) {
  let now = 1_000_000;
  const waiting = needsCopies({ clock: () => now });
  const read = async (options) => (await waiting([b.row], options)).get('a');
  return { read, look: () => { now += 15_000; return read({ look: true }); }, pass: (ms) => { now += ms; } };
}

test('every 15-second look asks the board, and reads between looks share its answer', async (t) => {
  const b = await board(t);
  const h = hub(b);
  await h.look();
  b.count = 2;
  for (let i = 0; i < 10; i++) assert.equal((await h.read()).count, 1);
  assert.equal(b.asks, 1);
  assert.equal((await h.look()).count, 2);
  assert.equal(b.asks, 2);
});

test('one missed look stays in colour, two in a row gray, and a good answer clears it', async (t) => {
  const b = await board(t);
  const h = hub(b);
  await h.look();
  b.failing = true;
  const once = await h.look();
  assert.deepEqual([once.count, once.stale], [1, undefined]);
  for (let i = 0; i < 3; i++) assert.equal((await h.read()).stale, undefined, 'a read between looks is no miss');
  const twice = await h.look();
  assert.deepEqual([twice.count, twice.stale], [1, true]);
  b.failing = false;
  assert.equal((await h.look()).stale, undefined);
  b.failing = true;
  assert.equal((await h.look()).stale, undefined, 'the good answer started the count again');
});

test('a board that is down grays on the second look, is never asked, and is asked at once when it is back', async (t) => {
  const b = await board(t);
  const h = hub(b);
  await h.look();
  b.row.state = 'down';
  assert.equal((await h.look()).stale, undefined);
  assert.equal((await h.look()).stale, true);
  assert.equal(b.asks, 1);
  b.row.state = 'up';
  assert.equal((await h.read()).stale, undefined);
  assert.equal(b.asks, 2);
});

test("a board's change replaces the copy between looks, and its failed ask counts as no look", async (t) => {
  const b = await board(t);
  const h = hub(b);
  await h.look();
  b.count = 3;
  assert.equal((await h.read({ fresh: new Set(['a']) })).count, 3);
  assert.equal((await h.read()).count, 3);
  assert.equal(b.asks, 2);
  b.failing = true;
  await h.look();
  for (let i = 0; i < 3; i++) assert.equal((await h.read({ fresh: true })).stale, undefined);
  assert.equal((await h.look()).stale, true);
  b.failing = false;
  assert.equal((await h.read({ fresh: true })).stale, undefined, "a change's good answer clears it");
});

test('a read asks again for a copy older than one look, as with no page open', async (t) => {
  const b = await board(t);
  const h = hub(b);
  await h.read();
  h.pass(14_999);
  await h.read();
  assert.equal(b.asks, 1);
  b.count = 4;
  h.pass(1);
  assert.equal((await h.read()).count, 4);
  assert.equal(b.asks, 2);
});

test('a look and reads at once share one ask, and a change during it asks again', async (t) => {
  const b = await board(t);
  const h = hub(b);
  const release = b.hold();
  const together = [h.look(), h.read(), h.read()];
  release();
  await Promise.all(together);
  assert.equal(b.asks, 1);
  const again = b.hold();
  const look = h.look();
  const change = h.read({ fresh: true });
  again();
  await Promise.all([look, change]);
  assert.equal(b.asks, 3);
});

test('a board that has never answered has nothing to show, and a site with no owning session is left out', async (t) => {
  const b = await board(t);
  b.failing = true;
  const h = hub(b);
  await h.look();
  assert.equal(await h.look(), null);
  b.row.owner = null;
  assert.equal(await h.read(), undefined);
});
