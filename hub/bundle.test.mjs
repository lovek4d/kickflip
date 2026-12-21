// [The app loads one script and one stylesheet](../docs/adr/2026-12-21-1150-the-app-loads-one-script-and-one-stylesheet.md)
import { inProcessHub, web, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { appAnswer, appBundle, joined, linkBundles, minified, sourcesOf, versionOf } from './bundle.mjs';

const page = fs.readFileSync(new URL('../board/public/app.html', import.meta.url), 'utf8');
const listed = [...page.matchAll(/<script src="\/_hub\/app\/([\w.-]+)"/g)].map((m) => m[1]);
const FILES = [{ name: 'a.js', text: 'const first = 1; // a note\nfunction shared(longName) { return longName + first; }' }, { name: 'b.js', text: '(function () { globalThis.answer = shared(41); })()' }];

// A GET as a browser makes it, its body as it came over the wire.
const get = (url, headers = {}) => new Promise((resolve, reject) => {
  http.get(url, { headers }, async (res) => {
    const chunks = [];
    for await (const c of res) chunks.push(c);
    resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
  }).on('error', reject);
});

test("the files app.html lists become one link of each kind, where the first of them was, and the rest of the page stays", () => {
  const html = '<head>\n<link rel="stylesheet" href="/_hub/colors.css">\n<link rel="stylesheet" href="/_hub/app/base.css">\n<link rel="icon" href="/_hub/kickflip.png">\n</head>\n<script src="/_hub/app/a.js"></script>\n<script src="/_hub/app/later.js" data-late></script>\n<script src="/_hub/app/b.js"></script>\n<script>go();</script>';
  assert.equal(linkBundles(html, { js: 'v1', css: 'v2', late: 'v3' }),
    '<head>\n<link rel="stylesheet" href="/_hub/app/bundle.css?v=v2">\n<link rel="icon" href="/_hub/kickflip.png">\n</head>\n<script type="text/plain" id="lateScripts" src="/_hub/app/bundle-late.js?v=v3"></script>\n<script src="/_hub/app/bundle.js?v=v1"></script>\n<script>go();</script>');
});

test('the bundles hold every script app.html lists and every stylesheet, the colours first, in its order', () => {
  assert.ok(listed.length > 50);
  const [now, late] = [sourcesOf('js'), sourcesOf('late')].map((files) => files.map((f) => f.name));
  assert.deepEqual([now, late], [listed.filter((f) => !late.includes(f)), listed.filter((f) => late.includes(f))]);
  assert.ok(late.includes('view-settings.js') && late.includes('view-hub.js'));
  assert.deepEqual(sourcesOf('css').map((f) => f.name), [...page.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w.-]+)"/g)].map((m) => m[1]));
  assert.equal(sourcesOf('css')[0].name, 'colors.css');
});

test("a bundle's version follows its files' names, text and order", () => {
  const [a, b] = FILES;
  const versions = [[a, b], [b, a], [a], [a, { ...b, text: `${b.text};` }], [a, { ...b, name: 'c.js' }]].map(versionOf);
  assert.equal(new Set(versions).size, versions.length);
  assert.equal(versionOf([{ ...a }, { ...b }]), versions[0]);
});

test('scripts joined, minified or not, share their top-level names as the files did, and AppFiles says where each starts', async () => {
  for (const text of [await minified('js', FILES), joined('js', FILES)]) {
    const context = vm.createContext({});
    vm.runInContext(text, context);
    assert.equal(context.answer, 42);
    const starts = context.AppFiles['bundle.js'];
    assert.deepEqual([...starts].map(([name]) => name), ['a.js', 'b.js']);
    const [[, a], [, b]] = starts;
    assert.equal(a, 0);
    assert.ok(text.slice(b).startsWith('(function'));
  }
  const small = await minified('js', FILES);
  assert.doesNotMatch(small, /a note/);
  assert.match(small, /longName/, 'a stack still names what it ran');
});

test('the hub serves the page with one script, one for after it draws and one stylesheet, each kept for a year under its version and compressed once', async (t) => {
  const hub = await inProcessHub(t);
  const shell = (await get(`${hub.base}/`)).body.toString();
  const links = [...shell.matchAll(/(?:<script[^>]* src|<link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]);
  const [css, late, js] = [appBundle('css'), appBundle('late'), appBundle('js')];
  assert.deepEqual(links, [`/_hub/app/bundle.css?v=${css.version}`, `/_hub/app/bundle-late.js?v=${late.version}`, `/_hub/app/bundle.js?v=${js.version}`]);
  for (const [link, bundle, type] of /** @type {const} */ ([[links[0], css, 'text/css'], [links[1], late, 'text/javascript'], [links[2], js, 'text/javascript']])) {
    const { text, brotli } = await bundle.made;
    const plain = await get(hub.base + link);
    assert.equal(plain.headers['content-type'], `${type}; charset=utf-8`);
    assert.equal(plain.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(plain.headers.vary, 'accept-encoding');
    assert.equal(plain.body.toString(), text);
    const gzip = await get(hub.base + link, { 'accept-encoding': 'gzip' });
    assert.equal(gzip.headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(gzip.body).toString(), text);
    await brotli;
    const br = await get(hub.base + link, { 'accept-encoding': 'gzip, deflate, br, zstd' });
    assert.equal(br.headers['content-encoding'], 'br');
    assert.equal(zlib.brotliDecompressSync(br.body).toString(), text);
    assert.ok(br.body.length < gzip.body.length);
    assert.equal((await get(`${hub.base}${link}x`)).headers['cache-control'], 'no-cache', 'another version is never pinned');
  }
  const single = await get(`${hub.base}/_hub/app/ui.js`);
  assert.equal(single.body.toString(), fs.readFileSync(new URL('../board/public/ui.js', import.meta.url), 'utf8'), 'a file is still served by its own name');
});

test('until the brotli copy is ready a browser gets the gzipped one', async () => {
  const text = 'body{}'.repeat(500);
  const waiting = { version: 'v', made: Promise.resolve({ text, gzip: Promise.resolve(zlib.gzipSync(text)), brotli: new Promise(() => {}), br: null }) };
  const { headers } = await appAnswer('bundle.css', { version: 'v', accept: 'gzip, br', bundle: /** @type {any} */ (waiting) });
  assert.equal(headers['content-encoding'], 'gzip');
  assert.equal(await appAnswer('gone.js'), null);
});

const chrome = sharedChrome();
// A phone-sized tab of the hub: open(path) loads a page, run(expression) evaluates in it, throwing what the page throws,
// and shown(selector) resolves once the page holds a match. errors and requests are what the page threw and asked for.
async function phone(t, hub) {
  const tab = await openTab(chrome.port);
  t.after(() => tab.close());
  const [errors, requests] = [[], []];
  tab.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Network.requestWillBeSent') requests.push(new URL(m.params.request.url).pathname);
  });
  for (const domain of ['Runtime', 'Page', 'Network']) await tab.cdp(`${domain}.enable`);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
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
  const shown = (selector) => run(`new Promise((resolve) => {
    const look = () => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) { watch.disconnect(); resolve(true); } };
    const watch = new MutationObserver(look);
    watch.observe(document, { subtree: true, childList: true, attributes: true });
    look();
  })`);
  return { errors, requests, open, run, shown };
}

test("a board opens from the bundle: its cards, a card's thread, Board Settings and a Hub setting, with no script error and no other script or stylesheet asked for", { skip: !chromeInstalled }, async (t) => {
  const site = path.join(web, 'sites', 'shop');
  const ago = (minutes) => new Date(Date.now() - 60000 * minutes).toISOString();
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'owner.json'), { topics: [], items: [] });
  write(path.join(site, 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'B1', title: 'feat: checkout shows the saved address', created: ago(60), lane: 'todo', lane_at: ago(60), phase: 'ready' }] });
  const { startBoard } = await import('../shared/start-board.mjs');
  const board = await startBoard(t, { site });
  write(path.join(web, 'manifest.json'), { sites: { shop: { dir: site, port: Number(new URL(board.base).port), github: 'o/r', cmd: ['node', fileURLToPath(new URL('../board/server.mjs', import.meta.url)), site] } } });
  const hub = await inProcessHub(t);
  const page = await phone(t, hub);
  await page.open('/shop/');
  await page.shown('details.item[data-key="shop/B1"]');
  await page.shown('head script[src*="bundle-late.js"]');
  const at = (p) => page.requests.indexOf(p);
  assert.ok(at('/shop/api/board') < at('/shop/api/sync'), 'the board comes before the rest of its data');
  assert.deepEqual(page.requests.filter((p) => /\.(js|css)$/.test(p) && p !== '/sw.js'), ['/_hub/app/bundle.css', '/_hub/app/bundle.js', '/_hub/app/bundle-late.js'], 'the late scripts load once, last');
  await page.run(`document.querySelector('details.item[data-key="shop/B1"] > summary').click()`);
  await page.shown('details.item[data-key="shop/B1"][open] [data-composer]');
  await page.open('/shop/settings.html');
  await page.shown('dialog[open]');
  await page.open('/_hub/');
  await page.shown('[data-settings-open]');
  await page.run(`document.querySelector('[data-settings-open]').click()`);
  await page.shown('dialog[open]');
  assert.deepEqual(page.errors, []);
});

