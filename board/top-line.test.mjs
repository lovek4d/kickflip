// docs/adr/2026-12-31-0705-the-board-holds-the-line-at-the-top-of-the-screen.md
// The line at the top of the screen holds its place through a repaint and a size change: a thread's line, a card or a
// lane's title, and the next one down once it leaves. The real board scripts in headless Chrome at phone and desktop
// widths, over a stub server, with a real mouse.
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
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));

// Runs in the page: mounts board-a over a stub server and leaves T, the steps the test drives with real mouse moves.
function scenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [], bumpable: true });
  const lanes = Object.fromEntries([...Array.from({ length: 4 }, (_, i) => [`p${i}`, 'progress']), ...Array.from({ length: 30 }, (_, i) => [`t${i}`, 'todo'])]);
  const bumped = new Set();
  // What each card has beyond the plain one, by id, and the sends the test answers itself, from T.holdSends to T.answer.
  const extra = {};
  let holdsSends = false;
  /** @type {{data: any, ok: Function, no: Function} | null} */
  let post = null;
  const board = () => ({ title: 'A', generatedAt: '2026-10-30T10:00:00.000Z',
    items: Object.entries(lanes).map(([id, lane]) => ({ ...card(id, lane), ...extra[id], ...(bumped.has(id) ? { bumpedAt: '2026-10-30T09:00:00.000Z' } : {}) })).sort((a, b) => Number(!a.bumpedAt) - Number(!b.bumpedAt)),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, holdChoices: [{ value: '1h', label: '1 hour', ms: 3_600_000 }] });
  const stamp = (s) => `2026-10-30T09:00:${String(s).padStart(2, '0')}.000Z`;
  const line = (s) => ({ ts: stamp(s), who: 'claude', kind: 'hub', line: 'pulled', text: `Board line ${s}` });
  let thread = [10, 20, 30, 40, 50].map(line);
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url) => {
    const p = new URL(String(url), location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json(thread);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  // A send is answered with the board as the tap left it, as the real one does: any other answer is a failed send,
  // which goes again.
  const send = async (kind, data) => {
    if (holdsSends) return new Promise((ok, no) => { post = { data, ok, no }; });
    if (kind === 'card-bump') bumped.add(data.key.slice(2));
    return { board: board() };
  };
  Object.assign(window, {
    ClaudeSite: { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send, events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) },
    BoardAttach: { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} },
  });
  const BoardView = window['BoardView'];
  document.body.style.paddingBottom = '3000px';
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = BoardView.markup({ title: 'A' });
  const main = () => /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  // The column is held to the screen's height, as in the shell, with room above the lanes, so the page can scroll back
  // by whatever folds above the screen, and below them, so any card can reach its top.
  if (innerWidth >= 900) main().style.height = '800px';
  const spacer = (height) => `<div style="height:${height}px;flex:none"></div>`;
  main().insertAdjacentHTML('afterbegin', spacer(1000));
  main().insertAdjacentHTML('beforeend', spacer(3000));
  let signal = null;
  const view = BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true });
  view.mount();
  const { B } = view;

  const desk = () => innerWidth >= 900;
  const scroller = () => (desk() ? main() : window);
  const screenTop = () => (desk() ? main().getBoundingClientRect().top : 0);
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const lane = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.lane[data-lane="${id}"]`));
  const lineAt = (text) => [...el('t2').querySelectorAll('.msg.status-line')].find((n) => n.textContent.includes(text));
  const target = (what) => (what.line ? lineAt(what.line) : what.lane ? lane(what.lane).querySelector('summary') : what.card ? el(what.card).querySelector('summary') : root.querySelector(what.css));
  const top = (what) => target(what).getBoundingClientRect().top;
  /** @type {() => Promise<void>} */
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  // Two frames: the first runs the scroll events, then layout, then the ResizeObservers, and the second what those did.
  const settle = async () => { await frame(); await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  window['T'] = {
    ready: () => drawn(() => el('t29')),
    async open(id) { el(id).open = true; await drawn(() => el(id).querySelector('.msgs .msg')); },
    async shut(id) { el(id).open = false; await settle(); },
    // Scrolls what to y px below the screen's top, as a script does.
    async place(what, y) { scroller().scrollBy(0, top(what) - screenTop() - y); await settle(); },
    centre(what) { const r = target(what).getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 100), y: r.top + r.height / 2 }; },
    top,
    settle,
    // A 300px block appears in the card, or a card opens, or a lane folds.
    async grow(into) { const b = document.createElement('div'); b.className = 'grown'; b.style.height = '300px'; el(into).querySelector('summary').append(b); await settle(); },
    // The card grows n times by 10.4px, each seen before the next.
    async creep(into, n) {
      const b = document.createElement('div');
      b.className = 'grown';
      el(into).querySelector('summary').append(b);
      for (let i = 1; i <= n; i++) { b.style.height = `${i * 10.4}px`; await settle(); }
    },
    async ungrow() { root.querySelectorAll('.grown').forEach((n) => n.remove()); await settle(); },
    async fold(id, open) { lane(id).open = open; await settle(); },
    // The thread gets a line older than the second one, so it lands above the lines after it.
    async older(s) { thread = [...thread, line(s)].sort((a, b) => a.ts.localeCompare(b.ts)); signal(); await drawn(() => lineAt(`Board line ${s}`)); },
    // Line s leaves the thread.
    async gone(s) { thread = thread.filter((l) => l.ts !== stamp(s)); signal(); await drawn(() => !lineAt(`Board line ${s}`)); },
    async move(id, to) { lanes[id] = to; signal(); await drawn(() => el(id).closest('details.lane').getAttribute('data-lane') === to); },
    async focusBox(into) {
      const box = el(into).querySelector('summary').appendChild(document.createElement('textarea'));
      box.className = 'typing';
      box.focus({ preventScroll: true });
      if (!document.hasFocus()) box.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await settle();
    },
    async blurBox() { const box = root.querySelector('.typing'); /** @type {HTMLElement} */ (box).blur(); box.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); box.remove(); await settle(); },
    // Card id waits for the owner's Start, which its row says on a line of its own.
    async asks(id) { extra[id] = { holdable: true, action: { kind: 'implement', url: `#selectedCard=w%2F${id}`, label: 'Start' }, next: 'Start' }; signal(); await drawn(() => el(id).querySelector('.card-action')); },
    row: (id) => ({ asks: Boolean(el(id).querySelector('.card-action')), height: el(id).querySelector('summary').getBoundingClientRect().height }),
    holdSends() { holdsSends = true; },
    async tap(id, tap) { B.enqueue(`w/${id}`, tap); await settle(); },
    // Answers the send that is out: refused, or taken, its card then as took has it.
    async answer(how, took = {}) {
      const { data, ok, no } = post;
      const id = data.key.slice(2);
      holdsSends = false;
      if (how === 'refuse') no(Object.assign(new Error('send failed: 409'), { status: 409, reason: 'It moved on.' }));
      else { extra[id] = { ...extra[id], ...took }; ok({ board: board() }); }
      const now = () => B.outbox.outbox().find((m) => m.sendId === data.sendId);
      await drawn(() => (how === 'refuse' ? now()?.refused : !now()));
    },
    // The first length of time in the Block sheet, once it has slid open.
    async holdChip() {
      const chip = () => /** @type {HTMLElement} */ (document.querySelector('#holdPicker [data-hold-for]'));
      let was;
      await drawn(() => chip()?.checkVisibility() && was === (was = chip().getBoundingClientRect().top));
      const r = chip().getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    more: (id) => { const r = el(id).querySelector('button[data-card-menu]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    bump: () => { const r = root.querySelector('#cardMenu button[data-card-bump]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  };
}

const pageOf = (script) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css">
</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${script})()</script></body></html>`;

async function serve(script, run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/page.html') return res.setHeader('content-type', 'text/html').end(pageOf(script));
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, () => ok(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try { return await run(`http://localhost:${port}/page.html`); } finally { server.close(); }
}

