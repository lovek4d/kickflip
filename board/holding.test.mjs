// docs/adr/2026-12-31-0705-the-board-holds-the-line-at-the-top-of-the-screen.md
// The real board scripts and stylesheet in headless Chrome over a stub server, driven with real taps: whatever the board
// holds, a repaint, a size change and the end of a search all hold the same thing; every way of ending a search holds it,
// a phone's closing keyboard included; and what can't show once the search ends gives way to the next.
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

// The board's scripts in app.html's order, but the shell, which the page mounts the board in place of, and attach.js,
// whose uploads the page stubs.
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));

// Runs in the page: mounts board-a over a stub server and leaves T, the steps the tests drive. Every second of Todo's 80
// cards holds "even" in its title, as r0 in In Review does; the archive holds 10 Done cards titled "ancient".
function scenario() {
  const win = /** @type {any} */ (window);
  const card = (id, lane, title) => ({ key: `w/${id}`, id, kind: 'work', lane, title, ref: `T-${id}`, fromAsk: id, deps: [], blockedBy: [], manualSteps: [], othersAt: [], hasNotes: true, bumpable: true, holdable: true });
  const items = [card('r0', 'review', 'Task r0 even'), ...Array.from({ length: 80 }, (_, i) => card(`t${i}`, 'todo', `Task ${i}${i % 2 ? '' : ' even'}`))];
  const archive = Array.from({ length: 10 }, (_, i) => ({ ...card(`a${i}`, 'done', `Task a${i} ancient`), sortAt: new Date(Date.UTC(2026, 8, 1) - i * 60000).toISOString() }));
  let made = Date.now();
  const board = () => ({ title: 'A', version: 1, generatedAt: new Date(made++).toISOString(), items, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: archive.length });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  win.fetch = async (url) => {
    const u = new URL(String(url), location.href);
    if (u.pathname.endsWith('/api/board')) return json(board());
    if (u.pathname.endsWith('/api/thread')) return json([]);
    if (u.pathname.endsWith('/api/done')) return json({ cards: u.search.includes('ancient') ? archive : [], left: 0 });
    if (u.pathname.endsWith('/api/notes')) { const key = u.searchParams.get('item'); return json({ key, ref: `T-${key.slice(2)}`, title: key, markdown: '# Notes\n' }); }
    if (u.pathname.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'A' });
  // The reader covers the board at both widths, rather than sitting in the desktop's pane.
  document.documentElement.classList.add('pane-collapsed');
  // Room below the board, so any card can be at the top of the screen.
  document.body.style.paddingBottom = '3000px';
  const main = () => /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  main().style.paddingBottom = '3000px';
  let signal = () => {};
  const view = win.BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true });
  view.mount();

  const desk = () => innerWidth >= 900;
  const scroller = () => (desk() ? main() : window);
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const screenTop = () => (desk() ? main().getBoundingClientRect().top : 0);
  // Plus 0, as DevTools returns no value for -0.
  const topOf = (node) => Math.round(node.getBoundingClientRect().top) + 0;
  const visible = (node) => Boolean(node) && node.checkVisibility() && node.getBoundingClientRect().height > 0;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  // Two frames: the first runs the scroll events, then layout, then the ResizeObservers, and the second what those did.
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error(`never ${what}`); await settle(); };
  const field = () => /** @type {HTMLInputElement} */ (root.querySelector('#searchField'));
  const bar = () => /** @type {HTMLElement} */ (root.querySelector('#searchBar'));
  win.T = {
    settle,
    ready: () => drawn(() => el('t79') && view.B.state.landed, 'loaded'),
    shows: (id) => visible(el(id)),
    top: (id) => topOf(el(id)),
    boxTop: (id) => topOf(el(id).querySelector('form[data-reply] textarea')),
    scrollNow: () => (desk() ? main().scrollTop : scrollY),
    // Scrolls card id to y px below the screen's top, as the owner's own scroll does.
    async place(id, y) { scroller().scrollBy(0, el(id).getBoundingClientRect().top - screenTop() - y); await settle(); },
    async open(id) { el(id).open = true; await drawn(() => visible(el(id).querySelector('a[href^="notes.html"]')) && visible(el(id).querySelector('form[data-reply] textarea')), 'opened'); },
    async laneOpen(lane, open) { /** @type {HTMLDetailsElement} */ (root.querySelector(`details.lane[data-lane="${lane}"]`)).open = open; await settle(); },
    // Types words in the search, and waits for the card they bring.
    async search(words, first) {
      if (bar().hidden) /** @type {HTMLElement} */ (root.querySelector('#searchOpen')).click();
      field().focus({ preventScroll: true });
      field().value = words;
      field().dispatchEvent(new Event('input', { bubbles: true }));
      await drawn(() => visible(el(first)), `found ${first}`);
    },
    focused: () => document.activeElement === field(),
    blur: async () => { field().blur(); await settle(); },
    barShows: () => !bar().hidden,
    // The board's next load gives card id a title of many lines, or its own back.
    async repaint(id, long) {
      const it = items.find((i) => i.id === id);
      it.title = it.title.replace(/( wide)*$/, long ? ' wide'.repeat(200) : '');
      signal();
      await drawn(() => el(id).textContent.includes('wide') === long, 'repainted');
    },
    // The board's next load has a new card id first in lane.
    async arrive(id, lane) { items.unshift(card(id, lane, `Task ${id}`)); signal(); await drawn(() => el(id), `drew ${id}`); },
    laneTop: (lane) => topOf(root.querySelector(`details.lane[data-lane="${lane}"] > summary`)),
    // Card id grows by `by` px outside a repaint.
    async grow(id, by) { el(id).style.paddingBottom = `${by}px`; await settle(); },
    // Card id is one and a half screens tall from now on.
    async tall(id) {
      document.head.append(Object.assign(document.createElement('style'), { textContent: `details.item[data-key="w/${id}"] { min-height: 150vh; }` }));
      await settle();
    },
    // The middle of the first drawn match of selector, once it stands still: a sheet slides open.
    async centre(selector) {
      const found = () => [...document.querySelectorAll(selector)].find(visible);
      await drawn(found, `drew ${selector}`);
      let top;
      await drawn(() => top === (top = found().getBoundingClientRect().top), `held ${selector} still`);
      const r = found().getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    // A phone's keyboard, px tall, none for 0: it shrinks the visual viewport alone, as iOS does.
    keyboard(px) { win.visualViewport.height = innerHeight - px; win.visualViewport.dispatchEvent(new Event('resize')); },
    async scrollBy(dy) { scroller().scrollBy(0, dy); await settle(); },
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css">
<script>Object.defineProperty(window, 'visualViewport', { value: Object.assign(new EventTarget(), { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 }) });</script></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

// Runs steps in a tab `width` px wide: ev evaluates in the page, tap taps a selector's first drawn match with a finger
// and key presses a key.
async function onBoard(width, steps) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/board-a/') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, () => ok(undefined)));
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => {
      await tab.cdp('Page.bringToFront');
      const r = await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 900 });
    await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Page.enable');
    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/board-a/` });
    await loaded;
    await ev('T.ready()');
    const tap = async (selector) => {
      const { x, y } = await ev(`T.centre(${JSON.stringify(selector)})`);
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await ev('T.settle()');
    };
    const key = async (name, code) => {
      for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
      await ev('T.settle()');
    };
    await steps({ ev, tap, key });
  } finally {
    await tab.close();
    server.closeAllConnections();
    server.close();
  }
}

const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} rather than ${want}`);
const of = (id, rest) => `details.item[data-key="w/${id}"] ${rest}`;
const CLEAR = '#searchBar [data-search-clear]';
const escape = ({ key }) => key('Escape', 27);

