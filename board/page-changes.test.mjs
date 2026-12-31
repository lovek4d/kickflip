// A change a page sends again (page-changes.mjs): it runs once, and never undoes a newer one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { pageChanges } from './page-changes.mjs';

const T0 = Date.parse('2026-12-26T12:00:00.000Z');
const iso = (s) => new Date(T0 + s * 1000).toISOString();

// A server whose every POST sets `value` to its body, or refuses one that reads "no". at.now is the server's clock.
async function serve(t) {
  const dir = tempDir('page-changes-');
  const at = { now: T0 + 600_000 };
  const changes = pageChanges(path.join(dir, 'page-changes.json'), { now: () => at.now });
  const state = { value: 'first', ran: [], wait: null };
  const server = http.createServer((req, res) => changes.take(req, res, async () => {
    let body = '';
    for await (const part of req) body += part;
    if (req.method === 'POST') {
      state.ran.push(body);
      await state.wait?.(body);
      if (body === 'no') { res.writeHead(400).end('{"error":"No."}'); return; }
      state.value = body;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ value: state.value }));
  }));
  await new Promise((up) => server.listen(0, '127.0.0.1', () => up(null)));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/`;
  const post = async (body, { id, setting, made }) => {
    const r = await fetch(url, { method: 'POST', body, headers: { 'x-kickflip-send': id, ...(setting ? { 'x-kickflip-setting': encodeURIComponent(setting) } : {}), ...(made ? { 'x-kickflip-made': made } : {}) } });
    return { status: r.status, changed: r.headers.get('x-kickflip-changed'), ...await r.json() };
  };
  return { state, changes, url, post, at, server };
}

test('a change sent again under its send id runs once, even while the first still runs', async (t) => {
  const { state, post, changes, server } = await serve(t);
  let go = () => {};
  const running = new Promise((started) => {
    state.wait = () => new Promise((resolve) => { go = () => resolve(null); started(null); });
  });
  const first = post('on', { id: 's1', setting: 'pause', made: iso(0) });
  await running;
  // The server's own listener runs before this one, so the repeat is in line behind the first by then.
  const arrived = once(server, 'request');
  const again = post('on', { id: 's1', setting: 'pause', made: iso(0) });
  await arrived;
  go();
  assert.equal((await first).value, 'on');
  assert.equal((await again).already, 'sent');
  assert.deepEqual(state.ran, ['on']);
  assert.equal(await changes.has('s1'), true);
});

test('an older change to a setting changes nothing once a newer one is in, and another setting is its own', async (t) => {
  const { state, post } = await serve(t);
  await post('newer', { id: 's2', setting: 'pause', made: iso(20) });
  const late = await post('older', { id: 's1', setting: 'pause', made: iso(10) });
  assert.deepEqual([late.status, late.already, state.value], [200, 'changed', 'newer']);
  assert.equal((await post('other', { id: 's3', setting: 'codex · on', made: iso(5) })).value, 'other');
});

test('an older change to a list still runs, on the hub as on a board, and one sent again runs once', async (t) => {
  const { state, post } = await serve(t);
  for (const list of ['/_hub/settings/rules', 'https://phone.example/shop/api/rules', 'api/reviewers']) {
    await post(`${list} newer`, { id: `${list} 1`, setting: list, made: iso(60) });
    assert.equal((await post(`${list} older`, { id: `${list} 2`, setting: list, made: iso(0) })).value, `${list} older`);
    assert.equal((await post(`${list} older`, { id: `${list} 2`, setting: list, made: iso(0) })).already, 'sent');
  }
  assert.equal(state.ran.length, 6);
});

test('a refused change leaves no trace, so it may come again', async (t) => {
  const { state, post, changes } = await serve(t);
  assert.equal((await post('no', { id: 's1', setting: 'pause', made: iso(30) })).status, 400);
  assert.equal(await changes.has('s1'), false);
  assert.equal((await post('yes', { id: 's2', setting: 'pause', made: iso(10) })).value, 'yes');
  assert.deepEqual(state.ran, ['no', 'yes']);
});

test('a time ahead of the server counts as now, and every answer tells the latest time taken', async (t) => {
  const { post, url, at } = await serve(t);
  const ahead = await post('on', { id: 's1', setting: 'pause', made: iso(99_999) });
  assert.equal(ahead.changed, iso(600));
  at.now += 1000;
  assert.equal((await post('off', { id: 's2', setting: 'pause', made: iso(601) })).value, 'off');
  assert.equal((await fetch(url)).headers.get('x-kickflip-changed'), iso(601));
});

test('a request that names no change runs at once, waiting on no file, with the latest time held from before the server started', async (t) => {
  const file = path.join(tempDir('page-changes-'), 'page-changes.json');
  fs.writeFileSync(file, JSON.stringify({ sends: { s1: iso(600) }, made: { pause: iso(20), codex: iso(10) } }));
  const changes = pageChanges(file);
  t.mock.method(fsp, 'readFile', () => new Promise(() => {}));
  const headers = {};
  let ran = false;
  changes.take({ headers: {} }, { setHeader: (name, value) => { headers[name] = value; } }, async () => { ran = true; });
  assert.equal(ran, true);
  assert.deepEqual(headers, { 'x-kickflip-changed': iso(20) });
});

test('once runs a body\'s send id one time', async (t) => {
  const { changes } = await serve(t);
  let ran = 0;
  const work = async () => { ran += 1; return 'done'; };
  assert.deepEqual(await Promise.all([changes.once('a', work), changes.once('a', work)]), ['done', null]);
  assert.equal(ran, 1);
});