test('the bundle knows its files by name and styles the page as the separate sheets do', { skip: !chromeInstalled }, async (t) => {
  const hub = await inProcessHub(t);
  const { errors, open, run } = await phone(t, hub);
  await open('/_hub/');
  assert.deepEqual(errors, []);
  const inBundle = (name) => run(`AppFiles[${JSON.stringify(name)}].map(([name]) => name)`);
  assert.deepEqual([...await inBundle('bundle.js'), ...await inBundle('bundle-late.js')].sort(), [...listed].sort());
  assert.equal(await run('ClaudeSite.root.replace(location.origin, "")'), '/_hub/app');
  // Each selector's rules in order, from the bundle and from the files one by one: a rule the minifier dropped or moved
  // to another selector shows as a difference.
  const selectors = await run(`(async () => {
    const names = (rules) => [...rules].flatMap((r) => r.selectorText ? r.selectorText.split(',').map((s) => s.trim()) : r.cssRules ? names(r.cssRules) : []);
    const of = (sheets) => [...new Set(sheets.flatMap((s) => names(s.cssRules)))].sort();
    const separate = await Promise.all(${JSON.stringify(sourcesOf('css').map((f) => (f.name === 'colors.css' ? '/_hub/colors.css' : `/_hub/app/${f.name}`)))}.map(async (u) => new CSSStyleSheet().replace(await (await fetch(u)).text())));
    const bundle = [...document.styleSheets].filter((s) => s.href?.includes('/bundle.css'));
    const [a, b] = [of(separate), of(bundle)];
    return { lost: a.filter((s) => !b.includes(s)), added: b.filter((s) => !a.includes(s)), sheets: bundle.length };
  })()`);
  assert.deepEqual(selectors, { lost: [], added: [], sheets: 1 });
});
