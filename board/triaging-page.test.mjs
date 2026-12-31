// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
// Todo's Triaging rows and the New strip in headless Chrome, at phone and desktop widths: the board's
// real scripts and styles over what a fixture board's server answers for asks filed as it files them, driven with real
// clicks and keys. With KICKFLIP_SHOTS naming a folder, each state is also saved there as a PNG to look at.
import { home } from '../shared/scratch-home.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const shared = fileURLToPath(new URL('../shared/', import.meta.url));
const LABEL = 'checkout-address-autocomplete-rewrite-for-the-international-storefront-and-its-payment-forms';
const ROUTE = 'international-storefront-and-payments-platform';

// The board's scripts and styles in app.html's order, but the shell, which the page mounts the board in place of, and
// attach.js, which the page stubs.
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);

const ago = (minutes) => new Date(Date.now() - 60000 * minutes).toISOString();
const ASKS = {
  nightly: { text: 'Nightly full suite failed on main at 0d61e2a6: 3 of 3931 tests failed.', asked: { by: 'nightly' } },
  handoff: { text: 'Share the saved address with the storefront', asked: { by: 'orchestrator', route: ROUTE }, from: { route: ROUTE, key: 'w/T-8', ref: 'T-8' } },
  builder: { text: 'Cache the address lookup', asked: { by: 'builder', key: 'shop/B1', ref: 'B1' } },
  session: { text: 'Finish the address autocomplete', routed: { via: 'handoff', by: LABEL, reason: `${LABEL} named this board`, at: ago(4) } },
  owner: { text: 'The checkout button jumps when the keyboard opens' },
  slack: { text: 'Maya: can the receipt show the gift note?', routed: { via: 'slack', by: 'Maya', reason: 'Receipts are this board’s.', at: ago(2) } },
};

/** @type {{server: http.Server, settled: () => Promise<any>, close: () => Promise<any>}} */
let board;
/** @type {http.Server} */
let pages;
let url = '';
/** @type {Record<string, string>} */
const keys = {};
const listening = (server) => /** @type {import('node:net').AddressInfo} */ (server.address()).port;

// Runs in the page: mounts the board over the fixture server's answer, its New tasks left out on ?none.
function mount(answer) {
  const win = /** @type {any} */ (window);
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (location.search === '?none') answer.items = answer.items.filter((it) => !it.isNew);
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    return json(p.endsWith('/api/board') ? answer : p.endsWith('/api/thread') ? [] : p.endsWith('/api/sync') ? { threads: {}, notes: {}, questions: {} } : { cards: [], left: 0 });
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: answer.title });
  win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true }).mount();
}

before(async () => {
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, github: 'o/r', cmd: ['node', path.join(pub, '..', 'server.mjs'), site] } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'owner.json'), { topics: [], items: [] });
  write(path.join(site, 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'B1', title: 'feat: checkout shows the saved address', created: ago(60), lane: 'todo', lane_at: ago(60), phase: 'discussing' }] });
  fs.writeFileSync(path.join(site, 'data', 'events.jsonl'), Object.entries(ASKS).map(([id, data]) => `${JSON.stringify({ id, ts: ago(3), kind: 'ask', data })}\n`).join(''));
  const { fileAsk } = await import('./store.mjs');
  for (const id of Object.keys(ASKS)) keys[id] = await fileAsk(site, id);
  const { startServer } = await import('./server.mjs');
  const options = { site, signedIn: () => true };
  board = await startServer(options);
  await board.settled();
  const answer = await (await fetch(`http://127.0.0.1:${listening(board.server)}/api/board`)).json();
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})(${JSON.stringify(answer).replace(/</g, '\\u003c')})</script></body></html>`;
  pages = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url || '/', 'http://x').pathname);
    if (name === 'page.html') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    const file = [pub, shared].map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { pages.listen(0, '127.0.0.1', () => ok(null)); });
  url = `http://127.0.0.1:${listening(pages)}/page.html`;
});
after(async () => { pages.close(); await board.close(); });

// Runs in the page. → the width the page runs past the screen, each Todo row's footer words by key, the words in a row
// or the New strip drawn past their row or past an element in it that clips them, and the New strip: shown, open, its
// count and entries.
function measure() {
  const boxes = [...document.querySelectorAll('#lanes details.item > summary, #newStrip .new-entry')];
  const cut = boxes.flatMap((box) => {
    const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const past = [];
    while (words.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      const drawn = range.getBoundingClientRect();
      if (!words.currentNode.textContent?.trim() || !drawn.width) continue;
      for (let el = words.currentNode.parentElement; el && box.contains(el); el = el.parentElement) {
        const { right, bottom } = el.getBoundingClientRect();
        if ((el === box || getComputedStyle(el).overflow !== 'visible') && (drawn.right > right + 1 || drawn.bottom > bottom + 1)) { past.push(words.currentNode.textContent); break; }
      }
    }
    return past;
  });
  const strip = /** @type {HTMLElement} */ (document.querySelector('#newStrip'));
  const lane = strip.querySelector('details');
  return {
    wide: document.documentElement.scrollWidth - innerWidth, cut,
    footers: Object.fromEntries([...document.querySelectorAll('#lanes details.item')].map((el) => [el.getAttribute('data-key'), el.querySelector('.card-time')?.textContent?.split(' · ').slice(1).join(' · ')])),
    strip: strip.hidden ? null : { open: lane?.open, count: lane?.querySelector('.count')?.textContent, entries: [...strip.querySelectorAll('.new-entry[data-key]')].map((el) => el.getAttribute('data-key')) },
  };
}

