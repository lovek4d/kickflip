// docs/adr/2026-12-24-1714-no-room-is-added-under-the-lanes.md
// The board adds no room under its lanes: a search from far down a long board shows its results from the first with no
// empty screen under the last, and a link to the last task lands it as high as the page goes, rising with the page's
// growth below until the owner scrolls or presses.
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
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]);

// Runs in the page: mounts board-a, 80 Todo cards, over a stub server and leaves T. Every second card's title holds
// "even", and a few hold "rare".
function scenario() {
  const title = (i) => `Task ${i}${i % 2 ? '' : ' even'}${[5, 50, 79].includes(i) ? ' rare' : ''}`;
  const card = (i) => ({ key: `w/t${i}`, id: `t${i}`, kind: 'work', lane: 'todo', title: title(i), ref: `T-${i}`, fromAsk: `t${i}`, deps: [], manualSteps: [], othersAt: [] });
  const items = Array.from({ length: 80 }, (_, i) => card(i));
  let n = 0;
  const boardNow = () => ({ title: 'A', generatedAt: new Date(Date.UTC(2026, 9, 30, 10, n)).toISOString(), items, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url) => {
    const p = new URL(String(url), location.href).pathname;
    if (p.endsWith('/api/board')) return json(boardNow());
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    if (p.endsWith('/api/done')) return json({ cards: [], left: 0 });
    return json({});
  };
  Object.assign(window, {
    ClaudeSite: { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) },
    BoardAttach: { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} },
  });
  const BoardView = window['BoardView'];
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = BoardView.markup({ title: 'A' });
  let signal = null;
  BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true }).mount();

  const desk = () => innerWidth >= 900;
  const main = () => /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  const box = () => (desk() ? main() : document.documentElement);
  const scrollNow = () => (desk() ? main().scrollTop : scrollY);
  const screen = () => (desk() ? main().getBoundingClientRect() : { top: 0, bottom: innerHeight });
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const titleTop = (id) => Math.round(el(id).querySelector('summary').getBoundingClientRect().top - screen().top);
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
  const settle = async (count = 6) => { for (let i = 0; i < count; i++) await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  const shown = () => [...root.querySelectorAll('details.item')].filter((d) => d.getBoundingClientRect().height > 0);
  // How far the board can still scroll, and how much scrolls past the last lane beyond main's own bottom padding, none
  // on a board too short to scroll.
  const room = () => box().scrollHeight - box().clientHeight - scrollNow();
  const spare = () => {
    if (box().scrollHeight <= box().clientHeight) return 0;
    const lane = [...root.querySelectorAll('#lanes details.lane')].filter((d) => d.getBoundingClientRect().height > 0).at(-1);
    const end = box().scrollHeight - scrollNow() + (desk() ? screen().top : 0);
    return Math.round(end - lane.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main()).paddingBottom) - parseFloat(getComputedStyle(lane).marginBottom));
  };
  window['T'] = {
    ready: () => drawn(() => el('t79')),
    async toBottom() { (desk() ? main() : window).scrollTo(0, 1e6); await settle(); return scrollNow(); },
    async type(words) {
      /** @type {HTMLElement} */ (root.querySelector('#searchOpen')).click();
      const field = /** @type {HTMLInputElement} */ (root.querySelector('#searchField'));
      field.value = words;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle(20);
    },
    async clear() { /** @type {HTMLElement} */ (root.querySelector('[data-search-clear]')).click(); await settle(20); },
    // The first result's title below the screen's top, whether it shows, and the page's scroll, room and spare.
    results() {
      const first = /** @type {HTMLElement} */ (shown()[0]);
      const r = first.querySelector('summary').getBoundingClientRect();
      return { first: first.dataset.key, seen: r.top >= screen().top && r.bottom <= screen().bottom, scroll: scrollNow(), spare: spare() };
    },
    async link(id) {
      history.replaceState(null, '', location.pathname);
      location.hash = `selectedCard=${encodeURIComponent(`w/${id}`)}`;
      await drawn(() => el(id).open && el(id).querySelector('form[data-reply]'));
      return { top: titleTop(id), room: room(), spare: spare() };
    },
    // Card id grows by px, as its thread arriving does. → its title's top before and after.
    async grow(id, px) {
      const before = titleTop(id);
      const block = document.createElement('div');
      block.style.height = `${px}px`;
      el(id).querySelector('.detail').append(block);
      await settle();
      return { before, after: titleTop(id) };
    },
    async repaint(id) {
      const before = titleTop(id);
      n++;
      items[0] = { ...items[0], title: `Task 0 even repainted ${n}` };
      signal();
      await drawn(() => root.textContent.includes(`repainted ${n}`));
      return { before, after: titleTop(id) };
    },
    scrollNow,
    settle,
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css"></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

// Opens the page in a fresh tab at width and runs run(ev, tab).
async function inTab(width, run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/page.html') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, () => ok(undefined)));
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expr) => {
      const r = await tab.cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
      return r.result.value;
    };
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await tab.cdp('Page.enable');
    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/page.html` });
    await loaded;
    await ev('T.ready()');
    await run(ev, tab);
  } finally { await tab.close(); server.close(); }
}

for (const width of [390, 1280]) {
  test(`at ${width}px a search from the bottom of a long board shows its first result with no empty screen under the last, and ending it leaves the top`, { skip: !chromeInstalled }, async () => {
    await inTab(width, async (ev) => {
      for (const [words, first] of [['even', 'w/t0'], ['even task', 'w/t0'], ['rare', 'w/t5']]) {
        assert.ok(await ev('T.toBottom()') > 0, `the board is long enough to scroll before "${words}"`);
        await ev(`T.type('${words}')`);
        const got = await ev('T.results()');
        assert.deepEqual([got.first, got.seen, got.scroll], [first, true, 0], `"${words}" shows its first result at the top`);
        assert.ok(got.spare <= 1, `"${words}" leaves ${got.spare}px of empty space under the lanes`);
      }
      await ev(`T.type('even')`);
      await ev('T.toBottom()');
      await ev('T.clear()');
      assert.equal(await ev('T.scrollNow()'), 0, 'ending the search leaves the page at the top');
    });
  });

  test(`at ${width}px a link to the last task lands it as high as the page goes, rising with growth below until the owner scrolls, and one in the middle lands at the top`, { skip: !chromeInstalled }, async () => {
    await inTab(width, async (ev, tab) => {
      const last = await ev(`T.link('t79')`);
      assert.ok(last.room <= 1, `the page is at its end: ${last.room}px left`);
      assert.ok(last.top > 40, `the last task can't reach the top: ${last.top}`);
      assert.ok(last.spare <= 1, `nothing is added below: ${last.spare}px`);
      const still = await ev(`T.repaint('t79')`);
      assert.equal(still.after, still.before, 'a repaint moves nothing');
      const grew = await ev(`T.grow('t79', 1500)`);
      assert.ok(grew.after >= 0 && grew.after <= 40, `with room below it now reaches the top: ${grew.before} → ${grew.after}`);

      const middle = await ev(`T.link('t40')`);
      assert.ok(middle.top >= 0 && middle.top <= 40, `t40 landed ${middle.top}px below the screen's top`);
      const held = await ev(`T.repaint('t40')`);
      assert.ok(Math.abs(held.after - held.before) <= 1, `a repaint moved t40 from ${held.before} to ${held.after}`);

      // The owner scrolls up from a landed task: growth below no longer pulls the page down to it.
      await ev(`T.link('t78')`);
      const was = await ev('T.scrollNow()');
      await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 400, deltaX: 0, deltaY: -300 });
      for (let i = 0; i < 50 && (await ev('T.scrollNow()')) === was; i++) await ev('T.settle(1)');
      await ev('T.settle(20)');
      const scrolled = await ev('T.scrollNow()');
      assert.ok(scrolled < was, `the wheel scrolled up: ${was} → ${scrolled}`);
      await ev(`T.grow('t78', 1500)`);
      assert.ok(Math.abs((await ev('T.scrollNow()')) - scrolled) <= 1, 'the page stays where the owner left it');
    });
  });
}
