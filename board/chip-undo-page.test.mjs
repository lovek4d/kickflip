// [A removed chip turns red with an undo, and is sent as it goes](../docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)
// Removing a chip in headless Chrome: the board's real scripts and styles over a small server that keeps one task per
// route and applies each removal, driven with real touches, clicks and keys. Each test has a route of its own, so none
// shares another's stored outbox. With KICKFLIP_SHOTS naming a folder, the main states are also saved there as PNGs.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { EventEmitter, once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;
const DIRS = ['./public/', '../shared/', '../starter/public/'].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
const fileOf = (name) => DIRS.map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());

// The board's scripts and styles in app.html's order, but the shell, which the page mounts the board in place of, and
// attach.js, which the page stubs.
const app = fs.readFileSync(path.join(DIRS[0], 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fileOf(f) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);

const link = (id, lane) => ({ key: `w/${id}`, ref: id, lane });
const freshCard = () => ({ key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'todo', title: 'Audit log filters keep their place on reload', internal: true, holdable: true,
  deps: [], blockedBy: [], manualSteps: [], othersAt: [], prs: [], footer: [], reviewers: [], extraReviewers: [],
  tags: ['token efficiency', 'glossary', 'one plain sentence for every entry'], related: [link('T-30', 'done'), link('T-31', 'review'), { key: 'ios:hub/T-9', ref: 'ios-orchestrator T-9, the glossary screen on the phone app', url: '/ios/#selectedCard=hub%2FT-9' }],
  blockers: [link('T-40', 'progress'), link('T-41', 'todo')], condition: 'the nightly suite has passed on main two nights in a row, with nothing skipped', blocks: [link('T-50', 'todo')] });

// Each route's board, which emits 'sent' as a tap comes.
class Board extends EventEmitter {
  card = freshCard();
  /** @type {any[]} */
  sent = [];
}
/** @type {Map<string, Board>} */
const boards = new Map();
const boardAt = (route) => { if (!boards.has(route)) boards.set(route, new Board()); return /** @type {Board} */ (boards.get(route)); };
const answer = (card) => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [card], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
function apply(card, { kind, tag, other, dep, until }) {
  const without = (list, key) => list.filter((l) => l.key !== key);
  if (kind === 'card-tag') card.tags = card.tags.filter((t) => t !== tag);
  if (kind === 'card-relate') card.related = without(card.related, other);
  if (kind === 'card-block' && until !== undefined) card.condition = null;
  else if (kind === 'card-block') card.blockers = without(card.blockers, dep);
}

// Runs in the page: mounts the board of the route its address names. Its clock stands still at ?ahead ms past the load.
// Once a test calls holdTimers, a timer set after that runs only as advance(to) moves the clock to its time, so a slow
// host never ends a chip's time. taps counts the clicks the page got, and resent says the board's load sent its outbox.
function mount() {
  const win = /** @type {any} */ (window);
  const began = Date.now();
  win.ahead = Number(new URLSearchParams(location.search).get('ahead'));
  Date.now = () => began + win.ahead;
  win.holdTimers = () => {
    const timers = new Map();
    const stop = win.clearTimeout;
    let id = 0;
    win.setTimeout = (fn, ms = 0) => { timers.set(--id, { at: win.ahead + ms, fn }); return id; };
    win.clearTimeout = (t) => { if (!timers.delete(t)) stop(t); };
    win.advance = (to) => {
      const due = () => [...timers].filter(([, { at }]) => at <= to).sort(([, a], [, b]) => a.at - b.at)[0];
      for (let next = due(); next; next = due()) {
        const [t, { at, fn }] = next;
        timers.delete(t);
        win.ahead = at;
        fn();
      }
      win.ahead = to;
    };
  };
  win.taps = 0;
  win.addEventListener('click', () => { win.taps++; }, true);
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  const view = win.BoardView.create(root, `/${new URLSearchParams(location.search).get('route')}`, { signal: () => () => {}, streaming: () => true });
  view.mount();
  // The parts are on B once mounted, and the outbox goes out only once the board has answered.
  const { resendOutbox } = view.B;
  view.B.resendOutbox = () => { resendOutbox(); win.resent = true; };
}

/** @type {http.Server} */
let pages;
let origin = '';
before(async () => {
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})()</script></body></html>`;
  pages = http.createServer(async (req, res) => {
    const at = new URL(req.url || '/', 'http://x').pathname;
    const json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    const [, route, ...rest] = at.split('/');
    const api = rest.join('/');
    if (at === '/page.html') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    if (api === '_claude/events' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { sendId, since, version, ...tap } = JSON.parse(body);
      const board = boardAt(route);
      board.sent.push(tap);
      apply(board.card, tap);
      board.emit('sent');
      json({ id: null, board: answer(board.card) });
      return;
    }
    if (api === 'api/board') { json(answer(boardAt(route).card)); return; }
    if (api === 'api/thread') { json([]); return; }
    if (api === 'api/sync') { json({ threads: {}, notes: {}, questions: {} }); return; }
    const file = route === 'app' && fileOf(rest[0]);
    if (!file) { json({}); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { pages.listen(0, '127.0.0.1', () => ok(null)); });
  origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (pages.address()).port}`;
});
after(() => { pages.close(); });

