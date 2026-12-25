import './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { RESTARTING, RESTARTING_WORDS, refuseRestarting } from '../shared/restarting.mjs';

// docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md
const { forwarder } = await import('./forward.mjs');

async function listening(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return /** @type {import('node:net').AddressInfo} */ (server.address()).port;
}
// A board server that keeps each body it takes; answer(req, res) sends its answer. → its site and the bodies
async function boardServer(t, answer = (req, res) => res.end('taken')) {
  const took = [];
  const port = await listening(t, (req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => { took.push(`${req.method} ${body}`.trim()); answer(req, res); });
  });
  return { took, site: { dir: '/x', port, cmd: ['node', 'board/server.mjs', '/x'] } };
}
// A hub in front of site, at up()'s answer. → post(path, body) and get(path) through it
async function hubFor(t, site, up, limits = {}) {
  const forward = forwarder({ up: async () => up(), down: (res) => { res.writeHead(502); res.end('down'); }, ...limits });
  const port = await listening(t, (req, res) => { forward(req, res, { route: 'shop', site, rest: req.url, headers: req.headers, vary: false }).catch(() => res.destroy()); });
  const base = `http://127.0.0.1:${port}`;
  return {
    post: (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
    get: (path) => fetch(base + path),
  };
}

test('a change a stopping server turns away waits for the new server, which gets it once and whole', async (t) => {
  const old = await boardServer(t, (req, res) => (req.method === 'POST' ? refuseRestarting(req, res) : res.end('read')));
  const next = await boardServer(t);
  let looks = 0;
  const hub = await hubFor(t, old.site, () => [old.site, null, null, next.site][Math.min(looks++, 3)]);
  assert.equal(await (await hub.get('/api/board')).text(), 'read', 'a read goes to the server that is stopping');
  const r = await hub.post('/_claude/events', '{"n":1}');
  assert.deepEqual([r.status, await r.text(), next.took], [200, 'taken', ['POST {"n":1}']]);
});

test('a change whose connection drops part-way is never sent again, since it may have been done', async (t) => {
  const board = await boardServer(t, (req) => req.socket.destroy());
  const hub = await hubFor(t, board.site, () => board.site);
  assert.equal((await hub.post('/_claude/events', '{}')).status, 502);
  assert.deepEqual(board.took, ['POST {}']);
});

test('a hub that is stopping itself, or whose wait is up, turns the change away for its sender to send again', async (t) => {
  const board = await boardServer(t);
  const stopping = await hubFor(t, board.site, () => undefined);
  const refused = await stopping.post('/api/read', '{}');
  assert.deepEqual([refused.status, refused.headers.has(RESTARTING), await refused.text()], [503, true, RESTARTING_WORDS]);
  const slow = await hubFor(t, board.site, () => null, { hold: 10, holdSend: 10 });
  assert.equal((await slow.post('/_claude/events', '{}')).headers.has(RESTARTING), true);
  assert.deepEqual(board.took, []);
});

test("an agent's tool call turned away is answered in words it reads as its tool's, and a list as an error", async (t) => {
  const board = await boardServer(t);
  const hub = await hubFor(t, board.site, () => undefined);
  const ask = async (message) => (await hub.post('/mcp/builder', JSON.stringify(message))).json();
  const call = await ask({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'builder_progress' } });
  assert.deepEqual(call, { jsonrpc: '2.0', id: 7, result: { isError: true, content: [{ type: 'text', text: RESTARTING_WORDS }] } });
  const list = await ask({ jsonrpc: '2.0', id: 8, method: 'tools/list' });
  assert.equal(list.error.message, RESTARTING_WORDS);
});
