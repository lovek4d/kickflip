// docs/adr/2026-11-16-0600-the-hubs-new-task-box-files-through-the-router.md
import { web, inProcessHub } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const queue = () => JSON.parse(fs.readFileSync(path.join(web, 'route-queue.json'), 'utf8')).queue;
const post = (hub, route, body, headers = { 'content-type': 'application/json' }) => fetch(`${hub.base}${route}`, { method: 'POST', headers, body });

test("the hub page's upload stores a file on the hub, and its route call queues the task for the router with its intent and files", async (t) => {
  const hub = await inProcessHub(t);
  const up = await post(hub, '/_hub/api/upload', 'png', { 'content-type': 'image/png', 'x-filename': encodeURIComponent('shot 1.png') });
  assert.equal(up.status, 200);
  const file = await up.json();
  assert.match(file.url, /^uploads\/\d+-shot-1\.png$/);
  assert.equal(fs.readFileSync(path.join(web, 'data', file.url), 'utf8'), 'png');

  const r = await post(hub, '/_hub/route', JSON.stringify({ text: 'fix the basket', quick: true, files: [{ ...file, path: '/etc/passwd' }] }));
  assert.equal(r.status, 202);
  const [q] = queue();
  assert.deepEqual([q.text, q.fields, q.from], ['fix the basket', { quick: true }, { via: 'hub', by: 'love' }]);
  assert.deepEqual(q.files, [{ name: 'shot 1.png', url: file.url, type: 'image/png', size: 3 }]);

  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'plan it', request: 'grill' }))).status, 202);
  assert.deepEqual(queue()[1].fields, { request: 'grill' });
  // docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md: the page's New task takes its
  // buttons' requests alone, while a session's handoff may still name the orchestrator's own.
  for (const request of ['reader', 'reviewer', 'research']) {
    assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'check it', request }))).status, 400, request);
  }
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'check it', request: 'reader', handoff: 'me' }))).status, 202);
  assert.deepEqual(queue()[2].fields, { request: 'reader' });
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'x', request: 'nope' }))).status, 400);
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: '  ' }))).status, 400);
  assert.equal((await post(hub, '/_hub/route', '{}', { 'content-type': 'text/plain' })).status, 403);
});

test("the hub serves its own uploads, which the New task box draws a draft's thumbnail from, and nothing else under uploads", async (t) => {
  const hub = await inProcessHub(t);
  const upload = async (name, type, body) => (await post(hub, '/_hub/api/upload', body, { 'content-type': type, 'x-filename': name })).json();
  const shot = await upload('shot.png', 'image/png', 'png');
  const got = await fetch(`${hub.base}/_hub/${shot.url}`);
  assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('x-content-type-options'), await got.text()], [200, 'image/png', 'nosniff', 'png']);
  const page = await upload('page.html', 'text/html', '<p>');
  assert.equal((await fetch(`${hub.base}/_hub/${page.url}`)).headers.get('content-security-policy'), 'sandbox');
  for (const bad of ['uploads/1-none.png', 'uploads/..%2Fdrafts.json', 'uploads/.meta']) assert.equal((await fetch(`${hub.base}/_hub/${bad}`)).status, 404, bad);
});

test("a route call from this host can name a handoff's session, which the queue carries as from; nothing else about from is taken", async (t) => {
  const hub = await inProcessHub(t);
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'where does this go', handoff: '  stray idea ', from: { via: 'slack', by: 'x' } }))).status, 202);
  assert.deepEqual(queue().at(-1).from, { via: 'handoff', by: 'stray idea' });
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'blank label', handoff: ' ' }))).status, 202);
  assert.deepEqual(queue().at(-1).from, { via: 'handoff', by: 'a session' });
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'odd label', handoff: 5 }))).status, 400);
  const page = await post(hub, '/_hub/route', JSON.stringify({ text: 'from a page', handoff: 'me' }), { 'content-type': 'application/json', origin: hub.base });
  assert.equal(page.status, 403, 'a page names no handoff');
});

// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
test("the hub page's New task draft saves on the hub, at the hub's time, and every hub answer carries it as drafts; the hub keeps no other box's draft", async (t) => {
  const hub = await inProcessHub(t);
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  const r = await post(hub, '/_hub/api/drafts', JSON.stringify({ id: 'ask', text: 'Half a task', files: [{ ...shot, path: '/etc/passwd' }] }));
  assert.equal(r.status, 200);
  const { at } = await r.json();
  const data = await (await fetch(`${hub.base}/_hub/api/hub`, { headers: { accept: 'application/json' } })).json();
  assert.deepEqual(data.drafts, { ask: { text: 'Half a task', files: [{ ...shot, path: path.join(web, 'data', shot.url) }], at } });
  for (const bad of [{ id: 'item:w/T-1', text: 'x' }, { id: 'ask', text: 5 }]) assert.equal((await post(hub, '/_hub/api/drafts', JSON.stringify(bad))).status, 400, JSON.stringify(bad));
  assert.equal((await post(hub, '/_hub/api/drafts', '{}', { 'content-type': 'text/plain' })).status, 403);
});

// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
test("a route call under a send id is queued once, under that id, however often the page's outbox resends it", async (t) => {
  const hub = await inProcessHub(t);
  // The fixture's queue holds what earlier tests filed.
  const before = fs.existsSync(path.join(web, 'route-queue.json')) ? queue().length : 0;
  const body = JSON.stringify({ text: 'fix the basket', sendId: 'mwj0pk1c-5fyl9l' });
  assert.deepEqual([(await post(hub, '/_hub/route', body)).status, (await post(hub, '/_hub/route', body)).status], [202, 202]);
  assert.deepEqual(queue().slice(before).map((q) => [q.id, q.text]), [['mwj0pk1c-5fyl9l', 'fix the basket']]);
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'odd id', sendId: '../x' }))).status, 202);
  assert.notEqual(queue().at(-1).id, '../x', 'a send id that is no plain token is not taken as the id');
});

// docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md
test("the hub says whether it holds a New task under a send id, queued or routed, which the page asks before it reads the send as not sent", async (t) => {
  const hub = await inProcessHub(t);
  const held = async (id) => (await (await fetch(`${hub.base}/_hub/api/sent?id=${id}`)).json()).recorded;
  assert.equal(await held('mx3s3bl7-smnkcu'), false);
  assert.equal((await post(hub, '/_hub/route', JSON.stringify({ text: 'fix the basket', sendId: 'mx3s3bl7-smnkcu' }))).status, 202);
  assert.deepEqual([await held('mx3s3bl7-smnkcu'), await held('mx3s3bl7-other')], [true, false]);
});
