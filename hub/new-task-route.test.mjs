// docs/adr/2026-12-24-1220-the-hub-pages-new-lists-only-the-routers-requests.md
import { web, inProcessHub, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';

const JSON_BODY = { 'content-type': 'application/json' };
const queue = () => JSON.parse(fs.readFileSync(path.join(web, 'route-queue.json'), 'utf8')).queue;
const post = (hub, route, body, headers = JSON_BODY) => fetch(`${hub.base}${route}`, { method: 'POST', headers, body: JSON.stringify(body) });

test('a handoff with no board is queued for the router under its label, with its request, and listed as a New row', async (t) => {
  const hub = await inProcessHub(t);
  const send = async (body) => (await post(hub, '/_hub/route', body)).status;
  assert.equal(await send({ text: 'where does this go', handoff: '  stray idea ', from: { via: 'slack', by: 'x' } }), 202);
  assert.deepEqual(queue().at(-1).from, { via: 'handoff', by: 'stray idea' });
  assert.equal(await send({ text: 'blank label', handoff: ' ' }), 202);
  assert.deepEqual(queue().at(-1).from, { via: 'handoff', by: 'a session' });
  assert.equal(await send({ text: 'check it', request: 'reader', handoff: 'me' }), 202);
  assert.deepEqual(queue().at(-1).fields, { request: 'reader' });
  const { routed } = await (await fetch(`${hub.base}/_hub/api/hub`)).json();
  assert.deepEqual(routed.map((r) => [r.text, r.waiting]).sort(), [['blank label', true], ['check it', true], ['where does this go', true]]);
  for (const bad of [{ text: 'x', handoff: 'me', request: 'nope' }, { text: '  ', handoff: 'me' }, { text: 'odd label', handoff: 5 }]) assert.equal(await send(bad), 400, JSON.stringify(bad));
});

test("the router's route takes no page's request and none without a handoff, and what only the hub page's New task box called is gone", async (t) => {
  const hub = await inProcessHub(t);
  const before = fs.existsSync(path.join(web, 'route-queue.json')) ? queue().length : 0;
  for (const body of [{ text: 'from a page' }, { text: 'from a page', handoff: 'me' }]) {
    assert.equal((await post(hub, '/_hub/route', body, { ...JSON_BODY, origin: hub.base })).status, 403);
  }
  assert.equal((await post(hub, '/_hub/route', { text: 'no label' })).status, 400);
  assert.equal(before ? queue().length : 0, before, 'nothing was queued');
  assert.equal((await post(hub, '/_hub/api/upload', { id: 'ask', text: 'x' })).status, 404);
  assert.equal((await post(hub, '/_hub/api/drafts', { id: 'ask', text: 'x' })).status, 400, 'the hub keeps only its forms’ drafts');
  for (const gone of ['/_hub/api/sent?id=x', '/_hub/uploads/1-shot.png']) assert.equal((await fetch(hub.base + gone)).status, 404, gone);
  assert.equal((await (await fetch(`${hub.base}/_hub/api/hub`)).json()).drafts, undefined);
});

// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md
test("the hub keeps its forms' drafts for every device, in its own folder, and the newest change to a field wins", async (t) => {
  const hub = await inProcessHub(t);
  const save = async (fields, time) => (await post(hub, '/_hub/api/drafts', { id: 'form:new-course', fields, times: Object.fromEntries(Object.keys(fields).map((name) => [name, time])) }, { ...JSON_BODY, origin: hub.base })).json();
  await save({ name: 'Rust', learn: 'Borrowing' }, '2026-12-26T10:01:00.000Z');
  assert.deepEqual((await save({ name: 'Older' }, '2026-12-26T10:00:00.000Z')).fields, { name: 'Rust', learn: 'Borrowing' });
  const { drafts } = await (await fetch(`${hub.base}/_hub/api/drafts`)).json();
  assert.deepEqual(drafts['form:new-course'].fields, { name: 'Rust', learn: 'Borrowing' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'kickflip', 'data', 'drafts.json'), 'utf8')).drafts, drafts);
});

