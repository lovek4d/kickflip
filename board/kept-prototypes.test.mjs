// [A device keeps the prototypes of active tasks](../docs/adr/2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)
// What the server packs of a prototype, and a kept one opened in headless Chrome over a real hub and board.
import { inProcessHub, web, write } from '../hub/hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, setScreen, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { cardPrototypesOf, packOf } from './prototype-pack.mjs';
import { freshSync, keptOf, patchSince, stamp } from './sync.mjs';

const chrome = sharedChrome();
const designs = (...keys) => keys.map((key) => ({ key, label: `Option ${key}` }));
function optionFiles(site, files) {
  for (const [file, source] of Object.entries(files)) write(path.join(site, 'public', 'prototypes', file), source);
}

test('a pack holds each option and every file it imports, another prototype\'s too, each import naming its file by its kept name', async () => {
  const site = tempDir('pack-');
  optionFiles(site, {
    'cart/A.js': "import { row } from './shared.js?v=2';\nexport { x } from \"../old/x.js\";\nexport const render = async (stage) => { await import('./late.js'); stage.innerHTML = row; };",
    'cart/shared.js': "import './A.js';\nexport const row = 'row';",
    'cart/late.js': 'export {};',
    'old/x.js': 'export const x = 1;',
    'old/unused.js': 'export {};',
  });
  const pack = await packOf(site, { topic: 'cart', title: 'Cart', options: designs('A', 'B') });
  assert.deepEqual(pack, {
    title: 'Cart',
    options: [{ key: 'A', label: 'Option A', src: 'kept:cart/A.js', file: 'prototypes/cart/A.js' }, { key: 'B', label: 'Option B', src: null, file: 'prototypes/cart/B.js' }],
    files: {
      'kept:cart/A.js': "import { row } from 'kept:cart/shared.js';\nexport { x } from \"kept:old/x.js\";\nexport const render = async (stage) => { await import('kept:cart/late.js'); stage.innerHTML = row; };",
      'kept:cart/shared.js': "import 'kept:cart/A.js';\nexport const row = 'row';",
      'kept:cart/late.js': 'export {};',
      'kept:old/x.js': 'export const x = 1;',
    },
  });
});

// docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md
test('a pack of a prototype whose options are one file holds that file once and says so', async () => {
  const site = tempDir('pack-');
  const source = 'export const render = () => {};';
  optionFiles(site, { 'cart/design.js': source, 'cart/A.js': 'export {};' });
  const drawn = { src: 'kept:cart/design.js', file: 'prototypes/cart/design.js' };
  assert.deepEqual(await packOf(site, { topic: 'cart', title: 'Cart', options: designs('A', 'B'), design: 'design.js', scripts: 'none' }), {
    title: 'Cart', options: designs('A', 'B').map((o) => ({ ...o, ...drawn })), files: { 'kept:cart/design.js': source }, design: 'design.js', scripts: 'none',
  });
});

test('a prototype whose files only load at an address of their own is not packed, nor is a file outside the prototypes', async () => {
  const site = tempDir('pack-');
  optionFiles(site, {
    'worked/A.js': 'export const render = () => import(`./x.js?${Date.now()}`);',
    'meta/A.js': 'export const at = import.meta.url;',
    'rooted/A.js': "import '/shop/claude.js';",
    'asked/A.js': 'const q = new URLSearchParams(location.search);',
    'styled/A.js': "export const render = (stage) => document.querySelectorAll('link[rel=\"stylesheet\"]').forEach((l) => stage.append(l.cloneNode()));",
    'through/A.js': "import '../styled/A.js';",
    'told/A.js': "// The board's stylesheet at a location of its own.\nexport const render = () => {};",
    'out/A.js': "import '../../secret.js';",
  });
  write(path.join(site, 'public', 'secret.js'), 'export {};');
  assert.ok(await packOf(site, { topic: 'told', title: 'Told', options: designs('A') }), 'words are no use of one');
  for (const topic of ['worked', 'meta', 'rooted', 'asked', 'styled', 'through']) assert.equal(await packOf(site, { topic, title: topic, options: designs('A') }), null, topic);
  const out = await packOf(site, { topic: 'out', title: 'Out', options: designs('A') });
  assert.deepEqual(Object.keys(out.files), ['kept:out/A.js']);
});

