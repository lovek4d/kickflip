// [A device keeps the visuals and pictures of active tasks](../docs/adr/2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md)
// What the page fetches and deletes of them, and each opened in headless Chrome over a real hub and board with the
// network off, never opened before.
import { inProcessHub, web, write } from '../hub/hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';

const chrome = sharedChrome();
const AT = 'https://mac.ts.net/shop/';

// The page's scripts over a cache of urls. answer(url) → a response's {ok, status}, or throws; room, what the browser
// says is free; refuses(url), whether it refuses to save one. asked lists each URL fetched.
/** @param {string[]} saved @param {{answer?: (url: string) => any, room?: number, refuses?: (url: string) => boolean}} [options] */
function page(saved = [], { answer = () => ({ ok: true, status: 200 }), room = 1e9, refuses = () => false } = {}) {
  const urls = new Set(saved);
  const device = { urls, asked: [], answer, room, refuses };
  const cache = {
    keys: async () => [...urls].map((url) => ({ url })),
    delete: async (url) => urls.delete(url),
    put: async (url) => { if (device.refuses(url)) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); urls.add(url); },
  };
  const context = vm.createContext({
    caches: { open: async () => cache }, URL, AbortSignal, setTimeout, clearTimeout,
    fetch: async (url) => { device.asked.push(url); return device.answer(url); },
    location: { href: AT, hostname: 'mac.ts.net', host: 'mac.ts.net' },
    navigator: { onLine: true, storage: { estimate: async () => ({ quota: device.room, usage: 0 }) } },
  });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-patch.js', 'ui-snapshot.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  return Object.assign(device, { ui: context.BoardUI });
}
const card = (key, lane) => ({ key, lane, title: key });
const visual = (link) => ({ kind: 'visual', link });
const message = (...files) => ({ who: 'love', files: files.map((f) => ({ name: f, url: `uploads/${f}`, type: f.endsWith('.png') ? 'image/png' : 'text/plain' })) });
const files = (...paths) => paths.map((p) => AT + p);

test('whatever a task goes through, the device holds the visuals and pictures its active tasks name and no other, and fetches only what it lacks', async () => {
  const opened = files('visuals/D/old.html', 'visuals/A/gone.html');
  const others = ['prototype-cart.html', 'ui.js?v=1'].map((p) => AT + p).concat('https://mac.ts.net/learn/visuals/A/x.html');
  const d = page([...opened, ...others]);
  const threads = new Map(Object.entries({
    'w/A': [visual('visuals/A/look.html'), message('1-shot.png', '2-run.log')],
    'w/B': [visual('visuals/B/flow.html')],
    'w/D': [visual('visuals/D/old.html'), message('3-done.png')],
  }));
  const keep = async (...items) => {
    d.asked.length = 0;
    await d.ui.keepFiles(AT, items, threads);
    return { held: [...d.urls].filter((url) => !others.includes(url)).sort(), asked: [...d.asked] };
  };
  const A = files('visuals/A/look.html', 'uploads/1-shot.png');
  const B = files('visuals/B/flow.html');
  const done = card('w/D', 'done');
  assert.deepEqual(await keep(card('w/A', 'progress'), card('w/B', 'todo'), done), { held: [...A, ...B].sort(), asked: [A[0], B[0], A[1]] }, "the visuals first; a Done task's go");
  assert.deepEqual(await keep(card('w/A', 'review'), card('w/B', 'todo'), done), { held: [...A, ...B].sort(), asked: [] }, 'nothing twice');
  assert.deepEqual(await keep(card('w/A', 'done'), card('w/B', 'todo'), done), { held: B, asked: [] }, 'moved to Done');
  assert.deepEqual(await keep(card('w/A', 'todo'), card('w/B', 'todo'), done), { held: [...A, ...B].sort(), asked: A }, 'reopened');
  assert.deepEqual(await keep(card('w/B', 'todo')), { held: B, asked: [] }, 'archived, deleted or folded');
  threads.set('w/B', [...threads.get('w/B'), { ...visual('visuals/B/flow-2.html'), replaces: 'visuals/B/flow.html' }, message('4-new.png')]);
  assert.deepEqual((await keep(card('w/B', 'todo'))).asked, files('visuals/B/flow-2.html', 'uploads/4-new.png'), 'a new version and a new picture');
  assert.deepEqual(others.filter((url) => !d.urls.has(url)), []);
});

