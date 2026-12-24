// docs/adr/2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md
// The real board scripts in headless Chrome over a stub server, reloaded as a browser reloads them: a reload keeps the
// open cards and the task at the top of the screen, and a tab that opens the board anew starts collapsed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));

// Runs in the page: mounts the board its path names over a stub server, whose cards the test changes through
// localStorage, which outlives a reload.
function scenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [] });
  const gone = () => JSON.parse(localStorage.getItem('stub:gone') || '[]');
  const archived = () => JSON.parse(localStorage.getItem('stub:archived') || '[]');
  const board = () => ({ title: 'A', version: 1, generatedAt: '2026-10-30T10:00:00.000Z',
    items: Array.from({ length: 30 }, (_, i) => `t${i}`).filter((id) => !gone().includes(id) && !archived().includes(id)).map((id) => card(id, 'todo')),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: archived().length });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  // The page's globals, the board scripts' among them.
  const win = /** @type {any} */ (window);
  win.fetch = async (url) => {
    const u = new URL(url, location.href);
    if (u.pathname.endsWith('/api/board')) return json(board());
    if (u.pathname.endsWith('/api/thread')) return json([]);
    if (u.pathname.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    if (u.pathname.endsWith('/api/done')) return json({ cards: archived().filter((id) => `w/${id}` === u.searchParams.get('key')).map((id) => card(id, 'done')), left: 0 });
    return json({});
  };
  win.ClaudeSite ={ site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach ={ files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };

  // Room below the board, so any card can scroll to the top of the screen.
  document.body.style.paddingBottom = '3000px';
  let view = null;
  let root = null;
  const mount = (route) => {
    view?.unmount();
    root?.remove();
    root = document.body.appendChild(document.createElement('div'));
    root.className = 'view-board';
    root.innerHTML = win.BoardView.markup({ title: 'A' });
    root.querySelector('.split > main').style.paddingBottom = '3000px';
    view = win.BoardView.create(root, `/${route}`, { streaming: () => true });
    view.mount();
  };
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  const el = (id) => root.querySelector(`details.item[data-key="w/${id}"]`);
  const column = () => (innerWidth >= 900 ? root.querySelector('.split > main') : null);
  const screenTop = () => (column() ? column().getBoundingClientRect().top : 0);
  const open = () => [...root.querySelectorAll('details.item[open]')].map((d) => d.dataset.key.slice(2)).sort();
  win.T = {
    mount,
    async ready(id = 't29') { await drawn(() => el(id)); await settle(20); },
    async open(...ids) { for (const id of ids) el(id).open = true; await drawn(() => ids.every((id) => view.B.state.openItems.has(`w/${id}`))); },
    // Puts card id's top `above` px above the top of the screen, as the owner would scroll it.
    async scrollTo(id, above = 10) {
      (column() || window).scrollBy(0, el(id).getBoundingClientRect().top - screenTop() + above);
      await settle();
      return this.at(id);
    },
    at: (id) => (el(id) ? Math.round(el(id).getBoundingClientRect().top - screenTop()) : null),
    scroll: () => Math.round(column() ? column().scrollTop : scrollY),
    async state(id) { await settle(10); return { open: open(), at: id ? this.at(id) : null, scroll: this.scroll(), restoration: history.scrollRestoration, hash: location.hash }; },
    stored: () => sessionStorage.getItem('boardPlaces'),
    hide() {
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      Reflect.deleteProperty(document, 'hidden');
    },
  };
  mount(location.pathname.slice(1).replace(/\/$/, ''));
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css"></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

async function serve(run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (/^\/board-[ab]\/?$/.test(p)) return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, () => ok(undefined)));
  try { return await run(`http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`); } finally { server.closeAllConnections(); server.close(); }
}

// → a tab of `width` px showing url, with ev(expression) evaluating in it, and go and reload waiting for the load.
async function tabAt(url, width) {
  const tab = await openTab(chrome.port);
  const ev = async (expression) => {
    // A tab behind another draws no frame.
    await tab.cdp('Page.bringToFront');
    const r = await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const load = async (method, params, ready) => {
    const loaded = /** @type {Promise<void>} */ (new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(); } }); }));
    await tab.cdp(method, params);
    await loaded;
    await ev(`T.ready(${ready ? `'${ready}'` : ''})`);
  };
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
  await tab.cdp('Page.enable');
  await load('Page.navigate', { url });
  // iOS reloads a page it dropped in the background as a fresh navigation of the same history entry.
  const asNavigation = () => tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `performance.getEntriesByType = () => [{ type: 'navigate' }]` });
  return { ev, asNavigation, close: tab.close, go: (to) => load('Page.navigate', { url: to }), reload: (ready) => load('Page.reload', {}, ready) };
}

// Each test has an origin of its own, so its server's port, and no storage of another's.
const inTab = (width, run) => serve(async (origin) => {
  const tab = await tabAt(`${origin}/board-a/`, width);
  try { await run(tab, origin); } finally { await tab.close(); }
});

