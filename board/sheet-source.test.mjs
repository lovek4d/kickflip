// docs/adr/2026-12-26-0300-the-card-a-sheet-was-opened-from-stays-in-place-behind-it.md
// The real board scripts and stylesheet in headless Chrome over a stub server, driven with real taps: the card a modal
// sheet was opened from is back in its place once the last sheet closes, whatever moved it behind them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, setScreen, sharedChrome } from '../shared/test-helpers.mjs';
import { appPage, servePages } from './app-page.mjs';

const chrome = sharedChrome();

// Runs in the page: mounts board-a over a stub server and leaves T, the steps the tests drive. The cards' lanes, the
// order of Todo and the tasks being built are kept in sessionStorage, so a reload finds them as they were.
function scenario() {
  const win = /** @type {any} */ (window);
  const kept = JSON.parse(sessionStorage.getItem('stub') || 'null') || {
    lanes: Object.fromEntries([['r0', 'review'], ['p0', 'progress'], ['d0', 'done'], ...Array.from({ length: 40 }, (_, i) => [`t${i}`, 'todo'])]),
    building: ['t20'],
  };
  const keep = () => sessionStorage.setItem('stub', JSON.stringify(kept));
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], blockedBy: [], manualSteps: [], othersAt: [], hasNotes: true, bumpable: true,
    try: kept.building.includes(id) ? { script: true, changes: true, state: 'running', since: '2026-10-30T09:00:00.000Z', sha: 'a1b2c3d4' } : undefined });
  let made = Date.now();
  // t20 and t35 have a question each.
  const ASKED = ['t20', 't35'];
  const owner = ASKED.map((id) => ({ id: `q-${id}`, topic: `item:w/${id}`, source: 'Grill', question: 'Which way?', context: 'Two ways', answers: [], state: 'open',
    options: [{ id: 'A', label: 'Yes', detail: 'Do it', recommended: true }, { id: 'B', label: 'No', detail: 'Leave it' }] }));
  const ownerTopics = ASKED.map((id) => ({ id: `item:w/${id}`, title: `Task ${id}`, state: 'open', questions: [`q-${id}`], open: 1, answered: 0, resolved: 0 }));
  const board = () => ({ title: 'A', version: 1, generatedAt: new Date(made++).toISOString(), items: Object.entries(kept.lanes).map(([id, lane]) => card(id, lane)),
    files: [], needs: [], answers: [], owner, ownerTopics, doneArchived: 0 });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  win.fetch = async (url) => {
    const u = new URL(String(url), location.href);
    if (u.pathname.endsWith('/api/board')) return json(board());
    if (u.pathname.endsWith('/api/thread')) return json([]);
    if (u.pathname.endsWith('/api/logs')) return json({ runs: [], scripts: [], builds: JSON.parse(u.searchParams.get('held')).builds.map(() => ({ text: 'one\ntwo', start: 0, line: 4, size: 7, times: [0, 1], started: Date.now(), last: Date.now(), now: Date.now() })) });
    if (u.pathname.endsWith('/api/notes')) { const key = u.searchParams.get('item'); return json({ key, ref: `T-${key.slice(2)}`, title: key, markdown: '# Notes\n\n[Another task](#selectedCard=w%2Ft35)\n' }); }
    if (u.pathname.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  // The shell takes a link to a task of the board it shows by its hash.
  win.AppShell = { open(href) { location.hash = new URL(href).hash; return true; } };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'A' });
  // Room below the board, so any card can be at any height of the screen.
  document.body.style.paddingBottom = '3000px';
  const main = () => /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  main().style.paddingBottom = '3000px';
  let signal = () => {};
  const view = win.BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true });
  view.mount();

  const scroller = () => (innerWidth >= 900 ? main() : window);
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const laneEl = (lane) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.lane[data-lane="${lane}"]`));
  const laneOf = (id) => /** @type {HTMLElement} */ (el(id)?.closest('details.lane'))?.dataset.lane;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  // Two frames: the first runs the scroll events, then layout, then the ResizeObservers, and the second what those did.
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error(`never ${what}`); await settle(); };
  const visible = (node) => node.checkVisibility() && node.getBoundingClientRect().height > 0;
  win.T = {
    settle,
    ready: () => drawn(() => el('t39') && view.B.state.landed, 'loaded'),
    top: (id) => Math.round(el(id).getBoundingClientRect().top),
    lane: laneOf,
    // What the shell asks of the board for a link or a push: card id's questions, or its notes.
    async questionsLink(id) { view.B.focusQuestion(`q-${id}`); await settle(); },
    async notesLink(id) { view.B.focusNotes(`w/${id}`); await settle(); },
    isOpen: (id) => el(id).open,
    sheets: () => win.BoardUI.openSheets().map((s) => s.id),
    // Resolves once count dialogs are open, one still sliding shut among them.
    dialogs: (count) => drawn(() => document.querySelectorAll('dialog[open]').length === count, `had ${count} dialogs`),
    opened: (id) => drawn(() => el(id).open, `opened ${id}`),
    // Opens card id and scrolls its top to y px down the window.
    async place(id, y) {
      if (!el(id).open) { el(id).open = true; await drawn(() => el(id).querySelector('a[href^="notes.html"]'), 'opened'); }
      scroller().scrollBy(0, el(id).getBoundingClientRect().top - y);
      await settle();
      return this.top(id);
    },
    // The middle of the first drawn match of selector, for a real tap, once it stands still: a sheet slides open, up the
    // screen or, in the pane's place, across it.
    async centre(selector) {
      const found = () => [...document.querySelectorAll(selector)].find(visible);
      await drawn(found, `drew ${selector}`);
      const at = () => { const { left, top } = found().getBoundingClientRect(); return `${left} ${top}`; };
      let was;
      await drawn(() => was === (was = at()), `held ${selector} still`);
      const r = found().getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    closed: () => drawn(() => !document.querySelector('dialog[open]'), 'closed'),
    // The card above id grows by `by` px outside a repaint.
    async grow(id, by) {
      const above = /** @type {HTMLElement} */ (el(id).previousElementSibling);
      above.style.paddingBottom = `${by}px`;
      await settle();
    },
    async fold(id) { el(id).open = false; await settle(); },
    async unfold(id) { el(id).open = true; await settle(); },
    // The board's next load has the cards in these lanes, null for gone; first puts the first of them first in its lane.
    async move(lanes, { first = false } = {}) {
      const next = first ? { ...lanes, ...Object.fromEntries(Object.entries(kept.lanes).filter(([id]) => !(id in lanes))) } : { ...kept.lanes, ...lanes };
      kept.lanes = Object.fromEntries(Object.entries(next).filter(([, lane]) => lane));
      keep();
      signal();
      await drawn(() => Object.entries(lanes).every(([id, lane]) => (lane ? laneOf(id) === lane : !el(id))), 'moved');
    },
    async lanesOpen(lane, open) { laneEl(lane).open = open; await settle(); },
    laneIsOpen: (lane) => laneEl(lane).open,
    // The board's next load has nothing being built, and the card above id gone from Todo.
    async buildEnds(above) {
      kept.building = [];
      kept.lanes[above] = 'review';
      keep();
      signal();
      await drawn(() => laneOf(above) === 'review', 'moved');
    },
    second: () => /** @type {HTMLElement} */ (root.querySelector('#compose')).click(),
    scrollBy: async (dy) => { scroller().scrollBy(0, dy); await settle(); },
    escape: () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    paneCollapsed(on) { document.documentElement.classList.toggle('pane-collapsed', on); document.dispatchEvent(new Event('pane-collapse')); },  };
}

const PAGE = appPage(scenario);

// Runs steps in a tab of `width` px on a board of its own: ev evaluates in the page, tap taps (a finger below 900px, else
// the mouse) the middle of a selector's first drawn match, and reload reloads the page as a browser does.
async function onBoard(width, steps) {
  const pages = await servePages((at) => at === '/board-a/' && PAGE);
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => {
      await tab.cdp('Page.bringToFront');
      const r = await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const load = async (method, params) => {
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
      await tab.cdp(method, params);
      await loaded;
      await ev('T.ready()');
    };
    const phone = width < 900;
    await setScreen(tab, { width, height: 844, touch: phone });
    await tab.cdp('Page.enable');
    await load('Page.navigate', { url: `${pages.origin}/board-a/` });
    const tap = async (selector) => {
      const { x, y } = await ev(`T.centre(${JSON.stringify(selector)})`);
      if (phone) {
        await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await ev('T.settle()');
    };
    await steps({ ev, tap, reload: () => load('Page.reload', {}) });
  } finally {
    await tab.close();
    pages.close();
  }
}

const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} rather than ${want}`);
const notes = (id) => `details.item[data-key="w/${id}"] a[href^="notes.html"]`;
const CLOSE = '#readerSheet .reader-head button[aria-label="Close"]';
const AT = 250;