const CARD = 'details.item[data-key="w/T-21"]';
const removal = (value) => `${CARD} button[data-chip-remove="${value}"]`;
const chipAt = (value) => `${CARD} .add-chip[data-chip="${value}"]`;

// A tab with the route's board on it and its task open, and what a test does there.
async function openBoard(route, { width = 1280, height = 1000, scheme = 'light', calm = false } = {}) {
  const tab = await openTab(chrome.port);
  const ev = async (expression) => {
    const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
    return result.value;
  };
  // Waits for the first frame the page expression holds in.
  const seen = async (expression, what) => assert.ok(await ev(`new Promise((ok, no) => { let frames = 600; const look = () => { try {
    if (${expression}) ok(true); else if (!frames--) ok(false); else requestAnimationFrame(look); } catch (e) { no(e); } }; look(); })`), `never: ${what}`);
  const spot = (selector) => ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  const mouse = (type, at, extra = {}) => tab.cdp('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...extra });
  // Runs press, and waits for the click it makes.
  const clicks = async (press) => {
    const before = await ev('window.taps');
    await press();
    await seen(`window.taps > ${before}`, 'the click');
  };
  const page = {
    tab, ev, spot,
    async load(ahead) {
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.navigate', { url: `${origin}/page.html?route=${route}&ahead=${ahead}` });
      await loaded;
      await seen(`window.resent && document.querySelector('${CARD} > summary')`, 'the task is drawn');
    },
    // Moves the page's clock to ahead ms past its load, running each timer on the way.
    clock: (ahead) => ev(`window.advance(${ahead})`),
    away: () => mouse('mouseMoved', { x: 5, y: height - 5 }),
    async click(selector) {
      const at = await spot(selector);
      await mouse('mouseMoved', at);
      await clicks(async () => { for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, at, { button: 'left', clickCount: 1 }); });
    },
    tap: (at) => clicks(async () => {
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }),
    async key(key, code = key) {
      const text = { Enter: '\r' }[key];
      const n = { Enter: 13, Tab: 9 }[key];
      await tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: n, ...(text ? { text } : {}) });
      await tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: n });
    },
    going: () => ev(`[...document.querySelectorAll('${CARD} .add-chip.going')].map((c) => c.dataset.chip)`),
    red: () => ev(`[...document.querySelectorAll('${CARD} .add-chip.leaving')].map((c) => c.dataset.chip)`),
    async shot(name) {
      if (!shots) return;
      const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  if (width < 600) await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] });
  await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await tab.cdp('Page.enable');
  await page.load(0);
  await ev(`document.querySelector('${CARD}').open = true`);
  await seen(`document.querySelector(${JSON.stringify(removal('glossary'))})`, 'its rows are drawn');
  await seen(`document.querySelector('${CARD} .detail').textContent.includes('No messages here yet')`, 'its thread is loaded');
  await ev(`document.querySelector('${CARD} dl.grid').scrollIntoView({ block: 'center', behavior: 'instant' })`);
  await seen(`(() => { const y = document.querySelector('${CARD} dl.grid').getBoundingClientRect().top; const still = window.lastY === y; window.lastY = y; return still; })()`, 'the page is still');
  await ev('window.holdTimers()');
  return page;
}
// What route's board was sent, once count have come.
const sentOn = async (route, count) => {
  const board = boardAt(route);
  while (board.sent.length < count) await once(board, 'sent');
  return board.sent;
};
const TAG_OFF = (tag) => ({ kind: 'card-tag', key: 'w/T-21', tag, on: false });

