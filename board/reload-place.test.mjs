// docs/adr/2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md
// docs/adr/2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md
// The real board scripts in headless Chrome over a stub server, reloaded as a browser reloads them: a reload keeps the
// open cards that aren't in Done, the open sheets and the task at the top of the screen, a tab that opens the board anew
// starts collapsed, and Done starts shut on each load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SANDBOX } from './prototype-page.mjs';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));

// Runs in the page: mounts the board its path names over a stub server, whose cards the test changes through
// localStorage, which outlives a reload.
function scenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [], hasNotes: true });
  const stub = (name, none) => JSON.parse(localStorage.getItem(`stub:${name}`) || 'null') ?? none;
  const gone = () => stub('gone', []);
  const archived = () => stub('archived', []);
  const ids = () => Array.from({ length: 30 }, (_, i) => `t${i}`).filter((id) => !gone().includes(id) && !archived().includes(id));
  // t5's one question, open until stub:answered.
  const question = () => ({ id: 'q5', topic: 'item:w/t5', source: 'Grill', question: 'Which way?', context: 'Two ways', answers: [], state: stub('answered', false) ? 'answered' : 'open',
    options: [{ id: 'A', label: 'Yes', detail: 'Do it', recommended: true }, { id: 'B', label: 'No', detail: 'Leave it' }] });
  // A task is in Todo, or the lane stub:lanes gives it. Each board is newer than the one before, by its number and its time.
  let made = Date.now();
  const board = () => ({ title: 'A', version: ++made, generatedAt: new Date(made).toISOString(),
    items: ids().map((id) => card(id, stub('lanes', {})[id] || 'todo')),
    files: [], needs: [], answers: [], owner: [question()], drafts: stub('drafts', {}),
    ownerTopics: [{ id: 'item:w/t5', title: 'Task t5', state: 'open', questions: ['q5'], open: question().state === 'open' ? 1 : 0, answered: 0, resolved: 0 }], doneArchived: archived().length });
  const notesOf = (id) => `# Notes of ${id}\n\n${Array.from({ length: 80 }, (_, i) => `Line ${i} of ${id}.`).join('\n\n')}\n`;
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  let release;
  const released = new Promise((r) => { release = r; });
  // The page's globals, the board scripts' among them.
  const win = /** @type {any} */ (window);
  win.fetch = async (url, opts) => {
    const u = new URL(url, location.href);
    if (u.pathname.endsWith('/api/board')) {
      // stub:held holds the board back until T.release, so the saved copy paints first.
      if (stub('held', false)) await released;
      return json(board());
    }
    if (u.pathname.endsWith('/api/notes')) { const key = u.searchParams.get('item'); const id = key.slice(2); return json({ key, ref: `T-${id}`, title: `Task ${id}`, markdown: notesOf(id) }); }
    if (u.pathname.endsWith('/api/thread')) return json([]);
    // Run r1's Activity, 600 steps, answered 200 at a time as GET /api/run does.
    if (u.pathname.endsWith('/api/run')) {
      const to = Number(u.searchParams.get('before')?.split(':')[1] ?? 600);
      const from = Math.max(0, to - 200);
      return json({ activity: Array.from({ length: to - from }, (_, i) => ({ id: `0:${from + i}:0`, at: null, text: `step ${from + i}` })), more: from > 0, notes: null });
    }
    if (u.pathname.endsWith('/api/log')) return json({ text: Array.from({ length: 200 }, (_, i) => `row ${i}`).join('\n') });
    if (u.pathname.endsWith('/api/drafts')) {
      // stub:unanswered leaves a draft save without an answer, as with no signal, so its change stays on the device.
      if (stub('unanswered', false)) await new Promise(() => {});
      const { id, ...draft } = JSON.parse(opts.body);
      const at = new Date().toISOString();
      localStorage.setItem('stub:drafts', JSON.stringify({ ...stub('drafts', {}), [id]: { ...draft, at } }));
      return json({ ...draft, at });
    }
    const launch = { ts: '2026-10-30T09:00:00.000Z', who: 'claude', kind: 'agent', run: 'r1', agent: 'Agent', text: 'Agent started', finished: false, running: false };
    const threadOf = (id) => (id === 't9' ? [launch, { ...launch, ts: '2026-10-30T09:01:00.000Z', text: 'Agent finished', finished: true }] : []);
    if (u.pathname.endsWith('/api/sync')) return json({ threads: Object.fromEntries(ids().map((id) => [`w/${id}`, threadOf(id)])),notes: Object.fromEntries(ids().map((id) => [`w/${id}`, notesOf(id)])), questions: {} });
    if (u.pathname.endsWith('/api/done')) return json({ cards: archived().filter((id) => `w/${id}` === u.searchParams.get('key')).map((id) => card(id, 'done')), left: 0 });
    return json({});
  };
  win.ClaudeSite ={ site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach ={ files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };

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
  // Two frames: the first runs the scroll events, then layout, then the ResizeObservers, and the second what those did.
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  // As drawn, for a check that answers later.
  const reached = async (ok, what) => { for (let i = 0; i < 600; i++) { if (await ok()) return; await frame(); } throw new Error(`never ${what}`); };
  const el = (id) => root.querySelector(`details.item[data-key="w/${id}"]`);
  const column = () => (innerWidth >= 900 ? root.querySelector('.split > main') : null);
  const screenTop = () => (column() ? column().getBoundingClientRect().top : 0);
  const open = () => [...root.querySelectorAll('details.item[open]')].map((d) => d.dataset.key.slice(2)).sort();
  const reader = () => root.querySelector('#readerSheet');
  const readerBody = () => reader().querySelector('.reader-body:not([hidden])');
  const NAMES = { readerSheet: 'reader', questionsSheet: 'questions', sheet: 'new task', settings: 'settings' };
  const follow = (href) => { const a = root.querySelector('#lanes').appendChild(document.createElement('a')); a.href = href; a.click(); a.remove(); };
  // Board Settings, which the shell opens over the board from the address, before the board loads.
  const settings = () => win.BoardUI.makeSheet({ id: 'settings', labelledBy: 'st', html: '<h2 id="st">Settings</h2>' });
  win.T = {
    mount,
    stub: (name, value) => localStorage.setItem(`stub:${name}`, JSON.stringify(value)),
    settings,
    // The open sheets, bottom first.
    sheets: () => win.BoardUI.openSheets().map((s) => NAMES[s.id]),
    // What the reader shows, and how far down it is read.
    reading: () => ({ ref: reader().querySelector('.reader-ref').textContent, top: Math.round(readerBody().scrollTop), first: readerBody().textContent.trim().slice(0, 11) }),
    title: () => reader().querySelector('.reader-ref').textContent,
    async read(top) { readerBody().scrollTop = top; await settle(); },
    // The bottom of what the reader shows is on screen.
    readerAtEnd: () => readerBody().scrollHeight - readerBody().scrollTop - readerBody().clientHeight < 40,
    // Resolves once the visual the reader shows is at top, scrolling it there when scroll is set.
    async framedAt(top, { scroll = false } = {}) {
      let at = null;
      const heard = (ev) => { if ('test' in ev.data) at = ev.data.test; };
      addEventListener('message', heard);
      const ask = () => /** @type {any} */ (readerBody().querySelector('iframe')).contentWindow.postMessage({ test: scroll ? top : null }, '*');
      await reached(() => { if (at === top) return true; ask(); return false; }, `at ${top}`);
      // The page's own word of its scroll comes with its next frame, so before its answer to an ask made after that.
      await settle();
      at = null;
      ask();
      await reached(() => at !== null, 'answered');
      removeEventListener('message', heard);
      return at;
    },
    async notes(id) { await drawn(() => view.B.state.notesCache.has(`w/${id}`)); follow(`notes.html?item=w%2F${id}`); await settle(); },
    // Opens run r1 of w/t9 from its line, on Activity.
    async activity() {
      await drawn(() => view.B.state.threadCache.get('w/t9')?.length);
      const at = root.querySelector('#lanes').appendChild(document.createElement('div'));
      at.dataset.thread = 'w/t9';
      at.innerHTML = '<a href="notes.html?run=r1">notes</a>';
      at.firstElementChild.click();
      at.remove();
      await drawn(() => readerBody().querySelector('.act-step'));
    },
    // The steps drawn, and the one at the top of what the reader shows with how far above it that step begins.
    steps() {
      const top = readerBody().getBoundingClientRect().top;
      const rows = [...readerBody().querySelectorAll('.act-step')];
      const first = rows.find((r) => r.getBoundingClientRect().bottom > top);
      return { count: rows.length, first: first?.textContent, above: first && Math.round(top - first.getBoundingClientRect().top) };
    },
    async loaded(count) { await drawn(() => readerBody().querySelectorAll('.act-step').length >= count); },
    async log() { follow('log.html?file=build.log'); await drawn(() => reader().querySelector('.reader-text')); },
    visual: () => view.B.openPage(new URL('/board-a/visuals/t4/page.html', location.origin).href),
    questions: () => view.B.openQuestionsSheet('item:w/t5'),
    async newTask(text) { root.querySelector('#compose').click(); const box = root.querySelector('#askText'); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); await settle(); },
    asking: () => root.querySelector('#askText').value,
    async escape() { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await drawn(() => !document.querySelector('dialog.closing')); },
    tap: (id) => el(id).querySelector('summary').click(),
    // Taps lane id's title, as the owner does to open or shut it.
    async lane(id) { root.querySelector(`details.lane[data-lane="${id}"] > summary`).click(); await settle(); },
    // The lanes that are open.
    lanes: () => [...root.querySelectorAll('details.lane[open]')].map((d) => d.dataset.lane).sort(),
    // How far below the screen's top Done's title starts.
    doneTitle: () => Math.round(root.querySelector('details.lane[data-lane="done"] > summary').getBoundingClientRect().top - screenTop()),
    drawnIn: (lane) => root.querySelectorAll(`details.lane[data-lane="${lane}"] details.item`).length,
    async search(words) { root.querySelector('#searchOpen').click(); const field = root.querySelector('#searchField'); field.value = words; field.dispatchEvent(new Event('input', { bubbles: true })); await settle(); },
    async showMore() { root.querySelector('[data-lane-more="done"]').click(); await settle(); },
    // Resolves once this device holds a copy of the board as the server last sent it.
    async copied() {
      await drawn(() => view.B.state.landed);
      await reached(async () => (await view.B.readCopy())?.savedAt === view.B.state.board.generatedAt, 'copied');
    },
    // The New task draft as this device's copy of the board has it.
    copiedDraft: async () => (await view.B.readCopy()).board.drafts.ask.text,
    // Lets the held board through, and resolves once it lands.
    async release() { if (view.B.state.landed) throw new Error('landed before its release'); release(); await drawn(() => view.B.state.landed); },
    async ready(id = 't29') { await drawn(() => el(id)); },
    async open(...ids) { for (const id of ids) el(id).open = true; await drawn(() => ids.every((id) => view.B.state.openItems.has(`w/${id}`))); },
    // Puts card id's top `above` px above the top of the screen, as the owner would scroll it.
    async scrollTo(id, above = 10) {
      (column() || window).scrollBy(0, el(id).getBoundingClientRect().top - screenTop() + above);
      await settle();
      return this.at(id);
    },
    at: (id) => (el(id) ? Math.round(el(id).getBoundingClientRect().top - screenTop()) : null),
    scroll: () => Math.round(column() ? column().scrollTop : scrollY),
    async state(id) { await settle(); return { open: open(), at: id ? this.at(id) : null, scroll: this.scroll(), restoration: history.scrollRestoration, hash: location.hash }; },
    stored: () => sessionStorage.getItem('boardPlaces'),
    hide() {
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      Reflect.deleteProperty(document, 'hidden');
    },
  };
  mount(location.pathname.slice(1).replace(/\/$/, ''));
  if (stub('settings', false)) settings();
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css"></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