test("a task brings each recorded prototype of its rounds and thread, and an edited option file comes with the next read", async () => {
  const site = tempDir('pack-');
  optionFiles(site, { 'one/A.js': 'export const n = 1;', 'two/A.js': 'export const n = 2;' });
  write(path.join(site, 'data', 'prototypes.json'), { prototypes: ['one', 'two'].map((topic) => ({ id: topic, topic, title: topic, options: designs('A') })) });
  const item = (key, ...urls) => ({ key, prototypes: urls.length ? { pages: urls.map((url) => ({ url })) } : null });
  const items = [item('w/A', 'prototype-one.html?q=q1', 'prototype-two.html', 'prototype-gone.html?q=q2'), item('w/B'), item('w/C', 'prototype-gone.html')];
  const was = await cardPrototypesOf(site, items);
  assert.deepEqual(Object.entries(was).map(([key, packs]) => [key, Object.keys(packs).sort()]), [['w/A', ['one', 'two']]]);
  const marked = await packOf(site, { topic: 'one', title: 'One', options: designs('A'), scripts: 'none', styles: 'board' });
  assert.deepEqual([marked.scripts, marked.styles], ['none', 'board']);
  optionFiles(site, { 'one/A.js': 'export const n = 100;' });
  assert.equal((await cardPrototypesOf(site, items))['w/A'].one.files['kept:one/A.js'], 'export const n = 100;');
});

// The page's scripts that keep and clean up, over caches the test reads.
function pageScripts(saved = []) {
  const urls = new Set(saved);
  const caches = { open: async () => ({ keys: async () => [...urls].map((url) => ({ url })), delete: async (url) => urls.delete(url) }) };
  const context = vm.createContext({ caches, URL, location: { href: 'https://mac.ts.net/shop/', hostname: 'mac.ts.net', host: 'mac.ts.net' }, navigator: { onLine: true }, setTimeout, clearTimeout });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-patch.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'ui-snapshot.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  return { ui: context.BoardUI, urls };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test('whatever a task or a round goes through, the device holds the prototypes of the active tasks and no other, asleep meanwhile or not', () => {
  const { ui } = pageScripts();
  const pack = (n) => ({ cart: { title: 'Cart', options: [], files: { 'kept:cart/A.js': `export const n = ${n};` } } });
  const card = (key, lane) => ({ key, lane, title: key });
  const both = { 'w/A': pack(1), 'w/B': pack(2) };
  /** @type {Record<string, any[]>} what the board becomes, in turn: [its items, each task's packs, the tasks whose packs a device then holds] */
  const states = {
    start: [[card('w/A', 'progress'), card('w/B', 'todo')], both],
    'moved to Done': [[card('w/A', 'done'), card('w/B', 'todo')], both, ['w/B']],
    reopened: [[card('w/A', 'review'), card('w/B', 'todo')], both, ['w/A', 'w/B']],
    'archived, deleted or folded': [[card('w/B', 'todo')], both, ['w/B']],
    'back on the board': [[card('w/A', 'todo'), card('w/B', 'todo')], both, ['w/A', 'w/B']],
    'its round removed': [[card('w/A', 'todo'), card('w/B', 'todo')], { 'w/B': pack(2) }, ['w/B']],
    'a round changed': [[card('w/A', 'todo'), card('w/B', 'todo')], { 'w/A': pack(3), 'w/B': pack(2) }, ['w/A', 'w/B']],
  };
  let sync = freshSync(1000);
  let at = 0;
  // The board of a state as the server stamps it, with what it keeps.
  const served = (/** @type {any} */ [items, cardPrototypes]) => {
    const kept = keptOf({ threadViews: {}, cardNotes: {}, cardResolved: {}, cardRuns: {}, cardPrototypes }, items);
    kept.threads = new Map();
    const stamped = stamp(sync, { generatedAt: `2026-12-25T10:00:${String(at++).padStart(2, '0')}Z`, items, owner: [], ownerTopics: [] }, kept);
    sync = stamped.sync;
    return { ...stamped, kept };
  };
  // A device's copy caught up from the board as it is now: → the copy it saves.
  const caughtUp = (copy, now) => {
    const patch = plain(patchSince(now.sync, now.board, copy.board.version, now.kept));
    const kept = ui.keptMaps(copy);
    const board = ui.applyPatch(copy.board, patch);
    ui.takePatched('prototypes', kept.prototypes, patch.prototypes || {});
    ui.dropUnkept(kept, board.items);
    return plain(ui.copyOf(board, kept, { shape: '1', savedAt: board.generatedAt }));
  };
  const { start, ...rest } = states;
  const first = served(start);
  const from = plain(ui.copyOf(first.board, { ...ui.keptMaps(), prototypes: new Map(Object.entries(both)) }, { shape: '1', savedAt: first.board.generatedAt }));
  let awake = from;
  for (const [what, state] of Object.entries(rest)) {
    const now = served(state);
    awake = caughtUp(awake, now);
    const wanted = Object.fromEntries(state[2].map((key) => [key, state[1][key]]));
    assert.deepEqual(awake.prototypes, wanted, what);
    assert.deepEqual(caughtUp(from, now).prototypes, wanted, `${what}, while the device was away`);
  }
});

