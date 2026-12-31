// docs/adr/2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md
// The real board scripts and stylesheet in headless Chrome over a stub server, on a phone turned on its side and back:
// the line being read keeps its place on the board, in an open sheet and on the board behind it. Chrome keeps its scroll
// as the size changes, so the page moves itself as an iPhone does (seen in the iOS 26.0 simulator): it scrolls as the
// resize event comes, before the board hears of it, and once more after. In the app opened from the Home Screen it can
// scroll before the resize too. No orientationchange is sent, as that app sends none.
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

// Runs in the page: mounts board-a over a stub server and leaves T, the steps the tests drive.
function scenario() {
  const win = /** @type {any} */ (window);
  // Safari's own scroll as the phone turns, listening before the board does.
  let shift = 0;
  addEventListener('resize', () => { if (shift) scrollBy(0, shift); });
  const words = 'the quick board keeps every card where the owner left it even as lines wrap differently at another width'.split(' ');
  const say = (n, seed) => Array.from({ length: n }, (_, i) => words[(i * 7 + seed) % words.length]).join(' ');
  const card = (id, i) => ({ key: `w/${id}`, id, kind: 'work', lane: i < 2 ? 'review' : 'todo', title: `Task ${id}: ${say(8 + (i % 5) * 4, i)}`, ref: `T-${id}`, fromAsk: id, deps: [], blockedBy: [], manualSteps: [], othersAt: [], hasNotes: true });
  let made = Date.now();
  const cards = Array.from({ length: 40 }, (_, i) => card(`t${i}`, i));
  const board = () => ({ title: 'A', version: 1, generatedAt: new Date(made++).toISOString(), items: cards, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const thread = Array.from({ length: 30 }, (_, i) => ({ ts: new Date(Date.UTC(2026, 9, 20, 1, i)).toISOString(), who: i % 2 ? 'love' : 'claude', text: `M${i}. ${say(400, i)}` }));
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  win.fetch = async (url) => {
    const u = new URL(String(url), location.href);
    if (u.pathname.endsWith('/api/board')) return json(board());
    if (u.pathname.endsWith('/api/thread')) return json(thread);
    if (u.pathname.endsWith('/api/notes')) return json({ key: 'w/t12', ref: 'T-t12', title: 'Task t12', markdown: `# Notes\n\n${Array.from({ length: 50 }, (_, i) => `P${i}. ${say(40, i)}`).join('\n\n')}` });
    if (u.pathname.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'A' });
  let signal = () => {};
  win.BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true }).mount();

  const main = /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  const wide = () => innerWidth >= 900;
  const scroller = () => (wide() ? main : window);
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const sheetBody = () => /** @type {HTMLElement} */ (document.querySelector('#readerSheet[open] .reader-body'));
  const topIn = (where) => (where === 'sheet' ? sheetBody().getBoundingClientRect().top : wide() ? main.getBoundingClientRect().top : 0);
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  // Two frames: the first runs the scroll events, then layout, then the ResizeObservers, and the second what those did.
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error(`never ${what}`); await settle(); };
  const marks = {};
  // The first word in box starting at or below the top of `where`, as a range.
  const wordAt = (box, where) => {
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = /** @type {Text} */ (texts.currentNode);
      if (node.parentElement.closest('details:not([open]) > :not(summary)')) continue;
      for (const m of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + 1);
        const r = range.getBoundingClientRect();
        // A long message is cut short, its text going on unseen below its box.
        const cut = () => { for (let e = node.parentElement; e !== box; e = e.parentElement) if (e.offsetHeight && e.getBoundingClientRect().bottom <= r.top) return true; return false; };
        if (r.height && r.top >= topIn(where) && !cut()) return range;
      }
    }
    throw new Error('no word on screen');
  };
  win.T = {
    ready: () => drawn(() => el('t39'), 'drew the board'),
    settle,
    async open(id) { el(id).open = true; await drawn(() => el(id).querySelectorAll('.thread .msg').length > 1, `opened ${id}`); },
    // Scrolls card id to y px below the screen's top, as the owner would.
    async place(id, y) { scroller().scrollBy(0, el(id).getBoundingClientRect().top - topIn('board') - y); await settle(); },
    async scrollBy(dy, where = 'board') { (where === 'sheet' ? sheetBody() : scroller()).scrollBy(0, dy); await settle(); },
    scrollNow: () => (wide() ? main.scrollTop : scrollY),
    cardTop: (id) => el(id).getBoundingClientRect().top - topIn('board'),
    cardOnScreen: (id) => { const r = el(id).getBoundingClientRect(); return r.top >= topIn('board') && r.bottom <= innerHeight; },
    async notes(id) {
      const a = Object.assign(document.createElement('a'), { href: `notes.html?item=w%2F${id}` });
      el(id).querySelector('summary').append(a);
      a.click();
      a.remove();
      await drawn(() => sheetBody()?.querySelectorAll('p').length > 20, 'opened the notes');
    },
    async close() { /** @type {HTMLElement} */ (document.querySelector('#readerSheet .reader-head button[aria-label="Close"]')).click(); await drawn(() => !document.querySelector('dialog[open]'), 'closed'); },
    // Marks the line at the top of `where`, the board's in card id. → how far below its top the line is.
    mark(where, id) { marks[where] = wordAt(where === 'sheet' ? sheetBody() : el(id), where); return this.at(where); },
    at: (where) => marks[where].getBoundingClientRect().top - topIn(where),
    // Waits for the mark to come to `want`, up to the board's last put-back.
    async back(where, want) { for (let i = 0; i < 180 && Math.abs(this.at(where) - want) > 1; i++) await frame(); return this.at(where); },
    // Until the board has recorded the place, its page and size still: this is called with the records then due.
    rest: () => new Promise((r) => win.BoardUI.rest(r)),
    // The phone turns next: the resize scrolls the page by px, and with early the page scrolls before it too, at the old
    // width, as the app opened from the Home Screen does.
    async turn(px, early) { shift = px; if (early) await this.scrollBy(px); },
    // Until fire(), no timer set from now runs by itself; fire() runs them.
    stall() {
      const real = win.setTimeout;
      const due = [];
      win.setTimeout = (run) => due.push(run);
      win.fire = () => { win.setTimeout = real; for (const run of due) run(); };
    },
    fire: () => win.fire(),
    // The sheet keeps its width now until unpin, and until then no put-back waits on a timer, as on an iPhone, whose
    // sheet can take its new width after the resize.
    pin() {
      const sheet = /** @type {HTMLElement} */ (document.querySelector('#readerSheet'));
      sheet.style.width = sheet.style.maxWidth = `${sheet.offsetWidth}px`;
      const real = win.setTimeout;
      win.setTimeout = () => 0;
      win.unpin = () => { win.setTimeout = real; sheet.style.width = sheet.style.maxWidth = ''; };
    },
    unpin: () => win.unpin(),
    // From here, how often anything sets the page's own scroll through scrollTop, as a scrolled box's holder does.
    watchPage() {
      let times = 0;
      const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
      Object.defineProperty(document.scrollingElement, 'scrollTop', { configurable: true, get() { return own.get.call(this); }, set(y) { times++; own.set.call(this, y); } });
      win.pageSet = () => times;
    },
    pageSet: () => win.pageSet(),
    // The names of the animations playing on the open sheet.
    sliding: () => document.querySelector('#readerSheet[open]').getAnimations().map((a) => /** @type {CSSAnimation} */ (a).animationName).filter(Boolean),
    slid: () => Promise.all(document.querySelector('#readerSheet[open]').getAnimations().map((a) => a.finished)).then(() => null),
    // A text box at the end of the open sheet, typed in without moving the sheet.
    type() { sheetBody().appendChild(document.createElement('textarea')).focus({ preventScroll: true }); },
    // Whether that box is in view in the sheet's body.
    typedShows() { const at = sheetBody().querySelector('textarea').getBoundingClientRect(); const box = sheetBody().getBoundingClientRect(); return at.top >= box.top - 1 && at.bottom <= box.bottom + 1; },
    // The owner's touch on the open sheet, else on the board.
    touch() { (sheetBody() || main).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })); },
    // The board loads again, with card id gone.
    async loses(id) { cards.splice(cards.findIndex((c) => c.id === id), 1); signal(); await drawn(() => !el(id), 'redrew'); },
    async viewer() { win.BoardUI.showApart(root.querySelector('#lightbox')); await settle(); },
    viewerTop() {
      const box = /** @type {HTMLDialogElement} */ (root.querySelector('#lightbox'));
      if (!box.open) throw new Error('the viewer is shut');
      return box.getBoundingClientRect().top;
    },
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css"></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