// A visual as the board serves it, sandboxed with preview-frame.js, which draws most of itself after its load. It scrolls
// to a test's {test: top}, and answers {test: null} with its scroll.
const VISUAL = `<!doctype html><title>Flow</title><body>Visual<script>
const later = (frames, fn) => requestAnimationFrame(() => (frames ? later(frames - 1, fn) : fn()));
addEventListener('load', () => later(10, () => document.body.insertAdjacentHTML('beforeend', '<div style="height:4000px">long</div>')));
addEventListener('message', (e) => { if (!('test' in e.data)) return; if (e.data.test !== null) scrollTo(0, e.data.test); parent.postMessage({ test: Math.round(scrollY) }, '*'); });
</script><script>${['pull-relay.js', 'preview-frame.js'].map((f) => fs.readFileSync(path.join(pub, f), 'utf8')).join('\n')}</script></body>`;

async function serve(run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (/^\/board-[ab]\/?$/.test(p)) return res.setHeader('content-type', 'text/html').end(PAGE);
    if (p === '/board-a/visuals/t4/page.html') return res.writeHead(200, { 'content-type': 'text/html', ...SANDBOX }).end(VISUAL);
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
}

test('the next card holds the place when the top one has gone', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`T.open('t3')`);
  await tab.ev(`T.scrollTo('t12')`);
  const next = await tab.ev(`T.at('t13')`);
  await tab.ev(`localStorage.setItem('stub:gone', '["t12"]')`);
  await tab.reload();
  const got = await tab.ev(`T.state('t13')`);
  near(got.at, next, 't13 after t12 went');
  assert.deepEqual(got.open, ['t3']);
}));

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

