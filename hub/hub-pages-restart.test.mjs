// A change to the hub's own pages while the hub stops.
// docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md
import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { freePorts } from '../shared/test-helpers.mjs';
import { readTasksInProgress, setTasksInProgress } from '../shared/hub-settings.mjs';

const SETTING = '/_hub/settings/tasks-in-progress';
const FORM = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' };

// The page's own BoardUI.hubChange (board/public/ui.js), its requests sent to base through fetched.
function pageUI(base, fetched, /** @type {Function} */ timer = setTimeout) {
  const context = vm.createContext({ setTimeout: timer, clearTimeout,AbortController, navigator: { onLine: true }, location: { hostname: 'mac.ts.net' },
    fetch: (url, init) => fetched(base + url, init) });
  context.globalThis = context;
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js']) vm.runInContext(fs.readFileSync(new URL(`../board/public/${file}`, import.meta.url), 'utf8'), context);
  return context.BoardUI;
}

// A hub that stays stopping until finish(): its one board server exits only then, as one with a send under way does.
async function stoppingHub(t, options = {}) {
  fs.rmSync(web, { recursive: true, force: true });
  const signals = await serverSignals(t);
  const server = path.join(home, 'busy-server.mjs');
  write(server, `import http from 'node:http';
let stopping = false;
let done = false;
http.createServer((req, res) => {
  res.end('ok');
  if (req.url !== '/finish') return;
  done = true;
  if (stopping) process.exit(0);
}).listen(Number(process.env.PORT), '127.0.0.1');
process.once('SIGTERM', () => { stopping = true; if (done) process.exit(0); });
`);
  const [port] = await freePorts(1);
  write(path.join(web, 'manifest.json'), { version: 1, sites: { shop: { title: 'Shop', dir: home, port, cmd: [process.execPath, ...signals.args, server] } } });
  const hub = await inProcessHub(t, { codeRestarts: false, ...options });
  await hub.reconcile();
  await signals.up();
  await setTasksInProgress(3, home);
  return { hub, finish: () => fetch(`http://127.0.0.1:${port}/finish`) };
}

test('a hub setting saved while the hub stops goes through once it is back, and once only', async (t) => {
  const { hub, finish } = await stoppingHub(t);
  const answers = [];
  let turnedAway;
  const refused = new Promise((resolve) => { turnedAway = resolve; });
  // The page's pause before it looks for the hub again ends once the next one is up.
  let nextUp;
  const up = new Promise((resolve) => { nextUp = resolve; });
  const ui = pageUI(hub.base, async (url, init) => {
    const res = await fetch(url, init);
    if (url.endsWith(SETTING)) { answers.push(res.status); turnedAway(); }
    return res;
  }, (fn) => up.then(fn));
  const closed = hub.close();
  const saved = ui.hubChange(SETTING, { headers: FORM, body: 'value=7' });
  await refused;
  assert.equal(readTasksInProgress(home), 3, 'nothing is done');
  assert.equal((await fetch(`${hub.base}/_hub/status.json`)).status, 200, 'a read is answered');
  await finish();
  await closed;
  await inProcessHub(t, { port: hub.port, codeRestarts: false });
  nextUp();
  assert.equal((await saved).status, 200);
  assert.equal(readTasksInProgress(home), 7);
  assert.deepEqual(answers, [503, 200]);
});

test('a stopping hub turns away each change to its own pages, an MCP call in words', async (t) => {
  const { hub, finish } = await stoppingHub(t);
  const closed = hub.close();
  const refused = await fetch(`${hub.base}${SETTING}`, { method: 'POST', headers: FORM, body: 'value=7' });
  assert.deepEqual([refused.status, refused.headers.get('x-kickflip-restarting')], [503, '1']);
  const removed = await fetch(`${hub.base}/_hub/devices/x`, { method: 'DELETE' });
  assert.equal(removed.headers.get('x-kickflip-restarting'), '1');
  const call = await (await fetch(`${hub.base}/_hub/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'boards', arguments: {} } }) })).json();
  assert.deepEqual([call.id, call.result.isError], [4, true]);
  assert.match(call.result.content[0].text, /restarting/);
  await finish();
  await closed;
});

test('a change begun before the stop is finished before the hub closes', async (t) => {
  // signedIn is asked just before the hub takes the request up.
  let arrived;
  const begun = new Promise((resolve) => { arrived = resolve; });
  const { hub, finish } = await stoppingHub(t, { signedIn: (req) => { if (req.url === SETTING) arrived(); return true; } });
  const req = http.request(`${hub.base}${SETTING}`, { method: 'POST', headers: { ...FORM, 'content-length': '7' } });
  const answered = new Promise((resolve, reject) => { req.on('response', (res) => { res.resume(); resolve(res.statusCode); }); req.on('error', reject); });
  req.write('value');
  await begun;
  let settledYet = false;
  const settled = hub.settled().then(() => { settledYet = true; });
  await fetch(`${hub.base}/_hub/status.json`);
  assert.equal(settledYet, false, 'what the stop waits for includes the change');
  const closed = hub.close();
  await finish();
  req.end('=8');
  assert.equal(await answered, 200);
  await settled;
  await closed;
  assert.equal(readTasksInProgress(home), 8);
});

test('a change whose connection dropped is not sent twice', async (t) => {
  let got = 0;
  const server = http.createServer((req) => { got++; req.socket.destroy(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => server.close());
  const ui = pageUI(`http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`,(url, init) => fetch(url, init));
  await assert.rejects(ui.hubChange(SETTING, { headers: FORM, body: 'value=7' }));
  assert.equal(got, 1);
});