const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} rather than ${want}`);

for (const width of [390, 1280]) {
  test(`at ${width}px a reload keeps the open cards and the task at the top, cards gone above it or not`, { skip: !chromeInstalled }, () => inTab(width, async (tab) => {
    await tab.ev(`T.open('t3', 't12')`);
    const before = await tab.ev(`T.scrollTo('t12')`);
    await tab.reload();
    let got = await tab.ev(`T.state('t12')`);
    assert.deepEqual(got.open, ['t12', 't3']);
    near(got.at, before, 't12 after the reload');
    assert.equal(got.restoration, 'manual', 'the browser puts back no offset of its own');

    // Cards above it left while the page reloaded: it is found by its key, not by a pixel count.
    await tab.ev(`localStorage.setItem('stub:gone', '["t0","t1","t2"]')`);
    await tab.reload();
    got = await tab.ev(`T.state('t12')`);
    near(got.at, before, 't12 with three cards gone above it');
    assert.deepEqual(got.open, ['t12', 't3']);
  }));

  test(`at ${width}px the next card holds the place when the top one has gone`, { skip: !chromeInstalled }, () => inTab(width, async (tab) => {
    await tab.ev(`T.open('t3')`);
    await tab.ev(`T.scrollTo('t12')`);
    const next = await tab.ev(`T.at('t13')`);
    await tab.ev(`localStorage.setItem('stub:gone', '["t12"]')`);
    await tab.reload();
    const got = await tab.ev(`T.state('t13')`);
    near(got.at, next, 't13 after t12 went');
    assert.deepEqual(got.open, ['t3']);
  }));
}

test('a new tab starts collapsed at the top, two tabs keep their own, and so does a tab that opens the board anew', { skip: !chromeInstalled }, () => serve(async (origin) => {
  const a = await tabAt(`${origin}/board-a/`, 1280);
  let b;
  try {
    await a.ev(`T.open('t2')`);
    await a.ev(`T.scrollTo('t12')`);
    b = await tabAt(`${origin}/board-a/`, 1280);
    assert.deepEqual(await b.ev(`T.state()`), { open: [], at: null, scroll: 0, restoration: 'auto', hash: '' });
    await b.ev(`T.open('t5')`);
    await a.reload();
    await b.reload();
    assert.deepEqual((await a.ev(`T.state()`)).open, ['t2']);
    assert.deepEqual((await b.ev(`T.state()`)).open, ['t5']);
    // Opening the board anew in a tab that held it, at a fresh address, is no reload.
    await a.go(`${origin}/board-a`);
    const anew = await a.ev(`T.state()`);
    assert.deepEqual([anew.open, anew.scroll], [[], 0]);
  } finally { await a.close(); await b?.close(); }
}));

test('a page hidden and then dropped has its place saved, and a reload of a board switched to keeps both', { skip: !chromeInstalled }, () => inTab(1280, async (tab) => {
  await tab.ev(`T.open('t4')`);
  const a = await tab.ev(`T.scrollTo('t10')`);
  await tab.ev(`T.hide()`);
  assert.deepEqual(JSON.parse(await tab.ev(`T.stored()`))['board-a'].openItems, ['w/t4'], 'saved as the page hid, with no pagehide');

  await tab.ev(`(async () => { history.pushState(null, '', '/board-b/'); T.mount('board-b'); await T.ready(); })()`);
  await tab.ev(`T.open('t7')`);
  const b = await tab.ev(`T.scrollTo('t20')`);
  await tab.reload();
  let got = await tab.ev(`T.state('t20')`);
  assert.deepEqual(got.open, ['t7']);
  near(got.at, b, 'board b');
  await tab.ev(`(async () => { history.pushState(null, '', '/board-a/'); T.mount('board-a'); await T.ready(); })()`);
  got = await tab.ev(`T.state('t10')`);
  assert.deepEqual(got.open, ['t4']);
  near(got.at, a, 'board a');
}));

test('a page dropped in the background keeps its place though the browser calls its reload a navigation', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`T.open('t4')`);
  const before = await tab.ev(`T.scrollTo('t10')`);
  await tab.ev(`T.hide()`);
  await tab.asNavigation();
  await tab.reload();
  const got = await tab.ev(`T.state('t10')`);
  assert.deepEqual(got.open, ['t4']);
  near(got.at, before, 't10');
}));

test('a reload keeps the place over the card the address names, and a link to a task still lands on it', { skip: !chromeInstalled }, () => inTab(390, async (tab, origin) => {
  // The address names the card the owner opened last, which they have since scrolled away from.
  await tab.ev(`(async () => { history.replaceState(null, '', '#selectedCard=w%2Ft2'); })()`);
  await tab.ev(`T.open('t2')`);
  const before = await tab.ev(`T.scrollTo('t20')`);
  await tab.reload();
  let got = await tab.ev(`T.state('t20')`);
  near(got.at, before, 't20 rather than the card the address names');
  assert.equal(got.hash, '#selectedCard=w%2Ft2');

  await tab.ev(`(async () => { location.hash = '#selectedCard=w%2Ft8'; })()`);
  got = await tab.ev(`T.state('t8')`);
  assert.deepEqual(got.open, ['t2', 't8']);
  assert.ok(got.at >= 0 && got.at <= 40, `the link landed t8 at ${got.at}`);

  // A link opened anew, as a notification opens one, lands on its task.
  await tab.go(`${origin}/board-a?push#selectedCard=w%2Ft15`);
  got = await tab.ev(`T.state('t15')`);
  assert.deepEqual(got.open, ['t15']);
  assert.ok(got.at >= 0 && got.at <= 40, `the link landed t15 at ${got.at}`);
}));

test('a reload fetches back an open card that the Done archive holds', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`T.open('t6')`);
  await tab.ev(`localStorage.setItem('stub:archived', '["t6"]')`);
  await tab.ev(`(async () => { localStorage.setItem('site:board-a:lanes', '{"done":true}'); })()`);
  await tab.reload('t6');
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t6']);
}));