// docs/adr/2026-12-25-1742-done-starts-shut-on-each-load.md
test('Done starts shut on each load, a new tab included, though a device stored it open; a switch of boards keeps it, and the other lanes keep theirs', { skip: !chromeInstalled }, () => serve(async (origin) => {
  const a = await tabAt(`${origin}/board-a/`, 390);
  let b;
  try {
    await a.ev(`(async () => { localStorage.setItem('site:board-a:lanes', '{"done":true}'); T.stub('lanes', Object.fromEntries(Array.from({ length: 24 }, (_, i) => ['t' + (i + 5), 'done']))); })()`);
    await a.reload();
    assert.deepEqual(await a.ev(`T.lanes()`), ['progress', 'review', 'todo']);
    await a.ev(`T.lane('done')`);
    await a.ev(`T.lane('review')`);
    await a.ev(`T.showMore()`);
    const opened = ['done', 'progress', 'todo'];
    assert.deepEqual([await a.ev(`T.lanes()`), await a.ev(`T.drawnIn('done')`)], [opened, 20]);

    await a.ev(`(async () => { T.mount('board-b'); await T.ready('t0'); })()`);
    assert.deepEqual(await a.ev(`T.lanes()`), ['progress', 'review', 'todo'], 'board b has its own');
    await a.ev(`(async () => { T.mount('board-a'); await T.ready('t0'); })()`);
    assert.deepEqual([await a.ev(`T.lanes()`), await a.ev(`T.drawnIn('done')`)], [opened, 20], 'as it was left');
    assert.equal(await a.ev(`JSON.parse(localStorage.getItem('site:board-a:lanes')).review`), false);

    b = await tabAt(`${origin}/board-a/`, 390);
    assert.deepEqual(await b.ev(`T.lanes()`), ['progress', 'todo'], 'a new tab');

    await a.reload('t0');
    assert.deepEqual(await a.ev(`T.lanes()`), ['progress', 'todo']);
    await a.ev(`T.lane('done')`);
    assert.equal(await a.ev(`T.drawnIn('done')`), 10, 'Show more starts over');
    // iOS reloading a page it dropped is a load too.
    await a.ev(`T.hide()`);
    await a.asNavigation();
    await a.reload('t0');
    assert.deepEqual(await a.ev(`T.lanes()`), ['progress', 'todo']);

    await a.ev(`(async () => { location.hash = '#selectedCard=w%2Ft7'; })()`);
    assert.deepEqual((await a.ev(`T.state()`)).open, ['t7']);
    assert.deepEqual(await a.ev(`T.lanes()`), opened, 'a link to a Done task opens Done');

    await a.reload();
    await a.ev(`T.search('Task t7')`);
    assert.ok((await a.ev(`T.lanes()`)).includes('done'), 'a search opens Done');
  } finally { await a.close(); await b?.close(); }
}));