for (const width of [390, 1280]) {
  test(`at ${width}px the line at the top of the screen stays put as things above it change, and the next one down as it leaves`, { skip: !chromeInstalled }, async () => {
    await serve(scenario, async (url) => {
      const tab = await openTab(chrome.port);
      try {
        const ev = async (expr) => {
          const r = await tab.cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
          return r.result.value;
        };
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await tab.cdp('Page.enable');
        const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(undefined); } }); });
        await tab.cdp('Page.navigate', { url });
        await loaded;
        await ev('T.ready()');
        const json = JSON.stringify;
        const move = async ({ x, y }) => { await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await ev('T.settle()'); };
        const hover = async (what) => move(await ev(`T.centre(${json(what)})`));
        const click = async (at) => {
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
          await ev('T.settle()');
        };
        const topOf = (what) => ev(`T.top(${json(what)})`);
        const near = async (what, was, msg) => { const now = await topOf(what); assert.ok(Math.abs(now - was) <= 1, `${msg}: ${was} → ${now}`); };
        const moved = async (what, was, msg) => { const now = await topOf(what); assert.ok(Math.abs(now - was) > 1, `${msg}: ${was} → ${now}`); };

        // t1's thread is drawn once beforehand, so opening it again below is a size change alone.
        await ev(`T.open('t1')`);
        await ev(`T.shut('t1')`);
        await ev(`T.open('t2')`);
        const line = { line: 'Board line 40' };
        // Reading line 40 of the open card, whose title is above the screen: a line added to its thread above it, its
        // title's growth and a card above the screen opening move nothing.
        await ev(`T.place(${json(line)}, 0)`);
        assert.ok(await topOf({ card: 't2' }) < 0, "the card's title is above the screen");
        let was = await topOf(line);
        await ev(`T.older(15)`);
        await near(line, was, 'a line added above');
        await ev(`T.grow('t2')`);
        await near(line, was, "the card's title grew");
        await ev(`T.ungrow()`);
        await ev(`T.open('t1')`);
        await near(line, was, 'a card above the screen opened');
        await ev(`T.shut('t1')`);
        // Growth by part of a pixel, many times over, doesn't add up to a creep.
        await ev(`T.creep('t1', 20)`);
        await near(line, was, 'twenty small changes above');
        await ev(`T.ungrow()`);
        // The same a few px into the line's own text, so that the next one down is the first whole one.
        await ev(`T.place(${json(line)}, -6)`);
        was = await topOf(line);
        await ev(`T.older(17)`);
        await near(line, was, 'a line added above, part way through one');
        // The line read leaves the thread: the next one down stays.
        await ev(`T.place(${json(line)}, 0)`);
        was = await topOf({ line: 'Board line 50' });
        await ev(`T.gone(40)`);
        await near({ line: 'Board line 50' }, was, 'the line after the one that left');
        await ev(`T.shut('t2')`);

        // The top card's lane folds: the next lane's title stays.
        await ev(`T.place(${json({ card: 'p2' })}, 0)`);
        was = await topOf({ lane: 'todo' });
        await ev(`T.fold('progress', false)`);
        await near({ lane: 'todo' }, was, 'the lane above folded');
        await ev(`T.fold('progress', true)`);

        // The top card leaves for another lane, above or below: the next one stays.
        for (const [id, next, to] of [['t20', 't21', 'progress'], ['t21', 't22', 'done']]) {
          await ev(`T.place(${json({ card: id })}, 0)`);
          was = await topOf({ card: next });
          await ev(`T.move('${id}', '${to}')`);
          await near({ card: next }, was, `the card after ${id}, which left for ${to}`);
        }

        // What the mouse is over isn't held: the top card is.
        await ev(`T.place(${json({ card: 't12' })}, 0)`);
        await hover({ card: 't17' });
        was = await topOf({ card: 't12' });
        const beneath = await topOf({ card: 't17' });
        await ev(`T.grow('t14')`);
        await near({ card: 't12' }, was, 'the top card');
        await moved({ card: 't17' }, beneath, 'the card under the mouse');
        await ev(`T.ungrow()`);

        // The box being typed in never moves, whatever is at the top.
        await ev(`T.place(${json({ card: 't0' })}, 0)`);
        await ev(`T.focusBox('t2')`);
        was = await topOf({ css: '.typing' });
        await ev(`T.grow('t1')`);
        await near({ css: '.typing' }, was, 'the box held as a card between it and the top grew');
        await ev(`T.ungrow()`);
        await ev(`T.blurBox()`);

        // A card bumped earlier is not followed as the board moves it later: the line at the top stays.
        await ev(`T.place(${json({ card: 't24' })}, 200)`);
        await click(await ev(`T.more('t24')`));
        await click(await ev('T.bump()'));
        await ev(`T.place(${json({ card: 't24' })}, 0)`);
        was = await topOf({ card: 't0' });
        await ev(`T.move('t24', 'progress')`);
        await near({ card: 't0' }, was, 'the card after the bumped one');

        // A Start tapped in the open t2 takes the Action needed line out of its row, above the thread: the line being
        // read in the thread stays, as the tap is drawn, refused and saved, wherever the card's title is.
        const still = async (what, from, msg) => { const now = await topOf(what); assert.ok(Math.abs(now - from) < 1, `${msg}: ${from} → ${now}`); };
        const first = { line: 'Board line 10' };
        const last = { line: 'Board line 50' };
        const box = { css: 'details.item[data-key="w/t2"] form[data-reply]' };
        await ev(`T.asks('t2')`);
        await ev(`T.open('t2')`);
        for (const [title, at, y, read] of /** @type {[string, object, number, object][]} */ ([
          ['above the screen', last, 0, last], ['above it, part way through a line', last, -6, last], ['above it, with the reply box alone below it', box, 0, box],
          ['on screen', { card: 't2' }, 60, first], ['cut by its top', { card: 't2' }, -10, first],
        ])) for (const how of ['refuse', 'take']) {
          await ev(`T.place(${json(at)}, ${y})`);
          was = await topOf(read);
          const row = await ev(`T.row('t2')`);
          await ev('T.holdSends()');
          await ev(`T.tap('t2', { intent: 'build' })`);
          const started = await ev(`T.row('t2')`);
          assert.deepEqual([row.asks, started.asks], [true, false], 'the Action needed line went');
          assert.notEqual(started.height, row.height, 'and the row changed height');
          await still(read, was, `title ${title}, tapped`);
          await ev(`T.answer('${how}', { staging: true, storedPhase: 'staging', action: null, next: null })`);
          await still(read, was, `title ${title}, ${how}`);
          await ev(`T.asks('t2')`);
          await still(read, was, `title ${title}, asked again after ${how}`);
        }

        // A Block goes through its sheet, whose close leaves the thread where it was too.
        const block = { css: 'details.item[data-key="w/t2"] [data-confirm="hold"]' };
        await ev(`T.place({ card: 't2' }, 60)`);
        was = await topOf(first);
        await ev('T.holdSends()');
        await click(await ev(`T.centre(${json(block)})`));
        await click(await ev('T.holdChip()'));
        await still(first, was, 'blocked from its sheet');
        await ev(`T.answer('refuse')`);
        await still(first, was, 'the Block refused');

        // A bump moves it up its lane, and a refusal back down, which the page follows as it is open, after a scroll too.
        await ev(`T.place(${json(last)}, 0)`);
        was = await topOf(last);
        await ev('T.holdSends()');
        await ev(`T.tap('t2', { kind: 'card-bump' })`);
        await still(last, was, 'the open task bumped');
        await ev(`T.place(${json(last)}, -6)`);
        was = await topOf(last);
        await ev(`T.answer('refuse')`);
        await still(last, was, 'its bump refused after a scroll');
        await ev(`T.shut('t2')`);

        // A closed task keeps its own top as it is bumped.
        await ev(`T.place({ card: 't15' }, 300)`);
        was = await topOf({ card: 't15' });
        await click(await ev(`T.more('t15')`));
        await click(await ev('T.bump()'));
        await still({ card: 't15' }, was, 'bumped');
      } finally { await tab.close(); }
    });
  });
}
