// [A board's row says only working, thinking or idle](../docs/adr/2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md)
import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freePorts } from '../shared/test-helpers.mjs';

// [The sidebar is one card per board](../docs/adr/2026-12-31-1640-the-sidebar-is-one-card-per-board.md)
test("a board whose server goes down reads down at once and through the looks it misses, and shows as a red line, until it answers again", async (t) => {
  const signals = await serverSignals(t);
  const pkg = path.join(home, 'pkg');
  const buildingSince = '2026-12-21T11:55:00.000Z';
  write(path.join(pkg, 'board', 'server.mjs'), `import http from 'node:http';
http.createServer((req, res) => res.end(JSON.stringify({ items: [], building: true, buildingSince: '${buildingSince}' }))).listen(Number(process.env.PORT), '127.0.0.1');
`);
  const dir = path.join(web, 'sites', 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  const [port] = await freePorts(1);
  write(path.join(web, 'manifest.json'), { version: 1, sites: {
    shop: { title: 'Shop', dir, port, owner: { session: 's1', repo: home }, cmd: [process.execPath, ...signals.args, path.join(pkg, 'board', 'server.mjs'), dir] },
  } });
  const clock = { ms: Date.parse('2026-12-21T12:00:00Z') };
  const hub = await inProcessHub(t, { now: () => clock.ms, codeRestarts: false, backoff: () => 60_000 });
  const read = async () => {
    const { sites: [row], faults } = await (await fetch(`${hub.base}/_hub/sidebar.json`)).json();
    return [row.state, row.sub, faults];
  };
  const working = { shape: 'pulse', colour: 'orange', word: 'working', since: buildingSince };

  // The 15-second look runs only while a page holds the stream.
  const page = new AbortController();
  t.after(() => page.abort());
  // Read to the end, since fetch drops the connection of a response nobody reads.
  (await fetch(`${hub.base}/_hub/stream`, { signal: page.signal })).body?.pipeTo(new WritableStream()).catch(() => {});

  await hub.reconcile();
  const pid = await signals.up();
  await hub.reconcile();
  assert.deepEqual(await read(), ['up', { status: working, stale: false, chips: null }, []]);

  const wentDown = new Date(clock.ms).toISOString();
  process.kill(pid, 'SIGKILL');
  await hub.logged(/^shop exited/);
  const line = [{ kind: 'down', route: 'shop', title: 'Shop', since: wentDown, words: { head: 'Shop is down', says: 'its server isn’t running', tap: { label: 'Open Shop', href: '/shop/' } } }];
  const down = ['down', { status: { shape: 'dot', colour: 'red', word: 'down', since: wentDown }, stale: false, chips: null }, line];
  assert.deepEqual(await read(), down);
  for (let missed = 0; missed < 2; missed++) {
    clock.ms += 15_000;
    await hub.look();
  }
  assert.deepEqual(await read(), down);

  clock.ms += 45_000;
  await hub.reconcile();
  await signals.up();
  await hub.reconcile();
  assert.deepEqual(await read(), ['up', { status: working, stale: false, chips: null }, []]);
});
