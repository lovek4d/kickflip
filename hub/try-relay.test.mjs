// The relay on a build's try port (try-relay.mjs), over an app in this process: hub/try.test.mjs runs it end to end.
import { inProcessHub } from './hub-fixture.mjs';
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { appHeaders, createRelay, listenOn } from './try-relay.mjs';
import * as tailnet from '../shared/fake-tailnet.mjs';

const post = (hub, headers) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: hub.port, path: '/_hub/build', method: 'POST', headers: { ...headers, 'content-type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', reject);
  req.end('{}');
});

test('a request the try relay hands to a hub is refused by its loopback-only routes, as a local process’s is not', async (t) => {
  const hub = await inProcessHub(t);
  const visitor = { headers: { host: 'studio.tail1234.ts.net:8500', origin: 'https://studio.tail1234.ts.net:8500', 'content-length': '2' } };
  assert.equal(await post(hub, appHeaders(visitor, hub.port)), 403);
  const noOrigin = { headers: { host: 'studio.tail1234.ts.net:8500', 'content-length': '2' } };
  assert.equal(await post(hub, appHeaders(noOrigin, hub.port)), 403);
  assert.notEqual(await post(hub, { host: `127.0.0.1:${hub.port}` }), 403, 'a local process still gets through');
});

// A relay in front of an app that answers what says of a request's headers, on a page and on an upgrade alike.
// → {port: the app's, page(headers) → [status, body], upgrade(headers) → the socket's text, or the status that refused it}
async function relayed(t, says, options = {}) {
  const app = http.createServer((req, res) => res.end(says(req.headers)));
  app.on('upgrade', (req, socket) => socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n' + says(req.headers)));
  await listenOn(app, 0, assert.fail);
  const { port } = /** @type {import('node:net').AddressInfo} */ (app.address());
  const relay = createRelay({ port, https: 8500 }, { gate: async () => 'owner', signedIn: () => true, hubAddress: async () => 'https://mac.ts.net/', log: assert.fail, ...options });
  await listenOn(relay, 0, assert.fail);
  t.after(() => { for (const server of [relay, app]) { server.close(); server.closeAllConnections(); } });
  const ask = (headers) => new Promise((resolve, reject) => {
    const read = (stream, done, body = '') => { stream.on('data', (chunk) => { body += chunk; }); stream.on('end', () => done(body)); };
    const request = http.request({ host: '127.0.0.1', port: /** @type {import('node:net').AddressInfo} */ (relay.address()).port, agent: false, headers });
    request.on('error', reject);
    request.on('response', (res) => read(res, (body) => resolve([res.statusCode, body])));
    request.on('upgrade', (_res, socket, head) => read(socket, (body) => { socket.destroy(); resolve(body); }, head.toString()));
    request.end();
  });
  return { port, page: ask, upgrade: async (headers) => { const answer = await ask({ connection: 'Upgrade', upgrade: 'test', ...headers }); return Array.isArray(answer) ? answer[0] : answer; } };
}

test('the relay hands the app an owner’s request without the tailnet proxy’s identity headers, so a gated demo hub behind it serves it', async (t) => {
  const identity = [...tailnet.identityHeaders, 'x-forwarded-for'];
  const { page, upgrade } = await relayed(t, (headers) => `identity: ${identity.filter((name) => name in headers)}`);
  const phone = Object.fromEntries(identity.map((name) => [name, 'lovek4d@github']));
  assert.deepEqual(await page(phone), [200, 'identity: ']);
  assert.equal(await upgrade(phone), 'identity: ');
});

test('the relay hands the app the loopback address it dials as Host and Origin, so a build that answers only its own address serves the owner', async (t) => {
  const { port, page, upgrade } = await relayed(t, (headers) => [headers.host, headers.origin, headers['x-forwarded-host']].join(' '));
  const visitor = { host: 'studio.tail1234.ts.net:8500', origin: 'https://studio.tail1234.ts.net:8500' };
  const own = `127.0.0.1:${port} http://127.0.0.1:${port} studio.tail1234.ts.net:8500`;
  assert.deepEqual(await page(visitor), [200, own]);
  assert.equal(await upgrade(visitor), own);
});

// docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md
test("the relay needs the owner's sign-in cookie, and the app never gets it", async (t) => {
  const signedIn = (req) => String(req.headers.cookie || '').includes('kickflip_owner=good');
  const { page, upgrade } = await relayed(t, (headers) => `cookie=${headers.cookie || ''}`, { signedIn });
  const [status, body] = await page({ accept: 'text/html' });
  assert.equal(status, 401);
  assert.match(body, /Sign in on the hub first\./);
  assert.match(body, /href="https:\/\/mac\.ts\.net\/"/);
  assert.doesNotMatch(body, /<form|\/_hub\/sign-in/);
  assert.deepEqual(await page({ cookie: 'a=1; kickflip_owner=good' }), [200, 'cookie=a=1']);
  assert.equal(await upgrade({}), 401);
  assert.equal(await upgrade({ cookie: 'kickflip_owner=good; b=2' }), 'cookie=b=2');
});