test(`a reload from deep in Done goes to Done's title`, { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`(async () => { T.stub('lanes', Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['t' + (i + 5), 'done']))); })()`);
  await tab.reload('t0');
  await tab.ev(`T.lane('done')`);
  await tab.ev(`T.open('t8')`);
  await tab.ev(`T.scrollTo('t8', 150)`);
  await tab.reload('t0');
  assert.deepEqual((await tab.ev(`T.state()`)).open, []);
  const at = await tab.ev(`T.doneTitle()`);
  assert.ok(at >= 0 && at <= 10, `Done's title is at ${at}`);
}));

test('a reload closes the open tasks in Done, one that got there meanwhile or left for the archive included, and keeps the rest open', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`(async () => { T.stub('lanes', { t4: 'done', t7: 'progress', t8: 'review' }); })()`);
  await tab.reload();
  await tab.ev(`T.lane('done')`);
  await tab.ev(`T.open('t3', 't4', 't6', 't7', 't8', 't9')`);
  await tab.ev(`(async () => { T.stub('lanes', { t4: 'done', t6: 'done', t7: 'progress', t8: 'review' }); T.stub('archived', ['t9']); })()`);
  await tab.reload();
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t3', 't7', 't8']);
  // A Done task opened since closes at the next reload too.
  await tab.ev(`T.lane('done')`);
  await tab.ev(`T.open('t4')`);
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t3', 't4', 't7', 't8']);
  await tab.reload();
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t3', 't7', 't8']);
}));

