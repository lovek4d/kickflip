// [The board never waits for its saved copy](../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)
// The board view in headless Chrome at 390px, with the app's own scripts over real IndexedDB, whose opens the page can
// hold, and a fake host that answers only as each test says.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';

const chrome = sharedChrome();
const skip = !chromeInstalled;
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/app\/([\w-]+\.css)/g)].map((m) => m[1]);

// Runs in the page, before any test's steps.
function host() {
  const w = /** @type {any} */ (window);
  const open = indexedDB.open.bind(indexedDB);
  // held: each open the browser has not answered. hold() holds every one from then on, and handOver() lets them go.
  let held = null;
  indexedDB.open = (...args) => {
    if (!held) return open(...args);
    const req = /** @type {any} */ ({});
    held.push(() => {
      const real = open(...args);
      for (const on of ['onupgradeneeded', 'onsuccess', 'onerror']) real[on] = () => { req.result = real.readyState === 'done' && !real.error ? real.result : undefined; req.error = real.error; req[on]?.(); };
    });
    return req;
  };
  w.hold = () => { held = []; };
  w.handOver = () => { const opens = held; held = null; for (const go of opens) go(); };

  // when(check) resolves once check() holds, looking again as the page or its board requests change.
  const looks = new Set();
  const changed = () => { for (const look of looks) look(); };
  new MutationObserver(changed).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  w.when = (check) => new Promise((resolve) => {
    const look = () => { if (check()) { looks.delete(look); resolve(true); } };
    looks.add(look);
    look();
  });

  const card = (title) => ({ key: 'w/A', id: 'A', ref: 'A', lane: 'todo', title, changed: 5, kind: 'work' });
  w.board = (version, title) => ({ title: 'A', version, generatedAt: `2026-12-21T10:00:0${version}.000Z`, items: [card(title)], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  // A patch from 5: empty with no title, as an unchanged board answers a page that names no tag.
  w.patch = (title) => ({ since: 5, version: title ? 6 : 5, generatedAt: '2026-12-21T10:00:06.000Z', set: {}, unset: [], lists: title ? { items: { set: [card(title)], drop: [] } } : {} });
  // asks: each board request, {query, aborted, answer(body), fail(headers)}.
  w.asks = [];
  const json = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
  w.fetch = (to, opts = {}) => {
    const { pathname, search } = new URL(String(to), location.href);
    if (!pathname.endsWith('/api/board')) return Promise.resolve(json(pathname.endsWith('/api/thread') ? [] : pathname.endsWith('/api/sync') ? { threads: { 'w/A': [] }, notes: {}, questions: {} } : {}));
    return new Promise((resolve, reject) => {
      const ask = { query: search, aborted: false, answer: (body) => resolve(json(body)), fail: (headers) => (headers ? resolve(new Response('', { status: 502, headers })) : reject(new TypeError('Failed to fetch'))) };
      opts.signal?.addEventListener('abort', () => { ask.aborted = true; reject(new DOMException('aborted', 'AbortError')); });
      w.asks.push(ask);
      changed();
    });
  };
  w.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  w.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  w.mount = () => {
    document.querySelector('.view-board')?.remove();
    w.root = document.body.appendChild(document.createElement('div'));
    w.root.className = 'view-board';
    w.root.innerHTML = w.BoardView.markup({ title: 'A' });
    w.view = w.BoardView.create(w.root, '/shop', { signal: () => () => {}, streaming: () => true });
    w.view.mount();
  };
  // Saves a copy of board 5 in this browser, as an earlier visit in shape did, in place of any an earlier test's page left.
  w.seed = async (shape = '1') => {
    await w.BoardUI.dropGone(new Set());
    const copy = w.BoardUI.copyOf(w.board(5, 'From the copy'), w.BoardUI.keptMaps({ threads: { 'w/A': [] } }), { shape, savedAt: '2026-12-21T10:00:05.000Z' });
    await w.BoardUI.saveBoard(new URL('/shop/', location.origin).href, copy, null);
    localStorage.setItem('site:shop:copyVersion', JSON.stringify({ shape, version: 5 }));
  };
  w.title = () => document.querySelector('#lanes details.item[data-key="w/A"] > summary')?.textContent.replace(/\s+/g, ' ') ?? '';
  w.queries = () => w.asks.map((a) => a.query);
}

const PAGE = `<!doctype html><html data-shape="1"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}<script>(${host})()</script></body></html>`;

/** @type {http.Server} */
let server;
let url = '';
before(async () => {
  server = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url || '/', 'http://x').pathname);
    if (name === 'page.html') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
    const file = path.join(pub, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', () => ok(null)); });
  url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/page.html`;
});
after(() => { server.closeAllConnections(); server.close(); });

// Runs steps on a page whose browser holds a copy of board 5. run(expression) evaluates in it; when(expression, what)
// waits until it holds.
async function visit(steps, { shape = '1' } = {}) {
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await tab.cdp('Page.enable');
    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
    await tab.cdp('Page.navigate', { url });
    await loaded;
    const run = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    const when = (expression, what) => run(`when(() => ${expression})`).catch((e) => { throw new Error(`${what}: ${e.message}`); });
    await run(`seed(${JSON.stringify(shape)})`);
    await steps({ run, when });
  } finally { await tab.close(); }
}
// The page's copy has been read, and painted or left, once this read, asked after it, has answered.
const settled = `BoardUI.boardCopy('').then(() => true)`;

test('a slow live board: the copy shows first, and the patch since its number goes on it', { skip }, () => visit(async ({ run, when }) => {
  await run('mount()');
  assert.deepEqual(await run('queries()'), ['?since=5'], 'asked at once, before the copy is read');
  await when(`/From the copy/.test(title())`, 'the copy shows');
  await run(`asks[0].answer(patch('Changed since'))`);
  await when(`/Changed since/.test(title())`, 'the patch lands on the copy');
  assert.deepEqual(await run('queries()'), ['?since=5'], 'an ordinary open asks for no whole board');
}));

test('a copy that never answers: a whole board draws', { skip }, () => visit(async ({ run, when }) => {
  await run('hold(); mount()');
  await run(`asks[0].answer(board(7, 'The whole board'))`);
  await when(`/The whole board/.test(title())`, 'the live board draws');
  assert.equal(await run(`root.classList.contains('loading')`), false);
  await run(`handOver(); ${settled}`);
  assert.match(await run('title()'), /The whole board/, 'a copy that comes later is dropped');
}));

for (const [what, title] of [['a patch', 'Changed since'], ['an unchanged board', '']]) {
  test(`a copy that never answers: after ${what} the whole board is asked for, and draws`, { skip }, () => visit(async ({ run, when }) => {
    await run('hold(); mount()');
    await run(`asks[0].answer(patch(${JSON.stringify(title)}))`);
    await when('asks.length === 2', 'the whole board is asked for');
    assert.deepEqual(await run('queries()'), ['?since=5', '?first=1']);
    await run(`asks[1].answer(board(6, 'The whole board'))`);
    await when(`/The whole board/.test(title())`, 'the whole board draws');
  }));
}

test("a copy that never answers: the patch app.html's boot asked for leads to the whole board too", { skip }, () => visit(async ({ run, when }) => {
  await run(`hold(); BoardBoot = { route: 'shop', since: 5, threads: new Map(), board: Promise.resolve(patch('Changed since')) }; mount()`);
  await when('asks.length === 1', 'the whole board is asked for');
  assert.deepEqual(await run('queries()'), ['?first=1'], "the boot's request is taken over, not asked again");
  await run(`asks[0].answer(board(6, 'The whole board'))`);
  await when(`/The whole board/.test(title())`, 'the whole board draws');
}));

test('a copy that comes after the patch and before the whole board takes the patch, and the whole board is dropped', { skip }, () => visit(async ({ run, when }) => {
  await run('hold(); mount()');
  await run(`asks[0].answer(patch('Changed since'))`);
  await when('asks.length === 2', 'the whole board is asked for');
  await run('handOver()');
  await when(`/Changed since/.test(title())`, 'the patch lands on the copy');
  assert.deepEqual(await run('asks.map((a) => a.aborted)'), [false, true]);
}));

for (const shape of ['1', '0']) {
  test(`a copy of ${shape === '1' ? 'this' : 'another'} shape that hasn't answered leaves the hub's word that the board is down on screen, and takes its place when it comes`, { skip }, () => visit(async ({ run, when }) => {
    await run('hold(); mount()');
    await run(`asks[0].fail({ 'x-kickflip-down': 'stopped' })`);
    await when(`root.classList.contains('down')`, 'the landing shows');
    assert.equal(await run(`root.querySelector('#downLanding').hidden`), false);
    await run('handOver()');
    await when(`/From the copy/.test(title())`, 'the copy shows');
    assert.deepEqual(await run(`[root.classList.contains('down'), root.querySelector('#downLanding').hidden, view.B.state.link]`), [false, true, 'offline']);
  }, { shape }));
}

test("while the live board is out, a copy of another shape stays off the screen, and the whole board is asked for", { skip }, () => visit(async ({ run }) => {
  await run(`mount(); ${settled}`);
  assert.deepEqual(await run('[title(), queries()]'), ['', ['?first=1']]);
}, { shape: '0' }));

test("task notes out of reach show the landing when their copy never answers", { skip }, () => visit(async ({ run, when }) => {
  await run('mount()');
  await when(`/From the copy/.test(title())`, 'the board shows');
  await run(`(() => {
    hold();
    const get = fetch;
    window.fetch = (to, opts) => (String(to).includes('/api/notes') ? Promise.reject(new TypeError('Failed to fetch')) : get(to, opts));
    const link = Object.assign(document.createElement('a'), { href: 'notes.html?item=w%2FZ' });
    root.append(link);
    link.click();
  })()`);
  await when(`document.querySelector('dialog[open] .down-landing, dialog[open] [data-down]')`, 'the landing shows in the notes');
}));