test("a message's pictures are its own and those of every reply to it, each answer's of a folded submit included, and go with its task", async () => {
  const d = page();
  const reply = (...names) => ({ md: 'Like this', at: '2026-12-25T10:00:00Z', ...message(...names) });
  const [first, second] = [[reply('2-first.png', '3-run.log'), reply('4-second.png')], [reply('5-other.png')]];
  const threads = new Map([['w/A', [
    { ...message('1-asked.png'), replies: first },
    { ...message(), kind: 'owner-answer', replies: first, answers: [{ replies: first }, { replies: second }, {}] },
    { who: 'claude', text: 'No files' },
  ]]]);
  await d.ui.keepFiles(AT, [card('w/A', 'todo')], threads);
  const all = files('uploads/1-asked.png', 'uploads/2-first.png', 'uploads/4-second.png', 'uploads/5-other.png');
  assert.deepEqual([d.asked, [...d.urls]], [all, all]);
  await d.ui.keepFiles(AT, [card('w/A', 'done')], threads);
  assert.deepEqual([...d.urls], []);
});

test("what an open sheet shows stays as its task closes, and goes with the sync after the sheet's close", async () => {
  const [shown] = files('visuals/A/look.html');
  const d = page([shown]);
  const threads = new Map([['w/A', [visual('visuals/A/look.html')]]]);
  await d.ui.keepFiles(AT, [card('w/A', 'done')], threads, [shown]);
  assert.deepEqual([...d.urls], [shown]);
  await d.ui.keepFiles(AT, [card('w/A', 'done')], threads);
  assert.deepEqual([...d.urls], []);
});

test("with little room nothing more is saved; a file refused or missing is passed over and not asked for again; and a host out of reach ends the turn, which the next sync takes up", async () => {
  const items = [card('w/A', 'todo')];
  const [big, small, missing] = files('uploads/1-big.png', 'uploads/2-small.png', 'uploads/3-missing.png');
  const threads = new Map([['w/A', [message('1-big.png', '3-missing.png', '2-small.png')]]]);
  const d = page([], { room: 10e6, refuses: (url) => url === big, answer: (url) => (url === missing ? { ok: false, status: 404 } : { ok: true, status: 200 }) });
  const keep = async () => { d.asked.length = 0; await d.ui.keepFiles(AT, items, threads); return [d.asked, [...d.urls]]; };
  assert.deepEqual(await keep(), [[], []], 'no room');
  d.room = 1e9;
  const { answer } = d;
  d.answer = () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await keep(), [[big], []], 'out of reach');
  d.answer = () => ({ ok: false, status: 502 });
  assert.deepEqual(await keep(), [[big], []], 'the hub down');
  d.answer = answer;
  assert.deepEqual(await keep(), [[big, missing, small], [small]]);
  assert.deepEqual(await keep(), [[], [small]]);
});