// Opens card id's notes with the card AT px down the screen, runs behind, then closes the sheet by its ✕. → the card's top
// after it.
async function behindNotes({ ev, tap }, id, behind) {
  near(await ev(`T.place('${id}', ${AT})`), AT, `${id} placed`);
  await tap(notes(id));
  assert.deepEqual(await ev('T.sheets()'), ['readerSheet']);
  await behind();
  await tap(CLOSE);
  await ev('T.closed()');
  return ev(`T.lane('${id}') ? T.top('${id}') : null`);
}

test('on a phone the card a sheet was opened from is back as it closes, though cards above it grew, folded, came and went', { skip: !chromeInstalled }, () => onBoard(390, async (page) => {
  const { ev } = page;
  const holds = async (what, id, change) => near(await behindNotes(page, id, () => ev(change)), AT, what);
  await holds('the card above grew', 't20', `T.grow('t20', 200)`);
  await ev(`T.unfold('t23')`);
  await holds('the open card above folded', 't24', `T.fold('t23')`);
  await holds('a card above left', 't28', `T.move({ t27: null })`);
  await holds('a card came above', 't12', `T.move({ added: 'todo' }, { first: true })`);
  // A scroll of the page behind the sheet, as an iPhone's keyboard makes, is undone.
  await holds('the page scrolled behind the sheet', 't30', 'T.scrollBy(180)');
}));