test('a task the saved copy still has in Todo closes as the load finds it in Done, and a Done one opened meanwhile stays open', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`(async () => { T.stub('lanes', { t4: 'done' }); })()`);
  await tab.reload();
  await tab.ev(`T.lane('done')`);
  await tab.ev(`T.open('t3', 't4', 't6')`);
  await tab.ev(`T.copied()`);
  await tab.ev(`(async () => { T.stub('lanes', { t4: 'done', t6: 'done' }); T.stub('held', true); })()`);
  await tab.reload();
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t3', 't6'], 'the copy, whose t6 is still in Todo');
  await tab.ev(`T.lane('done')`);
  await tab.ev(`T.open('t4')`);
  await tab.ev(`T.release()`);
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t3', 't4']);
}));

for (const width of [390, 1280]) {
  test(`at ${width}px a reload brings back the open sheets in their order, the reader's pages where they were read`, { skip: !chromeInstalled }, () => inTab(width, async (tab) => {
    await tab.ev(`T.notes('t4')`);
    await tab.ev(`T.read(700)`);
    await tab.ev(`T.notes('t6')`);
    await tab.ev(`T.read(1e6)`);
    await tab.ev(`T.questions()`);
    await tab.ev(`T.newTask('Half a thought')`);
    assert.deepEqual(await tab.ev(`T.sheets()`), ['reader', 'questions', 'new task']);
    await tab.reload();
    assert.deepEqual(await tab.ev(`T.sheets()`), ['reader', 'questions', 'new task']);
    assert.equal(await tab.ev(`T.asking()`), 'Half a thought');
    await tab.ev(`T.escape()`);
    assert.deepEqual(await tab.ev(`T.sheets()`), ['reader', 'questions']);
    await tab.ev(`T.escape()`);
    assert.equal((await tab.ev(`T.reading()`)).ref, 'T-t6 notes');
    assert.equal(await tab.ev(`T.readerAtEnd()`), true, 'read to its end');
    await tab.ev(`T.escape()`);
    assert.deepEqual(await tab.ev(`T.reading()`), { ref: 'T-t4 notes', top: 700, first: 'Notes of t4' });
    // The sheet that is closing isn't kept.
    await tab.ev(`(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); T.hide(); })()`);
    await tab.reload();
    assert.deepEqual(await tab.ev(`T.sheets()`), []);
  }));
}

// docs/adr/2026-12-25-1400-activity-loads-earlier-steps-as-the-owner-scrolls-up.md
test('earlier Activity steps load above the line being read without moving it, and a reload comes back to it', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`T.activity()`);
  assert.equal((await tab.ev(`T.steps()`)).count, 200);
  // The line at the top as the read starts, taken before the earlier steps can land.
  const before = await tab.ev(`(() => { document.querySelector('#readerSheet .reader-body').scrollTop = 100; return T.steps(); })()`);
  // The same line is at the top, to the pixel the scroll rounds to.
  const unmoved = async () => {
    await tab.ev(`T.loaded(400)`);
    const { above, ...now } = await tab.ev(`T.steps()`);
    assert.deepEqual(now, { count: 400, first: before.first });
    assert.ok(Math.abs(above - before.above) <= 1, `the line moved ${above - before.above}px`);
  };
  await unmoved();
  await tab.reload();
  await unmoved();
}));

test('the sheets come back over the saved copy too, New task with the device\'s newer words over the copy\'s draft', { skip: !chromeInstalled }, () => inTab(1280, async (tab) => {
  await tab.ev(`T.newTask('Half')`);
  await tab.reload();
  await tab.ev(`T.copied()`);
  await tab.ev(`T.stub('unanswered', true)`);
  await tab.ev(`T.newTask('Half a thought')`);
  await tab.ev(`T.stub('held', true)`);
  await tab.reload();
  assert.deepEqual(await tab.ev(`T.sheets()`), ['new task']);
  assert.equal(await tab.ev(`T.copiedDraft()`), 'Half', 'the copy has the older words');
  assert.equal(await tab.ev(`T.asking()`), 'Half a thought', 'the device\'s own newer words show over the saved copy');
  await tab.ev(`T.release()`);
  assert.equal(await tab.ev(`T.asking()`), 'Half a thought');
}));