for (const [width, height] of [[390, 844], [1280, 900]]) {
  test(`at ${width}px each Triaging row names who filed it with nothing cut, New lists only a person's asks, and the search opens a shut New on a match`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    const settle = () => ev('new Promise((ok) => { let n = 2; const f = () => (n-- ? requestAnimationFrame(f) : ok(1)); f(); })');
    const look = async (name) => {
      await settle();
      if (shots) {
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${name}.png`), Buffer.from(data, 'base64'));
      }
      const got = await ev(`(${measure})()`);
      assert.ok(got.wide <= 0, `${name}: the page runs ${got.wide}px past the screen`);
      assert.deepEqual(got.cut, [], `${name}: nothing is cut short`);
      return got;
    };
    const load = async (to) => {
      // The page before is left before its storage goes, as it may still be saving there.
      for (const at of ['about:blank', to]) {
        if (at === to) await tab.cdp('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' });
        const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
        await tab.cdp('Page.navigate', { url: at });
        await loaded;
      }
      // Answered by the page as the board draws its rows.
      await ev(`new Promise((ok) => { const drawn = () => document.querySelector('#lanes details.item') && ok(1); new MutationObserver(drawn).observe(document, { childList: true, subtree: true }); drawn(); })`);
    };
    const click = async (selector) => {
      const at = await ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await settle();
    };
    const type = async (words) => {
      await ev("document.querySelector('#searchField').select()");
      await tab.cdp('Input.insertText', { text: words });
    };
    try {
      await tab.cdp('Page.enable');
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 900 });
      await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });

      await load(url);
      const rest = await look('1-new-and-triaging');
      assert.deepEqual(rest.footers, {
        'shop/B1': 'discussing', [keys.nightly]: 'triaging · From Nightly suite', [keys.handoff]: `triaging · From ${ROUTE} T-8`,
        [keys.builder]: "triaging · From B1's builder", [keys.session]: `triaging · From External session · ${LABEL}`,
      });
      assert.deepEqual(rest.strip, { open: true, count: '2', entries: [keys.owner, keys.slack] });
      // The owner's ask has its Start left of its trash, the glyph drawn at the trash's size; a Slack ask has none.
      const actions = await ev(`[...document.querySelectorAll('#newStrip .new-entry')].map((row) => [...row.querySelectorAll('.ask-actions button')].map((b) => { const r = b.querySelector('svg').getBoundingClientRect(); return [b.getAttribute('aria-label'), r.width, r.height]; }))`);
      assert.deepEqual(actions, [[['Start', 18, 18], ['Delete', 18, 18]], [['Delete', 18, 18]]]);
      if (width >= 900) {
        assert.equal(await ev("document.querySelector('#glance-lane-todo .glance-detail').textContent"), '4 triaging · 1 discussing');
        // An empty lane's name and count look as a lane with tasks does, the count reading 0.
        const lanes = await ev(`Object.fromEntries([...document.querySelectorAll('.glance-lane')].map((row) => [row.dataset.glanceLane, [row.querySelector('.glance-end').textContent,
          ...['.glance-name', '.glance-end'].map((at) => { const s = getComputedStyle(row.querySelector(at)); return s.color + ' ' + s.fontWeight; })]]))`);
        assert.deepEqual([lanes.review[0], lanes.review.slice(1)], ['0', lanes.todo.slice(1)]);
      }
      await ev(`document.querySelector('#lanes details.item[data-key="${keys.session}"]').scrollIntoView({ block: 'end', behavior: 'instant' })`);
      await look('2-triaging-rows');

      await ev("document.querySelector('#newStrip summary').scrollIntoView({ block: 'center', behavior: 'instant' })");
      await click('#newStrip summary .lane-name');
      assert.equal((await look('3-new-shut')).strip?.open, false);
      await click('#searchOpen');
      await type('keyboard');
      assert.deepEqual((await look('4-search-hits-new')).strip, { open: true, count: '1 of 2', entries: [keys.owner] });
      await type('autocomplete');
      const missed = await look('5-search-hits-todo');
      assert.deepEqual([missed.strip, Object.keys(missed.footers)], [{ open: false, count: '0 of 2', entries: [] }, [keys.session]]);
      await click('[data-search-clear]');
      assert.deepEqual((await look('6-search-cleared')).strip, { open: false, count: '2', entries: [keys.owner, keys.slack] });

      await load(`${url}?none`);
      const none = await look('7-no-new');
      assert.deepEqual([none.strip, Object.keys(none.footers).length], [null, 5]);
    } finally { await tab.close(); }
  });
}
