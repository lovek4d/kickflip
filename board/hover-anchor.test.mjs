// docs/adr/2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md
// With a mouse, what the cursor is over holds its place through a size change: a thread line, else the card, else the
// lane's title. The real board scripts in headless Chrome at phone and desktop widths, over a stub server, with real
// mouse moves.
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
  const board = () => ({ title: 'A', generatedAt: '2026-10-30T10:00:00.000Z',
    items: Object.entries(lanes).map(([id, lane]) => ({ ...card(id, lane), ...(bumped.has(id) ? { bumpedAt: '2026-10-30T09:00:00.000Z' } : {}) })).sort((a, b) => Number(!a.bumpedAt) - Number(!b.bumpedAt)),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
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
  const send = async (kind, { key }) => {
    if (kind === 'card-bump') bumped.add(key.slice(2));
    return { board: board() };
  };
  Object.assign(window, {
    ClaudeSite: { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send, events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) },
    BoardAttach: { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} },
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
  BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true }).mount();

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
    async ungrow() { root.querySelectorAll('.grown').forEach((n) => n.remove()); await settle(); },
    async fold(id, open) { lane(id).open = open; await settle(); },
    // The thread gets a line older than the second one, so it lands above the lines after it.
    async older(s) { thread = [...thread, line(s)].sort((a, b) => a.ts.localeCompare(b.ts)); signal(); await drawn(() => lineAt(`Board line ${s}`)); },
    async move(id, to) { lanes[id] = to; signal(); await drawn(() => el(id).closest('details.lane').getAttribute('data-lane') === to); },
    async focusBox(into) {
      const box = el(into).querySelector('summary').appendChild(document.createElement('textarea'));
      box.className = 'typing';
      box.focus({ preventScroll: true });
      if (!document.hasFocus()) box.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await settle();
    },
    async blurBox() { const box = root.querySelector('.typing'); /** @type {HTMLElement} */ (box).blur(); box.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); box.remove(); await settle(); },
    more: (id) => { const r = el(id).querySelector('button[data-card-menu]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    bump: () => { const r = root.querySelector('#cardMenu button[data-card-bump]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    async leave() { document.documentElement.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' })); await settle(); },
    async touch({ x, y }) { document.elementFromPoint(x, y).dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y })); await settle(); },
    async sheet() {
      const d = document.body.appendChild(document.createElement('dialog'));
      d.style.cssText = 'width:100vw;height:100vh;max-width:none;max-height:none';
      d.showModal();
      await settle();
    },
    async closeSheet() { document.querySelector('dialog[open]').remove(); await settle(); },
    // → the pane's centre, where the board has one beside it.
    pane() { const r = main().getBoundingClientRect(); return { x: (r.right + innerWidth) / 2, y: innerHeight / 2 }; },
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
  test(`at ${width}px with a mouse, what the cursor is over stays put as things above it change size`, { skip: !chromeInstalled }, async () => {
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
        // t0 is the topmost card, so the hovered line is well below it.
        await ev(`T.place(${json({ card: 't0' })}, 0)`);

        // A card above the cursor opens: the hovered line holds, not the topmost card.
        await hover(line);
        let was = await topOf(line);
        await ev(`T.open('t1')`);
        await near(line, was, 'a card above opened');
        await ev(`T.shut('t1')`);

        // The open card's thread grows above the hovered line, in a repaint.
        await hover(line);
        was = await topOf(line);
        await ev(`T.older(15)`);
        await near(line, was, 'the thread grew above the line');

        // A lane above, holding the topmost card, folds.
        await ev(`T.place(${json({ card: 'p2' })}, 0)`);
        await hover(line);
        was = await topOf(line);
        await ev(`T.fold('progress', false)`);
        await near(line, was, 'a lane above folded');
        await ev(`T.fold('progress', true)`);

        // Off the cards, a lane's title holds.
        await ev(`T.place(${json({ lane: 'todo' })}, 300)`);
        await hover({ lane: 'todo' });
        was = await topOf({ lane: 'todo' });
        await ev(`T.fold('progress', false)`);
        await near({ lane: 'todo' }, was, 'the hovered lane title held');
        await ev(`T.fold('progress', true)`);

        // A hovered card that changes lane isn't followed: the next in order holds.
        await ev(`T.place(${json({ card: 't20' })}, 0)`);
        await hover({ card: 't22' });
        was = await topOf({ card: 't20' });
        const hovered = await topOf({ card: 't22' });
        await ev(`T.move('t22', 'progress')`);
        await near({ card: 't20' }, was, 'the topmost card held');
        await moved({ card: 't22' }, hovered, 'the hovered card was not followed');

        // Back to the open card: a text box being typed in wins over the cursor.
        await ev(`T.place(${json({ card: 't0' })}, 0)`);
        await ev(`T.focusBox('t1')`);
        await hover(line);
        was = await topOf({ css: '.typing' });
        const under = await topOf(line);
        await ev(`T.grow('t0')`);
        await near({ css: '.typing' }, was, 'the box held');
        await ev(`T.ungrow()`);
        await ev(`T.grow('t2')`);
        await near({ css: '.typing' }, was, 'the box held as the line moved');
        await moved(line, under, 'the line was not the anchor');
        await ev(`T.ungrow()`);
        await ev(`T.blurBox()`);

        // A card bumped earlier is not followed as the board moves it later: the one under the cursor stays.
        await ev(`T.place(${json({ card: 't24' })}, 200)`);
        await click(await ev(`T.more('t24')`));
        await click(await ev('T.bump()'));
        // It is first in Todo now, with t0 and t1 under it.
        await ev(`T.place(${json({ card: 't24' })}, 200)`);
        await hover({ card: 't1' });
        was = await topOf({ card: 't1' });
        const bumped = await topOf({ card: 't24' });
        await ev(`T.move('t24', 'progress')`);
        await near({ card: 't1' }, was, 'the hovered card held as the bumped one moved');
        await moved({ card: 't24' }, bumped, 'the bumped card was not followed');

        // With the cursor off the board, over a sheet or out of the window, the topmost card holds; so for a touch.
        const fallsBack = async (name, leave) => {
          await ev(`T.place(${json({ card: 't12' })}, 0)`);
          await hover({ card: 't17' });
          await leave();
          const topmost = await topOf({ card: 't12' });
          const beneath = await topOf({ card: 't17' });
          await ev(`T.grow('t14')`);
          await near({ card: 't12' }, topmost, `${name}: the topmost card held`);
          await moved({ card: 't17' }, beneath, `${name}: the hovered card was let go`);
          await ev(`T.ungrow()`);
        };
        await fallsBack('out of the window', () => ev('T.leave()'));
        await fallsBack('over a sheet', async () => { const at = await ev(`T.centre(${json({ card: 't17' })})`); await ev('T.sheet()'); await move({ x: at.x + 1, y: at.y }); });
        await ev('T.closeSheet()');
        if (width >= 900) await fallsBack('over the pane', async () => move(await ev('T.pane()')));
        await fallsBack('after a touch', async () => ev(`T.touch(${await ev(`T.centre(${json({ card: 't17' })})`).then(json)})`));
      } finally { await tab.close(); }
    });
  });
}
