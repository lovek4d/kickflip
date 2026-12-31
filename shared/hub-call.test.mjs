// [One module calls the hub](../docs/adr/2026-12-31-0416-one-module-calls-the-hub.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { callHub, hubAddress, hubPort, hubStatus } from './hub-call.mjs';
import { RESTARTING_WORDS, refuseRestarting } from './restarting.mjs';
import { inStopScope } from '../board/stop-scope.mjs';
import { ownPage } from '../hub/own-pages.mjs';

process.env.KICKFLIP_HUB_AGAIN_MS = '0';

// A hub that answers each request with answer(req, res, body). → {port, asked: [[method, url, body]]}
async function stubHub(t, answer) {
  const asked = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { asked.push([req.method, req.url, body]); answer(req, res, body); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => server.close());
  return { port: /** @type {import('node:net').AddressInfo} */ (server.address()).port, asked };
}
const say = (res, status, body) => res.writeHead(status).end(body);

test("the hub's port is KICKFLIP_HUB_PORT, else 4500, on this host", () => {
  assert.equal(hubPort({}), 4500);
  assert.equal(hubPort({ KICKFLIP_HUB_PORT: '1234' }), 1234);
  assert.equal(hubAddress('/_hub/poll', 1234), 'http://127.0.0.1:1234/_hub/poll');
});

test('a call posts JSON and reads the JSON answer, and a call with nothing to post is a GET', async (t) => {
  const { port, asked } = await stubHub(t, (req, res) => say(res, req.method === 'POST' ? 201 : 200, '{"done":true}'));
  assert.deepEqual(await callHub('/_hub/x', { port, post: { route: 'shop' } }), { ok: true, status: 201, body: { done: true } });
  assert.deepEqual(await callHub('/_hub/y', { port }), { ok: true, status: 200, body: { done: true } });
  assert.deepEqual(asked, [['POST', '/_hub/x', '{"route":"shop"}'], ['GET', '/_hub/y', '']]);
});

test("an answer that isn't JSON is a failure that carries its words", async (t) => {
  const answers = { '/text': [500, 'boom'], '/empty': [404, ''], '/page': [200, '<h1>another server</h1>'] };
  const { port } = await stubHub(t, (req, res) => say(res, .../** @type {[number, string]} */ (answers[req.url])));
  assert.deepEqual(await callHub('/text', { port }), { ok: false, status: 500, body: { error: 'boom' } });
  assert.deepEqual(await callHub('/empty', { port }), { ok: false, status: 404, body: { error: 'the hub answered 404' } });
  // A 2xx that isn't the hub's JSON is passed on as a bad gateway.
  assert.deepEqual(await callHub('/page', { port }), { ok: false, status: 502, body: { error: '<h1>another server</h1>' } });
});

test('a change a restarting hub turns away is sent again once the hub answers', async (t) => {
  let posts = 0;
  const { port, asked } = await stubHub(t, (req, res) => {
    if (req.method === 'GET') return say(res, 200, '{"sites":[]}');
    if (++posts < 3) return refuseRestarting(req, res);
    say(res, 200, '{"done":true}');
  });
  assert.deepEqual(await callHub('/_hub/x', { port, post: {} }), { ok: true, status: 200, body: { done: true } });
  assert.deepEqual(asked.map(([method, url]) => `${method} ${url}`), [
    'POST /_hub/x', 'GET /_hub/status.json', 'POST /_hub/x', 'GET /_hub/status.json', 'POST /_hub/x',
  ]);
});

test('a hub that stays restarting gives its words in the end', async (t) => {
  const { port } = await stubHub(t, (req, res) => (req.method === 'GET' ? say(res, 200, '{"sites":[]}') : refuseRestarting(req, res)));
  assert.deepEqual(await callHub('/_hub/x', { port, post: {} }), { ok: false, status: 503, body: { error: RESTARTING_WORDS } });
});

// A hub that is stopping as its first change arrives, which its own pages' door (../hub/own-pages.mjs) turns away, and
// the next hub after it.
const restartingOnce = (t) => {
  let stopping = true;
  return stubHub(t, (req, res) => {
    if (req.method === 'GET') return say(res, 200, '{"sites":[]}');
    if (!stopping) return say(res, 202, '{"done":true}');
    stopping = false;
    return ownPage(req, res, new URL(req.url, 'http://hub'), { stopping: true, track: (work) => work }, async () => {});
  });
};

test('a Build or a Pull tapped as the hub restarts is sent again to the next one', async (t) => {
  for (const path of ['/_hub/build', '/_hub/pull']) {
    const { port } = await restartingOnce(t);
    assert.deepEqual(await callHub(path, { port, post: { route: 'shop' } }), { ok: true, status: 202, body: { done: true } }, path);
  }
});

test('a Kill a stopping hub turns away is refused for good, as the next one may have started a build since', async (t) => {
  const { port, asked } = await restartingOnce(t);
  // A 4xx with its reason is what a page takes as a refusal, and sends no more (../board/public/ui.js refusedWhy).
  assert.deepEqual(await callHub('/_hub/kill', { port, post: { route: 'shop', key: 't/A1' } }),
    { ok: false, status: 409, body: { error: 'The hub is restarting, so nothing was killed. Kill it again if it still runs.' } });
  assert.equal(asked.length, 1);
});

// A board's own stop waits for what it has under way, and the hub's waits for the board's.
test('a server that is stopping passes the refusal on at once', async (t) => {
  const stop = new AbortController();
  const { port, asked } = await stubHub(t, (req, res) => {
    if (req.method === 'GET') return say(res, 200, '{"sites":[]}');
    stop.abort();
    return refuseRestarting(req, res);
  });
  assert.deepEqual(await inStopScope(stop.signal, () => callHub('/_hub/build', { port, post: {} })),
    { ok: false, status: 503, body: { error: RESTARTING_WORDS } });
  assert.equal(asked.length, 1);
});

test('nothing listening rejects, and reads as no hub', async () => {
  // Port 1 is one fetch won't connect to.
  await assert.rejects(callHub('/_hub/x', { port: 1 }));
  assert.equal(await hubStatus({ port: 1 }), null);
});

test("hubStatus is the hub's status, or null for another server's answer", async (t) => {
  let body = '{"sites":[]}';
  const { port } = await stubHub(t, (req, res) => say(res, 200, body));
  assert.deepEqual(await hubStatus({ port }), { sites: [] });
  body = '{"unrelated":true}';
  assert.equal(await hubStatus({ port }), null);
});
