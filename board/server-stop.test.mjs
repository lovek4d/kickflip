import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog, freePorts } from '../shared/test-helpers.mjs';
import { RESTARTING } from '../shared/restarting.mjs';
import { serverWork } from './server-work.mjs';
import { inStopScope, pollPause, serverStops } from './stop-scope.mjs';

// docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md

function newSite() {
  const site = fs.mkdtempSync(path.join(home, 'stop-'));
  fs.mkdirSync(path.join(site, 'data'));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One' }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  return site;
}
const pings = (site) => eventLog(site).filter((e) => e.kind === 'ping').map((e) => e.data.title);
const ping = (base, title) => fetch(`${base}/_claude/events?board=0`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ping', title }) });
const running = async (base) => (await (await fetch(`${base}/_claude/running`)).json()).running;

// A ping the server has begun and waits on, its body half sent. finish() sends the rest. → the answer's status
async function partWay(base, title) {
  const body = JSON.stringify({ kind: 'ping', title });
  const req = http.request(`${base}/_claude/events?board=0`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } });
  const answered = once(req, 'response').then(([res]) => { res.resume(); return res.statusCode; });
  req.write(body.slice(0, 5));
  while (!(await running(base)).includes('POST /_claude/events'));
  return { finish: () => { req.end(body.slice(5)); return answered; } };
}

test('a change part-way done as the server stops is finished, one sent meanwhile is turned away with nothing done, and reads are answered', async (t) => {
  const site = newSite();
  const b = await startBoard(t, { site });
  await b.settled();
  const begun = await partWay(b.base, 'begun');
  let closed = false;
  const closing = b.close().then(() => { closed = true; });

  const refused = await ping(b.base, 'late');
  assert.deepEqual([refused.status, refused.headers.has(RESTARTING)], [503, true]);
  assert.match(await refused.text(), /Nothing was done/);
  assert.equal((await fetch(`${b.base}/api/board`)).status, 200);
  assert.deepEqual(await running(b.base), ['POST /_claude/events'], 'neither the refused change nor a read is waited on');
  assert.equal(closed, false);

  assert.equal(await begun.finish(), 200);
  await closing;
  assert.deepEqual(pings(site), ['begun']);
});

test('requests that keep coming, and an open live page, never hold the stop open', async (t) => {
  const site = newSite();
  const b = await startBoard(t, { site });
  await b.settled();
  const page = await fetch(`${b.base}/api/stream`);
  const begun = await partWay(b.base, 'begun');
  let closed = false;
  const closing = b.close().then(() => { closed = true; });
  // Two of each always in flight, until the server is gone. under resolves once they have gone round a few times.
  let rounds = 0;
  let under;
  const wellUnder = new Promise((resolve) => { under = resolve; });
  const steady = Array.from({ length: 2 }, async () => {
    while (!closed) {
      await Promise.all([ping(b.base, 'late'), fetch(`${b.base}/api/board`)].map((r) => r.then((x) => x.text()).catch(() => {})));
      if (++rounds === 6) under();
    }
  });
  await wellUnder;
  assert.equal(await begun.finish(), 200);
  await closing;
  await Promise.all(steady);
  await page.body?.cancel().catch(() => {});
  assert.deepEqual(pings(site), ['begun']);
});

test('a board server with nothing under way exits at once, and a second SIGTERM leaves a change to finish', async (t) => {
  const start = async () => {
    const site = newSite();
    const [port] = await freePorts(1);
    const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url)), site], {
      env: { ...process.env, PORT: String(port), KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true' }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    t.after(() => server.kill('SIGKILL'));
    let out = '';
    server.stdout.on('data', (chunk) => { out += chunk; });
    while (!out.includes('site on http')) await once(server.stdout, 'data');
    return { site, server, base: `http://127.0.0.1:${port}`, exit: once(server, 'exit') };
  };
  const idle = await start();
  idle.server.kill('SIGTERM');
  assert.deepEqual(await idle.exit, [0, null]);

  const busy = await start();
  const begun = await partWay(busy.base, 'begun');
  busy.server.kill('SIGTERM');
  while ((await ping(busy.base, 'late')).status !== 503);
  busy.server.kill('SIGTERM');
  assert.ok((await running(busy.base)).includes('POST /_claude/events'), 'beside any check of its start still going');
  await begun.finish();
  assert.deepEqual(await busy.exit, [0, null]);
  assert.ok(pings(busy.site).includes('begun'));
});

test('a stopping server starts no pass of its own, and waits for one it began with what that starts', async () => {
  const work = serverWork();
  const ran = [];
  let release;
  const began = new Promise((resolve) => {
    const slow = work.pass('Slow check', async () => {
      await new Promise((go) => { release = go; resolve(undefined); });
      work.track(new Promise((go) => { setImmediate(go); }).then(() => ran.push('what it started')), { name: 'its follow-up' });
    });
    slow();
  });
  const other = work.pass('Other check', async () => { ran.push('other'); });
  await began;
  work.stop();
  await other();
  assert.deepEqual([ran, work.names()], [[], ['Slow check']]);
  const finished = work.finished();
  release();
  await finished;
  assert.deepEqual([ran, work.names()], [['what it started'], []]);
});

test("a command that waits ends its wait as its server stops, and outside a server waits its time", async () => {
  const stop = new AbortController();
  const waiting = inStopScope(stop.signal, () => pollPause(60_000));
  const told = inStopScope(stop.signal, () => serverStops());
  stop.abort();
  await assert.rejects(waiting, /the board is restarting, so this wait ended early/);
  await told;
  await assert.rejects(inStopScope(stop.signal, () => pollPause(60_000)), /restarting/, 'one begun after the stop too');
  await pollPause(1);
});
