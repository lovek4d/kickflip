// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
// The open card's Reviewers row and the "…" menu's Add reviewer in headless Chrome, at phone and desktop widths, light
// and dark: the board's real scripts and styles over what a fixture board's server answers for /api/board, driven with
// real clicks and keys. With KICKFLIP_SHOTS naming a folder, each state is also saved there as a PNG to look at.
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
const LONG = 'Maximiliana Featherstonehaugh-Cholmondeley van den Heuvel';

// The board's scripts and styles in app.html's order, but the shell, which the page mounts the board in place of, and
// attach.js, which the page stubs.
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);

/** @type {{server: http.Server, settled: () => Promise<any>, close: () => Promise<any>}} */
let board;
/** @type {http.Server} */
let pages;
let url = '';
const listening = (server) => /** @type {import('node:net').AddressInfo} */ (server.address()).port;

// Runs in the page: mounts the board over the fixture server's answer.
function mount(answer) {
  const win = /** @type {any} */ (window);
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    return json(p.endsWith('/api/board') ? answer : p.endsWith('/api/thread') ? [] : p.endsWith('/api/sync') ? { threads: {}, notes: {}, questions: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: answer.title });
  win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true }).mount();
}

before(async () => {
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const person = (id, name, github) => ({ id, name, github, slack_user: `U${id}` });
  write(path.join(home, '.claude', 'kickflip', 'reviewers.json'), { reviewers: [person('ann', 'Ann Lee', 'annlee'), person('bob', 'Bob Stone', 'bobstone'),
    person('max', LONG, 'maximiliana-featherstonehaugh-cholmondel'), person('zoe', 'Zoe Park', 'zoepark'), person('lng', `${LONG} Junior`, 'mfc-junior-with-a-long-login-of-39-chars')] });
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, github: 'o/r', cmd: ['node', path.join(pub, '..', 'server.mjs'), site] } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop', reviewer_picks: ['ann'] });
  write(path.join(site, 'data', 'owner.json'), { topics: [], items: [] });
  const filler = Array.from({ length: 14 }, (_, i) => ({ id: `F${i}`, title: `feat: filler ${i}`, phase: 'discussing' }));
  write(path.join(site, 'data', 'items.json'), { repo: 'o/r', items: [...filler.slice(0, 9),
    { id: 'R1', title: 'feat: checkout shows the saved address', phase: 'discussing', tags: ['phone'], extra_reviewers: ['bob', 'max'] }, ...filler.slice(9)] });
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

// Runs in the page: how card R1's Reviewers row lies. → the width the page runs past the screen, each chip's box, the
// words of anything in the row cut short or past its right edge, and the hits' words and note.
function measure() {
  const dt = [...document.querySelectorAll('details.item[data-key="shop/R1"] dt')].find((d) => d.textContent === 'Reviewers');
  const dd = /** @type {HTMLElement} */ (dt?.nextElementSibling);
  const edge = dd.getBoundingClientRect().right;
  const box = (el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, top: r.top, height: r.height, left: r.left, right: r.right }; };
  const field = dd.querySelector('input');
  const at = field?.getBoundingClientRect();
  return {
    wide: document.documentElement.scrollWidth - innerWidth,
    chips: [...dd.querySelectorAll('.add-chip')].map((el) => ({ ...box(el), picked: el.classList.contains('picked') })),
    cut: [...dd.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge + 1 || (el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)).map((el) => el.textContent),
    hits: [...dd.querySelectorAll('.add-hit .add-name')].map((el) => el.firstChild?.textContent), note: dd.querySelector('.add-note')?.textContent,
    focused: Boolean(field) && document.activeElement === field, inView: Boolean(at) && at.top >= 0 && at.bottom <= innerHeight,
  };
}

const R1 = 'details.item[data-key="shop/R1"]';
for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [390, 844, 'dark'], [1280, 900, 'light'], [1280, 900, 'dark']])) {
  test(`at ${width}px in ${scheme} the Reviewers row lines up, wraps with nothing cut and no sideways scroll, and the menu's Add reviewer lands on its search`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    const settle = () => ev('new Promise((ok) => { let n = 6; const f = () => (n-- ? requestAnimationFrame(f) : ok(1)); f(); })');
    const shot = async (name) => {
      if (!shots) return;
      const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${width}-${scheme}-${name}.png`), Buffer.from(data, 'base64'));
    };
    // The board holds its own place as it repaints, so a click reads where its button is once the scroll has settled.
    const click = async (selector) => {
      await ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle();
      await press(selector);
    };
    const press = async (selector) => {
      const at = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await settle();
    };
    const load = async () => {
      // A fresh visit: no card is open from the one before.
      await tab.cdp('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' });
      for (const to of ['about:blank', url]) {
        const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
        await tab.cdp('Page.navigate', { url: to });
        await loaded;
      }
      // Answered by the page as the board draws the card.
      await ev(`new Promise((ok) => { const drawn = () => document.querySelector(${JSON.stringify(R1)}) && ok(1); new MutationObserver(drawn).observe(document, { childList: true, subtree: true }); drawn(); })`);
      await settle();
    };
    const row = async (what) => {
      const got = await ev(`(${measure})()`);
      assert.ok(got.wide <= 0, `${what}: the page runs ${got.wide}px past the screen`);
      assert.deepEqual(got.cut, [], `${what}: nothing in the row is cut short`);
      return got;
    };
    try {
      await tab.cdp('Page.enable');
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 900 });
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
      await load();

      await click(`${R1} > summary .title-wrap`);
      await ev(`document.querySelector('${R1} .add-chip.picked').scrollIntoView({ block: 'center' })`);
      const rest = await row('at rest');
      await shot('1-rest');
      assert.deepEqual(rest.chips.map((c) => [c.text, c.picked]), [['Ann Lee', true], ['Bob Stone×', false], [`${LONG}×`, false]]);
      const [ann, bob] = rest.chips;
      assert.deepEqual([ann.top, ann.height], [bob.top, bob.height], "the board's pick lines up with the extra beside it");

      await click(`${R1} button[data-add-open="reviewers"]`);
      const open = await row('searching');
      await shot('2-hits');
      assert.deepEqual([open.hits, open.note, open.focused], [['Zoe Park', `${LONG} Junior`], undefined, true]);
      await tab.cdp('Input.insertText', { text: 'nobody' });
      await settle();
      const none = await row('with no hit');
      await shot('3-no-match');
      assert.deepEqual([none.hits, none.note], [[], 'No reviewer matches.']);

      await load();
      assert.equal(await ev(`document.querySelector(${JSON.stringify(R1)}).open`), false, 'the card starts closed');
      await click(`${R1} button[data-card-menu]`);
      await shot('4-menu');
      assert.equal(await ev(`(() => { const r = document.querySelector('#cardMenu [data-card-reviewers]').getBoundingClientRect(); return r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`), true, 'Add reviewer is on screen');
      // Clicked where it lies: a scroll would close the menu.
      await press('#cardMenu [data-card-reviewers]');
      const landed = await row('after Add reviewer');
      await shot('5-landed');
      assert.deepEqual([landed.focused, landed.inView], [true, true], 'the search has focus and is on screen');
    } finally { await tab.close(); }
  });
}