const chrome = sharedChrome();
// The hub page at width: run(expression) evaluates in it, shown(selector) resolves once the page holds a match and gone(selector) once it holds none.
async function hubPage(t, hub, width) {
  const tab = await openTab(chrome.port);
  t.after(() => tab.close());
  for (const domain of ['Runtime', 'Page']) await tab.cdp(`${domain}.enable`);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 900 });
  const run = async (expression) => {
    const r = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const open = async (at) => {
    const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
    await tab.cdp('Page.navigate', { url: hub.base + at });
    await loaded;
  };
  const holds = (selector, wanted) => run(`new Promise((resolve) => {
    const look = () => { if (Boolean(document.querySelector(${JSON.stringify(selector)})) === ${wanted}) { watch.disconnect(); resolve(true); } };
    const watch = new MutationObserver(look);
    watch.observe(document, { subtree: true, childList: true, attributes: true });
    look();
  })`);
  return { run, open, shown: (selector) => holds(selector, true), gone: (selector) => holds(selector, false) };
}

test("the hub page at 390px and 1280px lists a Slack request in New and no board's question, has no New task by button, key or link, and shows what its old box never sent until it is dismissed", { skip: !chromeInstalled }, async (t) => {
  const site = path.join(web, 'sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'items.json'), { items: [] });
  const at = new Date(Date.now() - 60000).toISOString();
  write(path.join(site, 'data', 'events.jsonl'), `${JSON.stringify({ id: 'a1', ts: at, kind: 'board-ask', data: { text: 'why is it built so', from: { route: 'other', title: 'Other' } } })}\n`);
  write(path.join(web, 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', 'board/server.mjs'] } } });
  write(path.join(web, 'route-queue.json'), { queue: [] });
  write(path.join(web, 'routed.json'), { routed: [{ id: 'r1', at, text: 'checkout is slow', via: 'slack', by: 'Maya', route: 'shop', eventId: 'e1', reason: 'the shop' }] });
  const hub = await inProcessHub(t);
  for (const width of [390, 1280]) {
    const page = await hubPage(t, hub, width);
    await page.open('/_hub/');
    await page.shown('.routed .new-entry');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('.routed .new-entry .new-msg')].map((el) => el.textContent)`), ['checkout is slow'], `${width}px`);
    await page.run(`for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }))`);
    assert.deepEqual(await page.run(`[document.querySelectorAll('#compose, #sheet, [data-composer="ask"]').length, document.querySelectorAll('dialog[open]').length, /new task/i.test(document.querySelector('.view-hub').innerHTML)]`), [0, 0, false], `${width}px`);
    assert.equal(await page.run(`document.querySelector('.never-sent')`), null, 'nothing unsent, no list');

    // What a browser's store still holds from the box.
    const key = 'site:_hub:outbox';
    const words = 'first line\nsecond line with a_very_long_word_'.concat('x'.repeat(120));
    await page.run(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify([
      { sendId: 's1', ts: at, text: words, files: [], uploads: [{ name: 'shot.png', type: 'image/png', lost: true }], failed: true },
      { sendId: 'r1', ts: at, text: 'checkout is slow', files: [] },
    ]))})`);
    await page.open('/_hub/');
    await page.shown('.never-sent .row');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('.never-sent .row')].map((el) => [el.querySelector('.title').textContent, el.querySelector('.sub').textContent])`),
      [[words, 'Files: shot.png · Copy · Dismiss']], 'one the hub lists did reach it');
    assert.ok(await page.run(`document.documentElement.scrollWidth <= innerWidth`), `${width}px: nothing runs off the side`);
    await page.shown('#status:not(:empty)');
    await page.run(`BoardDialogs.confirm = async () => true; document.querySelector('[data-drop-unsent]').click()`);
    await page.gone('.never-sent');
    assert.deepEqual(await page.run(`JSON.parse(localStorage.getItem(${JSON.stringify(key)})).map((m) => m.sendId)`), ['r1']);
    await page.run(`localStorage.clear()`);
  }
});