test('on a phone the card is followed to another lane, an open Done included; into a shut lane, or off the board, the page stays', { skip: !chromeInstalled }, () => onBoard(390, async (page) => {
  const { ev } = page;
  // Enough In Review above for the page to have room to follow.
  await ev(`T.move(${JSON.stringify(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`t${i}`, 'review'])))})`);
  near(await behindNotes(page, 't20', () => ev(`T.move({ t20: 'review' })`)), AT, 'In Review');
  assert.equal(await ev(`T.isOpen('t20')`), false, 'it arrives folded');

  await ev(`T.lanesOpen('done', true)`);
  near(await behindNotes(page, 't21', () => ev(`T.move({ t21: 'done' })`)), AT, 'an open Done');

  await ev(`T.lanesOpen('done', false)`);
  // The card above it holds in its stead.
  for (const [id, above, lane] of [['t22', 't19', 'done'], ['t25', 't24', null]]) {
    let was;
    await behindNotes(page, id, async () => { was = await ev(`T.top('${above}')`); await ev(`T.move({ ${id}: ${JSON.stringify(lane)} })`); });
    assert.ok(was > 0 && was < AT, `${above} is on screen above ${id}`);
    near(await ev(`T.top('${above}')`), was, `${above}, once ${id} was gone from view`);
  }
  assert.equal(await ev(`T.laneIsOpen('done')`), false, 'Done stays shut');
}));

test('on a phone a card read far down, folded as it moved lane, comes back at the top of the screen', { skip: !chromeInstalled }, () => onBoard(390, async (page) => {
  const { ev, tap } = page;
  await ev(`T.move(${JSON.stringify(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`t${i}`, 'review'])))})`);
  await ev(`T.place('t20', 100)`);
  // Its Notes button near the top of the screen, the card's own top far above it.
  const { y } = await ev(`T.centre(${JSON.stringify(notes('t20'))})`);
  await ev(`T.scrollBy(${Math.round(y) - 60})`);
  assert.ok(await ev(`T.top('t20')`) < -50, 'the card starts above the screen');
  await tap(notes('t20'));
  await ev(`T.move({ t20: 'review' })`);
  await tap(CLOSE);
  await ev('T.closed()');
  near(await ev(`T.top('t20')`), 0, 'the folded card');
}));

test('on a phone the card is back only as the last sheet closes, and as a sheet closes itself in a repaint', { skip: !chromeInstalled }, () => onBoard(390, async ({ ev, tap }) => {
  await ev(`T.place('t20', ${AT})`);
  await tap(notes('t20'));
  await ev('T.second()');
  await ev('T.dialogs(2)');
  assert.equal((await ev('T.sheets()')).length, 2);
  await ev(`T.scrollBy(120)`);
  await ev('T.escape()');
  await ev('T.dialogs(1)');
  assert.deepEqual(await ev('T.sheets()'), ['readerSheet']);
  near(await ev(`T.top('t20')`), AT - 120, 'one sheet still covers the page');
  await tap(CLOSE);
  await ev('T.closed()');
  near(await ev(`T.top('t20')`), AT, 'the last sheet closed');

  // The build sheet closes as its task's build ends, in the repaint that also takes a card from above it.
  await ev(`T.place('t20', ${AT})`);
  await tap('details.item[data-key="w/t20"] [data-build-open]');
  assert.equal((await ev('T.sheets()')).length, 1, 'the build sheet opened');
  await ev(`T.scrollBy(120)`);
  await ev(`T.buildEnds('t18')`);
  await ev('T.closed()');
  near(await ev(`T.top('t20')`), AT, 'the build sheet closed itself');
}));