test("the worker's copies of prototypes go with their task, but for one an open sheet shows, and a closed board's all go", async () => {
  const at = 'https://mac.ts.net/shop/';
  const [cart, old, shown, visual, picture] = ['prototype-cart.html?q=q1&variant=B', 'prototype-old.html?q=q2', 'prototype-shown.html', 'visuals/A/look.html', 'uploads/1-shot.png'].map((p) => at + p);
  const others = [`${at}ui.js?v=1`, 'https://mac.ts.net/', 'https://mac.ts.net/_hub/app/bundle.js?v=1', 'https://mac.ts.net/learn/visuals/D/x.html'];
  const { ui, urls } = pageScripts([cart, old, shown, visual, picture, ...others]);
  const items = [{ key: 'w/A', lane: 'todo', prototypes: { pages: [{ url: 'prototype-cart.html?q=q1' }] } }, { key: 'w/D', lane: 'done', prototypes: { pages: [{ url: 'prototype-old.html?q=q2' }] } }];
  await ui.dropPages(at, items, [shown]);
  assert.deepEqual([...urls], [cart, shown, visual, picture, ...others]);
  await ui.dropGone(new Set(['learn']));
  assert.deepEqual([...urls], others.slice(1));
});

// Each option tells the page around it what it drew and what it can reach.
const optionSource = (key) => `import { drew } from './shared.js';
export function render(stage) { stage.innerHTML = '<p>${key}</p>'; drew('${key}'); }`;
const SHARED = `const tries = (fn) => { try { return fn(); } catch { return 'refused'; } };
export const drew = (option) => top.postMessage({ option, origin: self.origin, page: tries(() => typeof top.document.body), stored: tries(() => localStorage.length) }, '*');`;

