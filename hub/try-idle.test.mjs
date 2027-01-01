// Previews nobody is using stop while the Mac is busy, and a visit starts one again
// (docs/adr/2026-12-31-2209-a-busy-mac-stops-previews-nobody-is-using.md).
import { advance, clock, commit, git, kill, manager, manifest, relayOf, repo, setManager, setScript, signal, signals, start, state, tick, tryManager } from './try-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { connectedTo, IDLE_MS, idlePreviews } from './try-idle.mjs';

test('the previews to stop are those up, with nothing open and unused for 10 minutes, the longest unused first', () => {
  const now = 100 * IDLE_MS;
  const preview = (name, more) => ({ name, ready: true, open: 0, used: now - IDLE_MS, ...more });
  const runs = [
    preview('ten minutes'),
    preview('longest', { used: now - 5 * IDLE_MS }),
    preview('used just now', { used: now - IDLE_MS + 1 }),
    preview('a connection is open', { open: 1 }),
    preview('still building, or an app build, which is never up', { ready: false }),
    preview('being stopped', { stopped: true }),
    preview('exiting', { ending: Promise.resolve() }),
  ];
  assert.deepEqual(idlePreviews(runs, now).map((run) => run.name), ['longest', 'ten minutes']);
});

test('a preview is in use while a process other than the hub is connected to its app’s port', async () => {
  const lists = (stdout) => async () => ({ stdout });
  const client = (pid) => `p${pid}\nn127.0.0.1:55000->127.0.0.1:3000\n`;
  assert.equal(await connectedTo(3000, lists(client(process.pid + 1))), true);
  assert.equal(await connectedTo(3000, lists(client(process.pid))), false, 'the relay’s own');
  assert.equal(await connectedTo(3000, lists(`p1\nn127.0.0.1:3000->127.0.0.1:55000\n`)), false, 'the app’s end of the relay’s');
  assert.equal(await connectedTo(3000, async () => { throw Object.assign(new Error('none'), { code: 1 }); }), false, 'lsof lists none');
});

const SERVE = `require('node:http').createServer((req, res) => res.end('the app'))
  .on('upgrade', (req, socket) => socket.write('HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: t\\r\\n\\r\\n'))
  .listen(0, '127.0.0.1', function () { console.log('port ' + this.address().port); });`;

let busy;
function hub() {
  busy = false;
  setManager(tryManager({ now: () => clock, busy: () => busy, manifestNow: () => manifest, log() {} }));
}
// A request to the try port's relay, a page's unless accept says otherwise. → {status, body}
const visit = (accept = 'text/html') => new Promise((resolve, reject) => {
  http.get(relayOf(8500), { agent: false, headers: { accept } }, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});
const liveReload = () => new Promise((resolve, reject) => {
  const request = http.request(relayOf(8500), { agent: false, headers: { connection: 'Upgrade', upgrade: 't' } });
  request.on('upgrade', (res, socket) => resolve(socket)).on('error', reject).end();
});
const card = () => state().cards['w/A1'];
const leftTenMinutes = async () => { advance(IDLE_MS); busy = true; await tick(); };

test('a busy Mac stops a preview nobody has used, keeps its link, and a visit to it starts it again', async () => {
  hub();
  // The app says when the relay has let its connection go.
  const left = await signals();
  setScript(`${SERVE.slice(0, -1)}.on('upgrade', (req, socket) => socket.resume().on('end', () => { ${signal(left, 'left')} }));`);
  await start();
  await manager.settled();
  advance(IDLE_MS);
  await tick();
  assert.equal(card().asleep, undefined, 'the Mac reads normal');
  const socket = await liveReload();
  await leftTenMinutes();
  assert.equal(card().asleep, undefined, 'an open connection is use');
  socket.destroy();
  await left.next();
  await leftTenMinutes();
  assert.ok(card().asleep);
  assert.deepEqual([card().state, card().https], ['ready', 8500], 'its button reads as it did and its link stays');
  assert.equal(manager.lookup('orch', 'A1', { manifest }), null, 'its server is gone');

  assert.equal((await visit('application/json')).status, 503);
  assert.equal(card().state, 'ready', 'only a page visit starts it');
  const up = manager.next('w/A1', 'ready');
  const page = await visit();
  assert.equal(page.status, 503);
  assert.match(page.body, /Starting…/);
  await up;
  await manager.settled();
  assert.deepEqual(await visit(), { status: 200, body: 'the app' });
  assert.equal(card().asleep, undefined);

  advance(IDLE_MS - 1);
  await tick();
  assert.equal(card().asleep, undefined, 'used less than 10 minutes ago');
  advance(1);
  await tick();
  assert.ok(card().asleep);
  assert.deepEqual(await kill(), { status: 'stopped' });
  assert.equal(card().state, undefined);
  await assert.rejects(visit(), /ECONNREFUSED/);
});

test('a stopped preview outlasts a hub restart, Main’s too, and an app’s install is left alone', async () => {
  hub();
  setScript(SERVE, repo);
  commit(repo);
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  await tick();
  await manager.settled();
  await leftTenMinutes();
  assert.deepEqual([state().main.state, Boolean(state().main.asleep), state().main.https], ['ready', true, 8500]);
  await tick();
  await manager.settled();
  assert.ok(state().main.asleep, 'no newer commit, so nothing builds it again');

  await manager.stop();
  hub();
  await tick();
  await manager.settled();
  assert.ok(state().main.asleep);
  const up = manager.next('main', 'ready');
  assert.match((await visit()).body, /Starting…/);
  await up;
  await manager.settled();
  assert.deepEqual(await visit(), { status: 200, body: 'the app' });

  setScript('process.exit(0);');
  await start();
  await manager.settled();
  await leftTenMinutes();
  assert.deepEqual([card().state, card().asleep], ['ready', undefined]);
});
