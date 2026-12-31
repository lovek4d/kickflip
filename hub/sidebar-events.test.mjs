// docs/adr/2026-12-25-1130-every-change-the-sidebar-draws-is-sent-as-it-is-made.md
// Each of the hub's passes, run in a real hub with a page open: what it changed reaches the page as it ends, once, with no
// 15-second look, and a pass that changed nothing sends nothing.
import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freePorts } from '../shared/test-helpers.mjs';

const calm = { load: 0, cores: 8, pressure: 'normal', swapped: 0, stall: null };
const usage = (five) => write(path.join(web, 'usage.json'), { claude: { at: new Date().toISOString(), five_hour: { used_percentage: five, resets_at: new Date(Date.now() + 3600_000).toISOString() } } });

// A page on the hub's stream. → {next(): the next sidebar's data, count(): how many have come}
async function openPage(t, hub) {
  const stop = new AbortController();
  t.after(() => stop.abort());
  const response = await fetch(`${hub.base}/_hub/stream`, { signal: stop.signal });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  let count = 0;
  return {
    count: () => count,
    async next() {
      for (;;) {
        const end = text.indexOf('\n\n');
        if (end < 0) {
          const { done, value } = await reader.read();
          assert.equal(done, false, 'the stream stays open');
          text += value;
          continue;
        }
        const block = text.slice(0, end);
        text = text.slice(end + 2);
        if (!block.startsWith('event: sidebar')) continue;
        count++;
        return JSON.parse(block.slice(block.indexOf('data: ') + 6));
      }
    },
  };
}

// A board server that notes each file it is told of.
async function toldBoard(t) {
  const told = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/_claude/changed') { told.push(JSON.parse(body).file); res.writeHead(204).end(); return; }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  // Resolves once it has been told n times, which the hub doesn't wait on.
  const heard = async (n) => { while (told.length < n) await new Promise((resolve) => setImmediate(resolve)); };
  return { port: /** @type {import('node:net').AddressInfo} */ (server.address()).port, told, heard };
}

test("a server's exit sends its row as down, and an owner's tap ends away, each with no pass run", async (t) => {
  const [port] = await freePorts(1);
  const signals = await serverSignals(t);
  const script = path.join(home, 'page', 'server.mjs');
  write(script, "import http from 'node:http';\nhttp.createServer((req, res) => res.end()).listen(Number(process.env.PORT), '127.0.0.1');\n");
  write(path.join(web, 'manifest.json'), { version: 1, sites: { page: { title: 'Page', dir: path.dirname(script), port, cmd: [process.execPath, ...signals.args, script] } } });
  const hub = await inProcessHub(t, { codeRestarts: false, backoff: () => 60_000 });
  await hub.reconcile();
  const pid = await signals.up();
  await hub.reconcile();
  const page = await openPage(t, hub);
  let data = await page.next();
  assert.deepEqual([data.sites[0].state, data.away], ['up', true]);

  process.kill(pid, 'SIGKILL');
  data = await page.next();
  assert.equal(data.sites[0].state, 'down');

  await fetch(`${hub.base}/_hub/presence`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  data = await page.next();
  assert.equal(data.away, false);
});

test("each pass's end sends what it changed once, tells the boards when the gate turns or GitHub was checked, and sends nothing for no change", async (t) => {
  const board = await toldBoard(t);
  const dir = path.join(web, 'sites', 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  write(path.join(web, 'manifest.json'), { version: 1, sites: {
    shop: { title: 'Shop', dir, port: board.port, cmd: [process.execPath, path.join(home, 'pkg', 'board', 'server.mjs'), dir] },
    docs: { title: 'Docs', dir: home, port: 9 },
  } });
  usage(10);
  let machine = calm;
  let answers = true;
  // The board's port reads held by this test, so the hub never starts its server.
  const hub = await inProcessHub(t, { codeRestarts: false, readMachine: () => machine, probe: async (port) => port === board.port || answers });
  await hub.reconcile();
  await hub.tick();
  board.told.length = 0;
  const page = await openPage(t, hub);
  await page.next();

  machine = { ...calm, load: 40 };
  await hub.tick();
  let data = await page.next();
  assert.deepEqual([data.pause.machine.state, data.pause.machine.busy], ['busy', true], 'busy from its first reading');
  await board.heard(1);
  assert.deepEqual(board.told, [path.join(dir, 'data')]);

  // Nothing changed: a second of these would come before the next change's.
  await hub.tick();
  await hub.reconcile();
  await hub.hung();

  machine = calm;
  await hub.tick();
  data = await page.next();
  assert.equal(data.pause.machine.busy, false);
  await board.heard(2);

  usage(95);
  await hub.tick();
  data = await page.next();
  assert.equal(data.pause.paused, true);
  await board.heard(3);

  answers = false;
  for (let i = 0; i < 3; i++) await hub.reconcile();
  data = await page.next();
  assert.equal(data.sites.find((s) => s.route === 'docs').state, 'down');

  // A stored fault of a branch no board watches any more, which the poll drops.
  write(path.join(web, 'main-ci.json'), { 'o/r@main': { repo: 'o/r', branch: 'main', workflow: 'test', url: 'https://github.com/o/r/runs/1', failure: null } });
  await hub.hung();
  data = await page.next();
  assert.ok(data.faults.some((f) => f.kind === 'main'));
  assert.equal(board.told.length, 3, 'only a gate that turned');
  await hub.poll();
  data = await page.next();
  assert.ok(!data.faults.some((f) => f.kind === 'main'));
  assert.equal(page.count(), 7, 'the first send and one a change');
  // [A change on a pull request wakes the orchestrator only through its own wait](../docs/adr/2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md)
  await board.heard(4);
  assert.deepEqual(board.told.slice(3), [path.join(dir, 'data', 'checked.json')], 'the GitHub check, once');
  assert.ok(fs.existsSync(path.join(web, 'machine-state.json')));
});