// The ways a search ends. Each starts with the search's words typed and its field focused, or not (`away`).
const ENDS = {
  'the ×': { end: ({ tap }) => tap(CLEAR), bar: false },
  'Esc in the field': { end: escape, bar: false },
  'the last letter erased': { words: 'e', end: ({ key }) => key('Backspace', 8), bar: true },
  'Esc on the board': { away: true, end: escape, bar: false },
};

for (const width of [390, 1280]) {
  test(`at ${width}px every way of ending a search keeps the topmost task where it is`, { skip: !chromeInstalled }, () => onBoard(width, async (page) => {
    const { ev } = page;
    for (const [how, { words = 'even', away, end, bar }] of Object.entries(ENDS)) {
      await ev(`T.search('${words}', 't0')`);
      if (away) await ev('T.blur()');
      await ev(`T.place('t40', -2)`);
      const was = await ev(`T.top('t40')`);
      await end(page);
      assert.equal(await ev('T.barShows()'), bar, `${how}: the bar`);
      assert.equal(await ev(`T.shows('t39')`), true, `${how}: the hidden tasks are back`);
      near(await ev(`T.top('t40')`), was, `${how}: the topmost task`);
      assert.ok(await ev('T.scrollNow()') > 1000, `${how}: the board isn't at its top`);
      if (bar) await escape(page);
    }
    // The search at its first result keeps that one too, the tasks above it coming back over it.
    await ev(`T.search('Task 40', 't40')`);
    const first = await ev(`T.top('t40')`);
    await page.tap(CLEAR);
    near(await ev(`T.top('t40')`), first, 'the first result');
  }));

  // Each rule: what sets it up over the results, with t40 topmost and t44 below it, and what is held as `changes`, above
  // it or between the two, then changes. A width changes what scrolls, which the topmost task's covers at both, so the
  // others run on a phone.
  /** @type {Record<string, { held: string, set: (page: any) => Promise<any>, top?: string, changes?: string }>} */
  const RULES = {
    'the topmost task': { held: 't40', set: async () => {} },
    'the task filling the screen': { held: 't40', set: ({ ev }) => ev(`T.tall('t40')`).then(() => ev(`T.place('t40', -30)`)), changes: 't38' },
    'the box being typed in': { held: 't44', top: 'boxTop', set: async ({ ev, tap }) => { await ev(`T.open('t44')`); await tap(of('t44', 'form[data-reply] textarea')); } },
  };
  for (const [rule, { held, set, top = 'top', changes = 't42' }] of Object.entries(RULES)) {
    if (rule !== 'the topmost task' && width === 1280) continue;
    test(`at ${width}px a repaint, a size change and the end of a search all hold ${rule}`, { skip: !chromeInstalled }, () => onBoard(width, async (page) => {
      const { ev } = page;
      await ev(`T.search('even', 't0')`);
      await ev('T.blur()');
      await ev(`T.place('t40', -2)`);
      await set(page);
      const now = () => ev(`T.${top}('${held}')`);
      const was = await now();
      await ev(`T.repaint('${changes}', true)`);
      near(await now(), was, 'a repaint');
      await ev(`T.repaint('${changes}', false)`);
      near(await now(), was, 'a second repaint');
      await ev(`T.grow('${changes}', 200)`);
      near(await now(), was, 'a size change');
      await ev(`T.grow('${changes}', 0)`);
      near(await now(), was, 'the same before the search ends');
      await page.tap(CLEAR);
      assert.equal(await ev(`T.shows('t43')`), true, 'the hidden tasks are back');
      near(await now(), was, 'the end of the search');
    }));
  }

  test(`at ${width}px a task the end of a search hides gives way to the next on screen, and with none the board goes to its top`, { skip: !chromeInstalled }, () => onBoard(width, async (page) => {
    const { ev, tap } = page;
    await ev(`T.laneOpen('review', false)`);
    await ev(`T.search('even', 't0')`);
    assert.equal(await ev(`T.shows('r0')`), true, 'the search opens the folded lane');
    await ev(`T.place('r0', -2)`);
    const was = await ev(`T.top('t0')`);
    await tap(CLEAR);
    assert.equal(await ev(`T.shows('r0')`), false, 'the lane folds back');
    near(await ev(`T.top('t0')`), was, 'the next task');

    await ev(`T.search('ancient', 'a5')`);
    await ev(`T.place('a5', -2)`);
    assert.ok(await ev('T.scrollNow()') > 100, 'down the results');
    await tap(CLEAR);
    assert.equal(await ev('T.scrollNow()'), 0, 'the top of the board');
  }));

  test(`at ${width}px a tapped task or lane keeps its title where it was as it opens and closes`, { skip: !chromeInstalled }, () => onBoard(width, async ({ ev, tap }) => {
    for (const [id, y] of [['t44', 300], ['t40', 0]]) {
      await ev(`T.place('${id}', ${y})`);
      const was = await ev(`T.top('${id}')`);
      for (const what of ['opened', 'closed']) {
        await tap(of(id, '> summary'));
        near(await ev(`T.top('${id}')`), was, `${id} at ${y}px ${what}`);
      }
    }
    await ev(`T.place('t0', 60)`);
    const was = await ev(`T.laneTop('todo')`);
    for (const what of ['folded', 'opened']) {
      await tap('details.lane[data-lane="todo"] > summary');
      near(await ev(`T.laneTop('todo')`), was, `Todo ${what}`);
    }
  }));

  test(`at ${width}px at the board's very top a new task shows, and further down it moves nothing`, { skip: !chromeInstalled }, () => onBoard(width, async ({ ev }) => {
    assert.equal(await ev('T.scrollNow()'), 0);
    await ev(`T.arrive('n0', 'review')`);
    assert.equal(await ev('T.scrollNow()'), 0, 'the page stays at the top');
    assert.ok(await ev(`T.top('n0') < T.top('r0') && T.top('n0') > 0`), 'the new task is on screen, first');
    await ev(`T.grow('n0', 200)`);
    assert.equal(await ev('T.scrollNow()'), 0, 'a size change at the top');

    await ev(`T.place('t20', -2)`);
    const was = await ev(`T.top('t20')`);
    await ev(`T.arrive('n1', 'review')`);
    near(await ev(`T.top('t20')`), was, 'the topmost task');
  }));
}

test('on a phone the task holds through the keyboard closing, which scrolls and resizes the page, until the owner scrolls', { skip: !chromeInstalled }, () => onBoard(390, async ({ ev, tap }) => {
  await ev(`T.search('even', 't0')`);
  assert.equal(await ev('T.focused()'), true);
  await ev('T.keyboard(300)');
  await ev(`T.place('t40', -2)`);
  const was = await ev(`T.top('t40')`);
  await tap(CLEAR);
  near(await ev(`T.top('t40')`), was, 'the search ended');
  await ev('T.scrollBy(120)');
  near(await ev(`T.top('t40')`), was, 'a scroll as the keyboard closes');
  await ev('scrollBy(0, 120); T.keyboard(0); T.settle()');
  near(await ev(`T.top('t40')`), was, 'the keyboard is down');
  await ev('T.scrollBy(120)');
  near(await ev(`T.top('t40')`), was - 120, 'a scroll after it is the owner’s');
}));