// Runs steps on a phone `side` px long and 402px across, upright: ev evaluates in the page, turn turns it, the page
// scrolling itself as Safari's does, and before the size changes too with early; short(px) takes px off its height at the
// same width.
async function onPhone(side, steps) {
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
    const size = (width, height) => tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await size(402, side);
    await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Page.enable');    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/board-a/` });
    await loaded;
    await ev('T.ready()');
    let upright = true;
    // pinned: the open sheet takes its new width only after the resize. stalled: the turn's timers wait for T.fire().
    const turn = async ({ early = false, pinned = false, stalled = false } = {}) => {
      upright = !upright;
      await ev('T.rest()');
      await ev(`T.turn(-150, ${early})`);
      if (stalled) await ev('T.stall()');
      if (pinned) await ev('T.pin()');
      if (upright) await size(402, side); else await size(side, 402);
      await ev('T.settle()');
      if (pinned) { await ev('T.unpin()'); await ev('T.settle()'); }
    };
    const short = async (px) => { await size(402, side - px); await ev('T.settle()'); };
    await steps({ ev, turn, short });
  } finally {
    await tab.close();
    server.closeAllConnections();
    server.close();
  }
}

const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} rather than ${want}`);

// From 900px on its side the lanes' column takes over the scrolling, starting at its top.
for (const side of [874, 956]) {
  const phone = `on a phone ${side}px long`;
  test(`${phone}, turning it and back keeps the line being read on the board`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    const holds = async (what, id) => {
      const at = await ev(`T.mark('board', '${id}')`);
      for (const early of [false, true]) {
        const how = early ? `${what}, the page scrolling before its size changed` : what;
        await turn({ early });
        near(await ev(`T.at('board')`), at, `${how}, turned`);
        await ev('T.scrollBy(90)');
        near(await ev(`T.at('board')`), at, `${how}, after the browser scrolled once more`);
        await turn({ early });
        near(await ev(`T.at('board')`), at, `${how}, turned back`);
      }
      await ev('T.touch()');
    };
    await ev(`T.place('t12', -20)`);
    await holds('a closed task', 't12');
    await ev(`T.place('t13', 6)`);
    await holds('a closed task under the last edge of another', 't13');
    await ev(`T.open('t6')`);
    await ev(`T.place('t6', -1300)`);
    await holds('a long open task', 't6');

    // The board loading again while the phone is on its side, which draws the message anew, loses nothing.
    const top = await ev(`T.cardTop('t6')`);
    await turn();
    await ev(`T.loses('t4')`);
    await turn();
    near(await ev(`T.cardTop('t6')`), top, 'a task above left while turned, turned back');

    // A place taken on its side holds as exactly upright.
    await turn();
    await ev('T.touch()');
    await ev('T.scrollBy(133)');
    const read = await ev(`T.mark('board', 't6')`);
    await turn();
    near(await ev(`T.at('board')`), read, 'read on its side, turned back');
    await ev('T.touch()');
    await ev('T.scrollBy(70)');
    near(await ev(`T.at('board')`), read - 70, 'the owner’s own scroll after a turn is theirs');
  }));

  // The page's own scroll, which ui-turn.js holds where no board is shown, is left to the board's one hold.
  test(`${phone}, the board is held through a turn once, not twice`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.place('t12', -20)`);
    await ev('T.watchPage()');
    await turn();
    await turn();
    await ev(`T.place('t12', -20)`);
    await turn({ early: true });
    assert.equal(await ev('T.pageSet()'), 0);
  }));

  test(`${phone}, turning it at the end of the list comes back there, and at the top stays there`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await turn();
    assert.equal(await ev('T.scrollNow()'), 0, 'the top, turned');
    await turn();
    assert.equal(await ev('T.scrollNow()'), 0, 'the top, turned back');
    await ev('T.touch()');
    await ev('T.scrollBy(1e6)');
    const was = await ev('T.scrollNow()');
    await turn();
    assert.ok(await ev('T.scrollNow()') > 500, 'near the end, turned');
    await turn();
    near(await ev('T.scrollNow()'), was, 'the end, turned back');
  }));

  test(`${phone}, turning it keeps the line in an open sheet, and the board behind it`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.place('t12', -20)`);
    const board = await ev(`T.mark('board', 't12')`);
    await ev(`T.notes('t12')`);
    await ev(`T.scrollBy(1500, 'sheet')`);
    const line = await ev(`T.mark('sheet')`);
    await turn({ early: true });
    near(await ev(`T.back('sheet', ${line})`), line, 'the sheet, turned');
    near(await ev(`T.back('board', ${board})`), board, 'the board behind it, turned');
    // Read on in the sheet: the board behind keeps its place.
    await ev('T.touch()');
    await ev(`T.scrollBy(400, 'sheet')`);
    const read = await ev(`T.mark('sheet')`);
    await turn({ early: true });
    near(await ev(`T.back('sheet', ${read})`), read, 'read on in the sheet, turned back');
    near(await ev(`T.back('board', ${board})`), board, 'the board behind it, turned back');
    await turn();
    await ev('T.close()');
    near(await ev(`T.at('board')`), board, 'the board as the sheet closed, turned');
    await turn();
    near(await ev(`T.at('board')`), board, 'the board after the sheet, turned back');
    // Opened anew at its top, the sheet stays there.
    await ev(`T.notes('t12')`);
    await turn();
    assert.equal(await ev(`document.querySelector('#readerSheet .reader-body').scrollTop`), 0, 'a sheet opened anew, turned');
  }));

  test(`${phone}, a sheet that takes its new width after the resize is put back as it does`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.place('t12', -20)`);
    await ev(`T.notes('t12')`);
    await ev(`T.scrollBy(1500, 'sheet')`);
    const line = await ev(`T.mark('sheet')`);
    await turn({ pinned: true });
    near(await ev(`T.at('sheet')`), line, 'turned');
    await turn({ pinned: true });
    near(await ev(`T.at('sheet')`), line, 'turned back');
    // A sheet followed at its end grows longer as it narrows.
    await ev('T.touch()');
    await ev(`T.scrollBy(1e6, 'sheet')`);
    const toEnd = `(() => { const b = document.querySelector('#readerSheet .reader-body'); return b.scrollHeight - b.clientHeight - b.scrollTop; })()`;
    await turn({ pinned: true });
    near(await ev(toEnd), 0, 'the end, turned');
    await turn({ pinned: true });
    near(await ev(toEnd), 0, 'the end, turned back');
  }));

  test(`${phone}, a sheet being typed in is left to show the box typed in`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.notes('t12')`);
    await ev(`T.scrollBy(1500, 'sheet')`);
    await ev('T.type()');
    await turn({ stalled: true });
    // As the keyboard's fit does once the view has its new height (ui-sheet.js fit), then the turn's later put-backs.
    await ev(`T.scrollBy(1e6, 'sheet')`);
    await ev('T.fire()');
    assert.equal(await ev('T.typedShows()'), true);
  }));

  test(`${phone}, turning it never plays an open sheet’s slide again`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.place('t12', -20)`);
    await ev(`T.notes('t12')`);
    await ev('T.slid()');
    await turn();
    assert.deepEqual(await ev('T.sliding()'), [], 'turned');
    await turn();
    assert.deepEqual(await ev('T.sliding()'), [], 'turned back');
  }));

  test(`${phone}, a height that changes at the same width, as for a keyboard, moves nothing, and a scroll with no touch is kept`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn, short }) => {
    await ev(`T.place('t12', -20)`);
    await ev('T.rest()');
    // A place not recorded yet: a turn would go back to the one before it.
    await ev('T.scrollBy(300)');
    const was = await ev('T.scrollNow()');
    await short(300);
    assert.equal(await ev('T.scrollNow()'), was, 'shorter');
    await short(0);
    assert.equal(await ev('T.scrollNow()'), was, 'as tall as before');
    const at = await ev(`T.mark('board', 't16')`);
    await turn({ early: true });
    near(await ev(`T.at('board')`), at, 'scrolled with no touch, turned');
  }));

  test(`${phone}, a task held low on the screen is on it when turned, and a sheet followed at its end stays there`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.place('t12', 600)`);
    await ev(`T.notes('t12')`);
    await ev(`T.scrollBy(1e6, 'sheet')`);
    const toEnd = `(() => { const b = document.querySelector('#readerSheet .reader-body'); return b.scrollHeight - b.clientHeight - b.scrollTop; })()`;
    await turn();
    assert.ok(await ev(`T.cardOnScreen('t12')`), 'the task the sheet opened from, turned');
    near(await ev(toEnd), 0, 'the sheet’s end, turned');
    await turn();
    near(await ev(`T.cardTop('t12')`), 600, 'the task, turned back');
    near(await ev(toEnd), 0, 'the sheet’s end, turned back');
  }));

  test(`${phone}, the image viewer stays on the screen as the page scrolls under it`, { skip: !chromeInstalled }, () => onPhone(side, async ({ ev, turn }) => {
    await ev(`T.place('t20', -20)`);
    await ev('T.viewer()');
    await turn();
    near(await ev('T.viewerTop()'), 0, 'the viewer, turned');
    await turn();
    near(await ev('T.viewerTop()'), 0, 'the viewer, turned back');
  }));
}