test('a log and a visual come back where they were read, one beneath the other, on a reload and a switch of boards', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`T.log()`);
  await tab.ev(`T.read(500)`);
  await tab.ev(`T.visual()`);
  assert.equal(await tab.ev(`T.framedAt(1200, { scroll: true })`), 1200);
  const back = async (what) => {
    assert.equal(await tab.ev(`T.framedAt(1200)`), 1200,`the visual after ${what}`);
    assert.equal((await tab.ev(`T.title()`)), 'T-t4 · Flow');
  };
  await tab.reload();
  await back('a reload');
  await tab.ev(`(async () => { T.mount('board-b'); await T.ready(); T.mount('board-a'); await T.ready(); })()`);
  await back('a switch');
  // Covered by another page through reloads, it is shown again where it was.
  await tab.ev(`T.notes('t6')`);
  await tab.reload();
  await tab.reload();
  await tab.ev(`T.escape()`);
  await back('two reloads beneath another page');
  await tab.ev(`T.escape()`);
  assert.deepEqual(await tab.ev(`T.reading()`), { ref: 'build.log', top: 500, first: 'row 0\nrow 1' });
}));

test('notes that opened by themselves come back so, and the next task opened takes their place', { skip: !chromeInstalled }, () => inTab(1280, async (tab) => {
  await tab.ev(`T.notes('t9')`);
  await tab.ev(`T.escape()`);
  await tab.ev(`T.tap('t3')`);
  assert.equal((await tab.ev(`T.reading()`)).ref, 'T-t3 notes');
  // The address names t3 too, and opens no second copy.
  assert.equal((await tab.ev(`T.state()`)).hash, '#selectedCard=w%2Ft3');
  await tab.reload();
  assert.deepEqual(await tab.ev(`T.sheets()`), ['reader']);
  await tab.ev(`T.tap('t6')`);
  assert.equal((await tab.ev(`T.reading()`)).ref, 'T-t6 notes');
  await tab.ev(`T.escape()`);
  assert.deepEqual(await tab.ev(`T.sheets()`), [], 't3 was replaced, not stacked under');
}));

test('Board Settings, open from the address, stays on top of the sheets a reload brings back, those that opened by themselves included', { skip: !chromeInstalled }, () => inTab(1280, async (tab) => {
  await tab.ev(`T.notes('t9')`);
  await tab.ev(`T.escape()`);
  await tab.ev(`T.tap('t3')`);
  await tab.ev(`(async () => { T.settings(); T.stub('settings', true); })()`);
  await tab.reload();
  assert.deepEqual(await tab.ev(`T.sheets()`), ['reader', 'settings']);
  assert.equal((await tab.ev(`T.reading()`)).ref, 'T-t3 notes');
}));

test('a sheet whose subject has gone stays shut, and a new tab starts with none', { skip: !chromeInstalled }, () => serve(async (origin) => {
  const a = await tabAt(`${origin}/board-a/`, 390);
  let b;
  try {
    await a.ev(`T.notes('t4')`);
    await a.ev(`T.questions()`);
    b = await tabAt(`${origin}/board-a/`, 390);
    assert.deepEqual(await b.ev(`T.sheets()`), []);
    await a.ev(`(async () => { T.stub('answered', true); localStorage.removeItem('site:board-a:copyVersion'); await new Promise((r) => { const gone = indexedDB.deleteDatabase('kickflip-boards'); gone.onsuccess = gone.onerror = gone.onblocked = r; }); })()`);
    await a.reload();
    assert.deepEqual(await a.ev(`T.sheets()`), ['reader']);
  } finally { await a.close(); await b?.close(); }
}));

test('a phone that dropped the page in the background brings back its open tasks and sheets', { skip: !chromeInstalled }, () => inTab(390, async (tab) => {
  await tab.ev(`(async () => { T.stub('lanes', { t4: 'done' }); })()`);
  await tab.reload();
  await tab.ev(`T.lane('done')`);
  await tab.ev(`T.open('t3', 't4')`);
  await tab.ev(`T.notes('t4')`);
  await tab.ev(`T.read(300)`);
  await tab.ev(`T.hide()`);
  await tab.asNavigation();
  await tab.reload();
  assert.deepEqual((await tab.ev(`T.state()`)).open, ['t3']);
  assert.deepEqual(await tab.ev(`T.sheets()`), ['reader']);
  assert.equal((await tab.ev(`T.reading()`)).top, 300);
}));