describe('a removed chip', { skip: !chromeInstalled, concurrency: 4 }, () => {
  for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [390, 844, 'dark'], [1280, 1000, 'light'], [1280, 1000, 'dark']])) {
    test(`at ${width}px, ${scheme}: turns red as wide as it was, its name opens nothing, and a tap on it brings it back with nothing sent`, async () => {
      const route = `look-${width}-${scheme}`;
      const page = await openBoard(route, { width, height, scheme });
      try {
        const boxes = () => page.ev(`[...document.querySelectorAll('${CARD} .add-chip')].map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.chip, Math.round(r.left * 10), Math.round(r.top * 10), Math.round(r.width * 10), Math.round(r.height * 10)]; })`);
        const press = async (selector) => (width < 600 ? page.tap(await page.spot(selector)) : page.click(selector));
        const rest = await boxes();
        const all = ['glossary', 'w/T-31', 'ios:hub/T-9', 'until the nightly suite has passed on main two nights in a row, with nothing skipped'];
        for (const value of all) await press(removal(value));
        await page.shot(`${width}-${scheme}-red`);
        assert.deepEqual(await page.red(), all);
        assert.deepEqual(await boxes(), rest, 'nothing beside a red chip moves');
        const drawn = await page.ev(`(() => { const [a, b] = [${JSON.stringify(chipAt('w/T-31'))}, ${JSON.stringify(chipAt('w/T-30'))}].map((s) => document.querySelector(s)); const css = (el) => getComputedStyle(el);
          return { line: css(a.querySelector('a')).textDecorationLine, other: css(b.querySelector('a')).textDecorationLine, tinted: css(a).backgroundColor !== css(b).backgroundColor, wide: document.documentElement.scrollWidth - innerWidth }; })()`);
        assert.deepEqual(drawn, { line: 'line-through', other: 'none', tinted: true, wide: 0 });
        const reach = await page.ev(`(() => { const chip = document.querySelector(${JSON.stringify(chipAt('w/T-31'))}); const r = chip.getBoundingClientRect(); let n = 0; for (let y = r.top - 20; y < r.bottom + 20; y++) if (document.elementFromPoint(r.left + 12, y)?.closest('.add-chip') === chip) n++; return n; })()`);
        assert.ok(reach >= 30, `a red chip takes a tap over ${reach}px`);
        // On its name, once a double tap's time has passed.
        await page.clock(400);
        const name = await page.spot(`${chipAt('w/T-31')} a`);
        if (width < 600) await page.tap(name); else await page.click(`${chipAt('w/T-31')} a`);
        assert.deepEqual(await page.red(), all.filter((v) => v !== 'w/T-31'));
        assert.equal(await page.ev('location.hash.includes("T-31")'), false, 'its name opened nothing');
        assert.deepEqual(boardAt(route).sent, []);
      } finally { await page.tab.close(); }
    });
  }

  test('a double tap leaves it removed, and 3 seconds later it shrinks away and is sent, its focus going to the next ×', async () => {
    const page = await openBoard('goes', { width: 390, height: 844 });
    try {
      const at = await page.spot(removal('glossary'));
      await page.tap(at);
      await page.clock(399);
      await page.tap(at);
      assert.deepEqual(await page.red(), ['glossary']);
      await page.ev(`document.querySelector(${JSON.stringify(removal('glossary'))}).focus({ focusVisible: false })`);
      assert.equal(await page.ev(`document.querySelector(${JSON.stringify(removal('glossary'))}).getAttribute('aria-label')`), 'Undo removing the tag glossary');
      await page.clock(1500);
      await page.shot('390-halfway');
      await page.clock(2999);
      assert.deepEqual([await page.red(), boardAt('goes').sent], [['glossary'], []]);
      await page.clock(3239);
      assert.deepEqual([await page.going(), boardAt('goes').sent], [['glossary'], []], 'it shrinks');
      await page.clock(3240);
      assert.deepEqual(await sentOn('goes', 1), [TAG_OFF('glossary')]);
      assert.equal(await page.ev(`document.querySelector(${JSON.stringify(chipAt('glossary'))})`), null);
      assert.equal(await page.ev('document.activeElement.dataset.chipRemove'), 'one plain sentence for every entry');
    } finally { await page.tab.close(); }
  });

  test('a resting mouse and keyboard focus each stop its time, and Enter brings it back in place', async () => {
    const page = await openBoard('rests');
    try {
      await page.click(removal('glossary'));
      await page.clock(6000);
      assert.deepEqual(await page.red(), ['glossary'], 'the mouse rests on it');
      await page.ev(`document.querySelector(${JSON.stringify(`${chipAt('token efficiency')} [data-tag-filter]`)}).focus()`);
      await page.away();
      await page.key('Tab');
      assert.equal(await page.ev('document.activeElement.dataset.chipRemove'), 'token efficiency');
      await page.key('Enter');
      assert.deepEqual(await page.red(), ['token efficiency', 'glossary']);
      assert.equal(await page.ev('document.activeElement.dataset.chipRemove'), 'token efficiency', 'focus stays on it');
      await page.clock(12_000);
      assert.deepEqual(await sentOn('rests', 1), [TAG_OFF('glossary')], 'the one the mouse left goes');
      await page.shot('1280-focus');
      assert.deepEqual(await page.red(), ['token efficiency'], 'the one with keyboard focus stays');
      await page.key('Enter');
      assert.deepEqual([await page.red(), await page.ev('document.activeElement.dataset.chipRemove')], [[], 'token efficiency']);
      assert.equal(await page.ev(`document.querySelector('#chipSaid').textContent`), 'Brought back the tag token efficiency.');
    } finally { await page.tab.close(); }
  });

  for (const [how, go] of /** @type {[string, (page: any) => Promise<any>][]} */ ([
    ['hiding', (page) => page.ev(`(() => { Object.defineProperty(document, 'hidden', { value: true }); document.dispatchEvent(new Event('visibilitychange')); })()`)],
    // For another page of the hub's, which keeps the old page's process: one left for another site can be ended before its
    // pagehide runs, as a killed page is.
    ['leaving', (page) => page.tab.cdp('Page.navigate', { url: `${origin}/away/` })],
  ])) {
    test(`${how} the page sends every one at once`, async () => {
      const page = await openBoard(how);
      try {
        await page.click(removal('glossary'));
        await page.click(removal('w/T-40'));
        assert.deepEqual(boardAt(how).sent, []);
        await go(page);
        const sent = await sentOn(how, 2);
        assert.deepEqual(sent.map((s) => s.tag || s.dep).sort(), ['glossary', 'w/T-40']);
      } finally { await page.tab.close(); }
    });
  }

  test('with reduced motion the ring steps once a second, and the chip goes with no shrink', async () => {
    const page = await openBoard('calm', { calm: true });
    try {
      await page.click(removal('glossary'));
      await page.away();
      const ring = () => page.ev(`document.querySelector('${CARD} .undo-ring .left').style.strokeDashoffset`);
      const at = async (ahead) => { await page.clock(ahead); return ring(); };
      const [first, same, stepped] = [await at(1100), await at(1900), await at(2100)];
      assert.equal(first, same);
      assert.notEqual(same, stepped);
      await page.clock(5000);
      assert.deepEqual(await page.red(), []);
      assert.deepEqual(await sentOn('calm', 1), [TAG_OFF('glossary')]);
    } finally { await page.tab.close(); }
  });

  test("another tab's load leaves one held here, and a killed page's goes with the next load", async () => {
    const page = await openBoard('tabs');
    const other = await openBoard('tabs');
    try {
      // A minute on, so the other tab's load comes before the removal's time is up, however slow the host.
      await page.clock(60_000);
      await page.click(removal('glossary'));
      await other.load(1);
      const held = await other.ev(`JSON.parse(localStorage.getItem('site:tabs:outbox')).map((m) => [m.fields.tag, m.heldUntil > Date.now()])`);
      assert.deepEqual([held, boardAt('tabs').sent], [[['glossary', true]], []]);
      // Dies with no event run.
      page.tab.cdp('Page.crash').catch(() => {});
      await other.load(80_000);
      assert.deepEqual(await sentOn('tabs', 1), [TAG_OFF('glossary')]);
    } finally { await Promise.allSettled([page.tab.close(), other.tab.close()]); }
  });
});