test("a kept prototype opens from the device with the network off, in its sandbox, switches option and lists its rounds; it goes from the device with its task's close, stays in an open sheet, and comes back with a reopen", { skip: !chromeInstalled }, async (t) => {
  const site = path.join(web, 'sites', 'shop');
  const at = new Date(Date.now() - 3600_000).toISOString();
  const items = (lane) => ({ repo: 'o/r', items: [
    { id: 'B1', title: 'feat: the cart', created: at, lane, lane_at: at, ...(lane === 'done' ? {} : { phase: 'discussing' }) },
    { id: 'B2', title: 'feat: the shelf', created: at, lane: 'done', lane_at: at },
  ] });
  const itemsFile = path.join(site, 'data', 'items.json');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(itemsFile, items('todo'));
  const question = (id, card, topic, more = {}) => ({ id, topic: `item:shop/${card}`, question: 'Which?', url: `prototype-${topic}.html?q=${id}`, asked_at: at, options: designs('A', 'B').map((k) => ({ id: k.key, label: k.label })), ...more });
  write(path.join(site, 'data', 'owner.json'), { topics: [], items: [question('q1', 'B1', 'cart'), question('q3', 'B1', 'cart-again', { round: 2 }), question('q2', 'B2', 'shelf')] });
  const topics = ['cart', 'cart-again', 'shelf'];
  write(path.join(site, 'data', 'prototypes.json'), { prototypes: topics.map((topic) => ({ id: topic, topic, title: topic, options: designs('A', 'B') })) });
  optionFiles(site, Object.fromEntries(topics.flatMap((topic) => [[`${topic}/A.js`, optionSource('A')], [`${topic}/B.js`, optionSource('B')], [`${topic}/shared.js`, SHARED]])));
  const { startBoard } = await import('../shared/start-board.mjs');
  const board = await startBoard(t, { site });
  write(path.join(web, 'manifest.json'), { sites: { shop: { dir: site, port: Number(new URL(board.base).port), github: 'o/r', cmd: ['node', fileURLToPath(new URL('./server.mjs', import.meta.url)), site] } } });
  const hub = await inProcessHub(t);

  const tab = await openTab(chrome.port);
  t.after(() => tab.close());
  for (const domain of ['Runtime', 'Page', 'Network']) await tab.cdp(`${domain}.enable`);
  await setScreen(tab, { width: 390, height: 800, touch: true });
  const run = async (expression) => {
    const r = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  // Resolves once the expression is truthy in the page, read again at each option's message and each write to IndexedDB.
  const reached = async (expression, what) => assert.ok(await run(`new Promise((resolve) => {
    const look = async () => { if (await (${expression})) { news.removeEventListener('news', look); resolve(true); } };
    news.addEventListener('news', look);
    look();
  })`), what);
  const network = (offline) => tab.cdp('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `if (window === top) {
    window.heard = [];
    window.news = new EventTarget();
    const tell = () => news.dispatchEvent(new Event('news'));
    addEventListener('message', (e) => { if (e.data?.option && e.data.origin) { heard.push(e.data); tell(); } });
    const { transaction } = IDBDatabase.prototype;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      if (args[1] === 'readwrite') tx.addEventListener('complete', tell);
      return tx;
    };
  }` });
  // Does what loads another page, and waits for its load.
  const loads = async (act) => {
    const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
    await act();
    await loaded;
  };
  await loads(() => tab.cdp('Page.navigate', { url: `${hub.base}/shop/` }));
  const KEPT = "BoardUI.boardCopy(new URL('/shop/', location.href).href).then((c) => JSON.stringify(Object.entries(c?.prototypes || {}).map(([key, packs]) => [key, Object.keys(packs)])))";
  const CART = '[["shop/B1",["cart","cart-again"]]]';
  await reached(`${KEPT}.then((kept) => kept === '${CART}')`, "the active task's prototypes are on the device, and the Done task's isn't");
  await run('BoardUI.prototypeParts().then(() => true)');
  // The clean-up by the board as the server sends it, of pages the worker saved as they opened.
  assert.deepEqual(await run(`(async () => {
    const key = new URL('/shop/', location.href).href;
    const cache = await caches.open('hub-app');
    for (const page of ['prototype-cart.html?q=q1', 'prototype-shelf.html?q=q2']) await cache.put(key + page, new Response('saved'));
    await BoardUI.dropPages(key, (await BoardUI.boardCopy(key)).board.items);
    return (await cache.keys()).map((r) => r.url.slice(key.length)).filter((page) => page.startsWith('prototype-'));
  })()`), ['prototype-cart.html?q=q1'], "an open task's saved page stays and a Done task's goes");

  const FRAME = "document.querySelector('iframe.reader-frame')";
  const open = (topic, q) => run(`AppShell.open(new URL('/shop/prototype-${topic}.html?q=${q}', location.href).href)`);
  await network(true);
  await open('cart', 'q1');
  await reached('heard.length', 'the first option draws with the network off');
  assert.deepEqual(await run('heard'), [{ option: 'A', origin: 'null', page: 'refused', stored: 'refused' }]);
  assert.equal(await run(`${FRAME}.contentDocument.querySelector('.kit-frame').getAttribute('sandbox')`), 'allow-scripts');
  assert.equal(await run(`Boolean(${FRAME}.contentDocument.querySelector('[data-ps="check"]:not(:disabled)[aria-label^="Pick "]'))`), true, "the pill reads the board's question");
  await run(`${FRAME}.contentDocument.querySelector('[data-ps="go"][data-option="B"]').click()`);
  await reached('heard.length === 2', 'the pill switches the option');
  assert.equal(await run('heard[1].option'), 'B');
  assert.match(await run(`${FRAME}.keptPage.url`), /\/shop\/prototype-cart\.html\?q=q1&variant=B$/, 'the page keeps the option in its address');
  // Its stage opened anew starts at the option it is on, by the data written into it.
  await run(`heard.length = 0; ${FRAME}.contentDocument.querySelector('.kit-frame').srcdoc = ${FRAME}.keptPage.stage('B')`);
  await reached('heard.length', 'the stage draws again');
  assert.equal(await run('heard[0].option'), 'B');
  // docs/adr/2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md: its stage has the scripts its record has.
  // docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md: and the board's look only where that has it.
  assert.deepEqual(await run(`(async () => {
    const parts = await BoardUI.prototypeParts();
    const has = (scripts, styles) => {
      const html = BoardUI.keptViewer(parts, { topic: 't', pack: { title: 'T', options: [], files: {}, scripts, styles }, url: '', site: location.href }).page.stage('A');
      const look = [html.includes('<style data-app>'), html.includes('<!--board look-->'), html.includes('class="toast" id="protoToast"')];
      return [html.includes('sidebar,sidebarBody'), html.includes('OldPrototypeKit = {'), ...new Set(look)].join();
    };
    const app = parts.app.some((text) => text.includes('sidebar,sidebarBody'));
    return [app, has('none'), has('none', 'board'), has('board'), has(undefined)];
  })()`), [true, 'false,false,false', 'false,false,true', 'true,false,true', 'true,true,true']);
  // docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md: and says whether one file draws every option.
  assert.deepEqual(await run(`(async () => {
    const parts = await BoardUI.prototypeParts();
    return ['design.js', undefined].map((design) => {
      const html = BoardUI.keptViewer(parts, { topic: 't', pack: { title: 'T', options: [], files: {}, design, scripts: 'none' }, url: '', site: location.href }).page.stage('A');
      return JSON.parse(new DOMParser().parseFromString(html, 'text/html').getElementById('prototypeData').textContent).design ?? null;
    });
  })()`), ['design.js', null]);
  const PILL = `document.querySelector('.reader-sheet [data-ps-top="pages"]')`;
  assert.equal(await run(`${PILL}.textContent`), 'Round 1 of 2 · earlier');
  await run(`${PILL}.click()`);
  assert.deepEqual(await run(`[...document.querySelectorAll('.reader-sheet .ps-sheet :is(h3, [data-ps-page])')].map((el) => el.textContent)`),
    ['Rounds on B1', 'Round 2open', 'Round 1 · showingopen']);
  await run(`${PILL}.click()`);
  await network(false);

  // [A prototype opens full screen from its pill](../docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md)
  // Its option takes the whole window, and back returns to it in the sheet, though the browser dropped the board's page:
  // a lock held keeps a page out of the browser's page cache.
  await run(`(navigator.locks.request('held', () => new Promise(() => {})), true)`);
  await loads(() => run(`(${FRAME}.contentDocument.querySelector('[data-ps="demo"]').click(), true)`));
  await reached('heard.length', 'the demo draws');
  assert.deepEqual(await run('[location.pathname + location.search, heard[0].option, heard[0].origin, heard[0].stored]'), ['/shop/prototype-cart.demo?variant=B', 'B', 'null', 'refused']);
  await loads(() => run('(history.back(), true)'));
  assert.equal(await run(`performance.getEntriesByType('navigation')[0].type`), 'back_forward', 'the board loaded anew');
  await reached('heard.length', 'the prototype draws again');
  assert.deepEqual(await run(`[location.pathname,heard[0].option, ${FRAME}.contentDocument.querySelector('.ps-seg[aria-pressed="true"]').dataset.option]`), ['/shop/', 'B', 'B']);
  await reached(`${KEPT}.then((kept) => kept === '${CART}')`, 'its device copy is as it was');
  // [The app makes no browser history](../docs/adr/2026-12-30-1900-the-app-makes-no-browser-history.md): a move after
  // that adds no step, though the demo did.
  const steps = await run('history.length');
  await run(`AppShell.open(new URL('/_hub/', location.href).href)`);
  await reached(`location.pathname === '/_hub/'`, 'the Hub page shows');
  await run(`AppShell.open(new URL('/shop/', location.href).href)`);
  await reached(`location.pathname === '/shop/' && ${FRAME}`, 'the board shows again with its prototype');
  assert.equal(await run('history.length'), steps);

  write(itemsFile, items('done'));
  board.changed('data/items.json');
  await reached(`${KEPT}.then((kept) => kept === '[]')`, "a closed task's prototype leaves the device");
  assert.equal(await run(`${FRAME}.contentDocument.documentElement.dataset.option`), 'B', 'the one being looked at stays');
  write(itemsFile, items('todo'));
  board.changed('data/items.json');
  await reached(`${KEPT}.then((kept) => kept === '${CART}')`, "a reopened task's prototype comes back");

  // A Done task's opens from the host, as it did.
  await run('heard.length = 0');
  await open('shelf', 'q2');
  await reached('heard.length', 'it draws');
  assert.equal(await run(`${FRAME}.keptPage === undefined && [...document.querySelectorAll('iframe.reader-frame')].some((f) => f.src.includes('/shop/prototype-shelf.html'))`), true);
  await run(`heard.length = 0; ${FRAME}.contentDocument.querySelector('[data-ps="go"][data-option="B"]').click()`);
  await reached('heard.length', 'it switches');
  await loads(() => tab.cdp('Page.reload'));
  await reached('heard.length', 'a reload brings back the one on top');
  assert.equal(await run(`[...document.querySelectorAll('iframe.reader-frame')].filter((f) => /prototype-shelf\\.html\\?q=q2$/.test(f.src)).length`), 1);
  // docs/adr/2027-01-01-0510-a-prototype-is-drawn-once-its-frame-has-a-size.md: the one beneath has no size until it shows.
  await run(`document.querySelector('#readerSheet [data-reader="close"]').click()`);
  await reached('heard.length === 2', 'the one beneath draws as it shows');
  assert.deepEqual(await run('heard.map((h) => h.option)'), ['B', 'B'], 'each on its option, with no other drawn first');
  fs.rmSync(path.join(web, 'manifest.json'));
});