test("a newer sync's list takes over from one still loading, and one file loads at a time whichever board's it is", async () => {
  let loading = 0;
  let most = 0;
  const d = page([], { answer: async () => { most = Math.max(most, ++loading); await new Promise((r) => setImmediate(r)); loading--; return { ok: true, status: 200 }; } });
  const threads = (...names) => new Map([['w/A', names.map((n) => visual(`visuals/A/${n}.html`))]]);
  const items = [card('w/A', 'todo')];
  const learn = 'https://mac.ts.net/learn/';
  await Promise.all([d.ui.keepFiles(AT, items, threads('a', 'b')), d.ui.keepFiles(learn, items, threads('x')), d.ui.keepFiles(AT, items, threads('c'))]);
  assert.deepEqual([[...d.urls].sort(), most], [[`${learn}visuals/A/x.html`, ...files('visuals/A/c.html')].sort(), 1]);
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test("a visual, a report and a picture never opened before open with the network off; the first board asks for none; they go with the task's close and come back with a reopen", { skip: !chromeInstalled }, async (t) => {
  const site = path.join(web, 'sites', 'shop');
  const now = Date.now();
  const at = (min) => new Date(now - min * 60_000).toISOString();
  const items = (lane) => ({ repo: 'o/r', items: [
    { id: 'B1', title: 'feat: the cart', created: at(60), lane, lane_at: at(60), ...(lane === 'done' ? {} : { phase: 'discussing' }) },
    { id: 'B2', title: 'feat: the shelf', created: at(60), lane: 'done', lane_at: at(60) },
  ] });
  const itemsFile = path.join(site, 'data', 'items.json');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(itemsFile, items('todo'));
  const drawing = (id, name) => {
    write(path.join(site, 'public', 'visuals', id, `${name}.html`), `<!doctype html><title>${name}</title><body><script>top.postMessage({ drew: '${name}', origin: self.origin }, '*')</script></body>`);
    return { ts: at(50), who: 'claude', kind: 'visual', text: name, link: `visuals/${id}/${name}.html` };
  };
  const RUN = at(55);
  write(path.join(site, 'data', 'agents', 'B1@reader-1.json'), { kind: 'reader', model: 'opus', beside: true, started: RUN, done: at(52), report: 'r.report.md' });
  write(path.join(site, 'data', 'run-notes', 'r.report.md'), `# The cart holds\n\n${'- a line\n'.repeat(40)}`);
  const report = { ts: at(52), who: 'Reader', kind: 'report', run: RUN, text: "Claude Opus reader's report", link: `notes.html?run=${encodeURIComponent(RUN)}&report=1` };
  const thread = (id, lines) => write(path.join(site, 'data', 'threads', `shop__${id}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  thread('B1', [drawing('B1', 'look'), report]);
  thread('B2', [drawing('B2', 'old')]);
  const upload = (file) => { const to = path.join(site, 'data', 'uploads', file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, PNG); write(path.join(path.dirname(to), '.meta', `${file}.json`), { name: file, type: 'image/png' }); return { name: file, url: `uploads/${file}`, type: 'image/png' }; };
  const event = (id, file) => ({ id, ts: at(40), kind: 'item-message', data: { key: 'shop/B1', text: `See ${file}`, files: [upload(file)] } });
  const eventsFile = path.join(site, 'data', 'events.jsonl');
  write(eventsFile, `${JSON.stringify(event('e1', '1-shot.png'))}\n`);

  const { startBoard } = await import('../shared/start-board.mjs');
  const board = await startBoard(t, { site });
  write(path.join(web, 'manifest.json'), { sites: { shop: { dir: site, port: Number(new URL(board.base).port), github: 'o/r', cmd: ['node', fileURLToPath(new URL('./server.mjs', import.meta.url)), site] } } });
  const hub = await inProcessHub(t);
  const tab = await openTab(chrome.port);
  t.after(() => tab.close());
  for (const domain of ['Runtime', 'Page', 'Network']) await tab.cdp(`${domain}.enable`);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  const run = async (expression) => {
    const r = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  // Resolves once the expression is truthy in the page, read again at each frame's message, each change to the caches and
  // each change to the page.
  const reached = async (expression, what) => assert.ok(await run(`new Promise((resolve) => {
    const look = async () => { if (await (${expression})) { news.removeEventListener('news', look); resolve(true); } };
    news.addEventListener('news', look);
    look();
  })`), what);
  const asked = [];
  tab.on((m) => { if (m.method === 'Network.requestWillBeSent') asked.push(new URL(m.params.request.url).pathname + new URL(m.params.request.url).search); });
  await tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `if (window === top) {
    window.heard = [];
    window.news = new EventTarget();
    const tell = () => news.dispatchEvent(new Event('news'));
    addEventListener('message', (e) => { if (e.data?.drew) { heard.push(e.data); tell(); } });
    for (const name of ['put', 'delete']) {
      const own = Cache.prototype[name];
      Cache.prototype[name] = function (...args) { const done = own.apply(this, args); done.then(tell, tell); return done; };
    }
    addEventListener('DOMContentLoaded', () => new MutationObserver(tell).observe(document.body, { childList: true, subtree: true, attributes: true }));
    navigator.serviceWorker.addEventListener('controllerchange', tell);
  }` });
  await tab.cdp('Page.navigate', { url: `${hub.base}/shop/` });
  await reachedLoad(tab, run);
  const HELD = `caches.open('hub-app').then((c) => c.keys()).then((all) => all.map((r) => new URL(r.url).pathname).filter((p) => /^\\/shop\\/(visuals|uploads)\\//.test(p)).sort().join(' '))`;
  const KEPT = '/shop/uploads/1-shot.png /shop/visuals/B1/look.html';
  await reached(`${HELD}.then((held) => held === '${KEPT}')`, "the active task's visual and picture are on the device, and the Done task's visual isn't");
  await reached('navigator.serviceWorker.controller', 'the worker answers for the page');
  const place = (part) => asked.findIndex((p) => p.includes(part));
  assert.ok(place('api/sync?cards=done') > -1);
  for (const part of ['visuals/B1/look.html', 'uploads/1-shot.png']) assert.ok(place(part) > place('api/sync?cards=done'), `${part} is asked for after the sync`);
  assert.equal(place('visuals/B2'), -1);

  // The tab's network is off, and the board refuses what the worker, which has a network of its own, asks for.
  let away = false;
  const { emit } = board.server;
  board.server.emit = function (name, ...args) {
    if (name !== 'request' || !away) return emit.call(this, name, ...args);
    args[1].writeHead(503).end();
    return true;
  };
  const offline = (off) => {
    away = off;
    return tab.cdp('Network.emulateNetworkConditions', { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  };
  await offline(true);
  await run("AppShell.open(new URL('/shop/visuals/B1/look.html', location.href).href)");
  await reached('heard.length', 'the visual draws');
  assert.deepEqual(await run('heard[0]'), { drew: 'look', origin: 'null' }, 'in its sandbox');
  await run(`document.querySelector('#readerSheet [data-reader="close"]').click()`);
  await run("AppShell.open(new URL('/shop/#selectedCard=shop/B1', location.href).href)");
  await reached(`document.querySelector('[data-thread="shop/B1"] .link.report a')`, 'the thread draws');
  await run(`document.querySelector('[data-thread="shop/B1"] .link.report a').click()`);
  await reached(`document.querySelector('#readerSheet .reader-md h1')?.textContent === 'The cart holds'`, 'the report draws');
  await run(`document.querySelector('#readerSheet [data-reader="close"]').click()`);
  await run(`document.querySelector('[data-thread="shop/B1"] a.file-thumb').click()`);
  assert.equal(await run(`(async () => { const img = document.querySelector('#lightbox img'); await img.decode(); return img.naturalWidth; })()`), 1, 'the picture draws');
  await run(`document.querySelector('#lightbox [data-lightbox="close"]').click()`);
  await offline(false);

  thread('B1', [drawing('B1', 'look'), report, { ...drawing('B1', 'look-2'), replaces: 'visuals/B1/look.html' }]);
  fs.appendFileSync(eventsFile, `${JSON.stringify(event('e2', '2-shot.png'))}\n`);
  board.changed('data/threads/shop__B1.jsonl');
  board.changed('data/events.jsonl');
  const ALL = '/shop/uploads/1-shot.png /shop/uploads/2-shot.png /shop/visuals/B1/look-2.html /shop/visuals/B1/look.html';
  await reached(`${HELD}.then((held) => held === '${ALL}')`, 'a new version and a new picture come with the next sync');
  write(itemsFile, items('done'));
  board.changed('data/items.json');
  await reached(`${HELD}.then((held) => held === '')`, "a closed task's leave the device");
  write(itemsFile, items('todo'));
  board.changed('data/items.json');
  await reached(`${HELD}.then((held) => held === '${ALL}')`, "a reopened task's come back");
  fs.rmSync(path.join(web, 'manifest.json'));
});

// Resolves once the page the tab was sent to has its app.
async function reachedLoad(tab, run) {
  await /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
  assert.equal(await run('typeof AppShell'), 'object');
}