test('on a phone the task a link lands on is the one its sheet goes back to', { skip: !chromeInstalled }, () => onBoard(390, async ({ ev, tap }) => {
  // Enough In Review above for the page to have room to follow.
  await ev(`T.move(${JSON.stringify(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`t${i}`, 'review'])))})`);
  const inView = async (id, what) => {
    const top = await ev(`T.top('${id}')`);
    assert.ok(top >= 0 && top <= 40, `${what}: ${id} is ${top}px down the screen`);
  };
  // A touch in the sheet ends the landing's own hold, then the task moves lane behind it.
  const behind = async (id, close, lane) => {
    await tap('dialog[open] h2');
    await ev('T.scrollBy(900)');
    await ev(`T.move({ ${id}: '${lane}' })`);
    await tap(close);
    await ev('T.closed()');
  };
  await ev(`T.questionsLink('t20')`);
  await behind('t20', '#questionsSheet button[aria-label="Close"]', 'review');
  await inView('t20', 'its questions');

  await ev(`T.notesLink('t30')`);
  await behind('t30', CLOSE, 'review');
  await inView('t30', 'its notes');

  // A link to another task's questions, with a sheet already open: that task is the one to come back to.
  await ev(`T.place('t12', ${AT})`);
  await tap(notes('t12'));
  await ev(`T.questionsLink('t35')`);
  assert.equal((await ev('T.sheets()')).length, 2);
  await ev('T.scrollBy(900)');
  await tap('#questionsSheet button[aria-label="Close"]');
  await ev('T.dialogs(1)');
  await behind('t35', CLOSE, 'review');
  await inView('t35', 'the task linked to from a sheet');
}));

test('on a phone a link in the sheet lands its task, and the owner’s own scroll after a close is theirs', { skip: !chromeInstalled }, () => onBoard(390, async ({ ev, tap }) => {
  await ev(`T.place('t20', ${AT})`);
  await tap(notes('t20'));
  await tap('#readerSheet a[href*="selectedCard"]');
  await ev('T.closed()');
  await ev(`T.opened('t35')`);
  const top = await ev(`T.top('t35')`);
  assert.ok(top >= 0 && top <= 40, `it landed ${top}px down the screen`);

  await ev(`T.place('t10', ${AT})`);
  await tap(notes('t10'));
  await tap(CLOSE);
  await ev('T.closed()');
  await ev('T.scrollBy(90)');
  await ev(`T.move({ t39: 'review' })`);
  near(await ev(`T.top('t10')`), AT - 90, 'the page after the owner scrolled');
}));

test('on a phone a reload with the sheet open brings the card back as it closes', { skip: !chromeInstalled }, () => onBoard(390, async ({ ev, tap, reload }) => {
  await ev(`T.place('t20', ${AT})`);
  await tap(notes('t20'));
  await reload();
  assert.deepEqual(await ev('T.sheets()'), ['readerSheet']);
  near(await ev(`T.top('t20')`), AT, 'behind the sheet a reload brought back');
  await ev(`T.grow('t20', 200)`);
  await ev(`T.scrollBy(100)`);
  await reload();
  await tap(CLOSE);
  await ev('T.closed()');
  near(await ev(`T.top('t20')`), AT, 'the sheet closed after a second reload');
}));

test('at 1280px a sheet over the board brings its card back, and one in the pane leaves the board to the owner', { skip: !chromeInstalled }, () => onBoard(1280, async (page) => {
  const { ev, tap } = page;
  await ev('T.paneCollapsed(true)');
  near(await behindNotes(page, 't20', () => ev(`T.grow('t20', 200)`)), AT, 'once it closed');

  await ev('T.paneCollapsed(false)');
  await ev(`T.place('t24', ${AT})`);
  await tap(notes('t24'));
  await ev('T.scrollBy(100)');
  await tap(CLOSE);
  await ev('T.closed()');
  near(await ev(`T.top('t24')`), AT - 100, 'the owner’s own scroll beside the pane');
}));
