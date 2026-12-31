// docs/adr/2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md
// The real board scripts and stylesheet in headless Chrome, at phone and desktop widths, over a stub server: the topmost
// card on screen keeps its place within 1px through an image loading above it, a card above it collapsing and a card
// below it changing lane, and the page follows a card filling the screen when it moves lanes but stays put for a smaller one.
// Each scenario's board reads its stream as open (streaming), as a live board does, so it loads only when the test
// signals it: with the stream down, the page's 15 s down-check reloads the board on its own, and that repaint, landing
// between a script scroll and its scroll event, scrolls the page back to the pinned card's place before the scroll.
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

// Runs in the page: mounts board-a over a stub server, plays each case and reports the anchored card's screen top
// before and after it.
function scenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [] });
  const ids = Array.from({ length: 40 }, (_, i) => `t${i}`);
  const lanes = Object.fromEntries([['r0', 'review'], ['r1', 'review'], ['p0', 'progress'], ['p1', 'progress'], ...ids.map((id) => [id, 'todo'])]);
  const board = () => ({ title: 'A', generatedAt: '2026-10-30T10:00:00.000Z', items: Object.entries(lanes).map(([id, lane]) => card(id, lane)),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url) => {
    const p = new URL(url, location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  window.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  window.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };

  // Room below the board, so any card can scroll to the top of the screen.
  document.body.style.paddingBottom = '3000px';
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = BoardView.markup({ title: 'A' });
  root.querySelector('.split > main').style.paddingBottom = '3000px';
  let signal = null;
  BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true }).mount();

  const el = (id) => root.querySelector(`details.item[data-key="w/${id}"]`);
  const top = (id) => el(id).getBoundingClientRect().top;
  const laneOf = (id) => el(id)?.closest('details.lane')?.dataset.lane;
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  // Two frames: the first runs the scroll events, then layout, then the ResizeObservers, and the second what those did.
  const settle = async () => { await frame(); await frame(); };
  // Waits frame by frame for ok, as the board draws what the stub server answered, then settles.
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  // The topmost card on screen, as the board picks it: the first in page order with any part on screen.
  const screen = () => ({ top: innerWidth >= 900 ? root.querySelector('.split > main').getBoundingClientRect().top : 0, bottom: innerHeight });
  const topmost = () => [...root.querySelectorAll('details.item')].find((d) => { const r = d.getBoundingClientRect(); return r.bottom > Math.max(r.top, screen().top) && r.top < screen().bottom; }).dataset.key.slice(2);
  // Scrolls card id to just past the top of the screen, as the owner would, so the card above, whose border it may
  // share, is off it, and lets the board take its anchor. → the topmost card on screen then, and its top.
  const scrollTo = async (id) => { (innerWidth >= 900 ? root.querySelector('.split > main') : window).scrollBy(0, top(id) - screen().top + 2); await settle(); return [topmost(), top(topmost())]; };
  // Loads a 200px image into host and waits on its load event, never on time, as the stub server answers /tall.svg only
  // once asked. → the image and its height at the load, before the board's next draw could replace the card it is in.
  const grow = async (host) => {
    const img = new Image();
    const loaded = new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('the image failed to load')); });
    img.src = '/tall.svg';
    host.append(img);
    await loaded;
    await img.decode();
    return [img, img.getBoundingClientRect().height];
  };
  const out = {};
  const report = (name, id, before, extra = {}) => { out[name] = { id, before, after: top(id), ...extra }; };

  (async () => {
    await drawn(() => el('t39'));
    // A 200px image loads in the card just above the topmost one.
    let [id, before] = await scrollTo('t20');
    const [, grew] = await grow(el('t19').querySelector('summary'));
    await settle();
    report('image', id, before, { grew });

    // The card just above the topmost one, open, collapses.
    const above = el('t24');
    above.open = true;
    // Drawn whole first: a script's scroll in the frame it grows in is undone, as the page holds the card from before it.
    await drawn(() => above.querySelector('form[data-reply] textarea'));
    [id, before] = await scrollTo('t25');
    const tall = above.getBoundingClientRect().height;
    above.open = false;
    await settle();
    report('collapse', id, before, { shrank: tall - above.getBoundingClientRect().height });

    // The card just below the topmost one moves to In Review, above it on the page.
    [id, before] = await scrollTo('t30');
    lanes.t31 = 'review';
    signal();
    await drawn(() => laneOf('t31') === 'review');
    report('lane', id, before, { lane: laneOf('t31') });

    // A text box in the card below the topmost one takes focus, then an image loads in the card between them: the box
    // keeps its place, not the topmost card.
    [id, before] = await scrollTo('t10');
    const box = el('t12').querySelector('summary').appendChild(document.createElement('textarea'));
    box.focus({ preventScroll: true });
    // A page without the window's focus, as in headless Chrome, sends no focusin for it.
    if (!document.hasFocus()) box.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await settle();
    const boxBefore = box.getBoundingClientRect().top;
    const [, grew2] = await grow(el('t11').querySelector('summary'));
    await settle();
    out.field = { grew: grew2, before: boxBefore, after: box.getBoundingClientRect().top };
    box.remove();
    await settle();

    // A card with its reply box focused moves to In Review. The box is blurred, as a phone does when its keyboard closes,
    // and the page resizes under it: the box keeps its place, not the topmost card on screen.
    const open = el('t35');
    open.open = true;
    await drawn(() => open.querySelector('form[data-reply] textarea'));
    await scrollTo('t35');
    const reply = open.querySelector('form[data-reply] textarea');
    reply.focus({ preventScroll: true });
    if (!document.hasFocus()) reply.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await settle();
    const boxWas = reply.getBoundingClientRect().top;
    lanes.t35 = 'review';
    signal();
    await drawn(() => laneOf('t35') === 'review');
    const boxNow = () => el('t35').querySelector('form[data-reply] textarea');
    const placed = boxNow().getBoundingClientRect().top;
    boxNow().blur();
    boxNow().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
    const [img3, grew3] = await grow(el('t35').querySelector('summary'));
    await settle();
    out.blurred = { was: boxWas, grew: grew3, before: placed, after: boxNow().getBoundingClientRect().top };
    img3.remove();
    open.open = false;
    await settle();

    // A card that is not the whole screen is the only one on screen and moves to In Review: the page stays where it is.
    document.head.append(Object.assign(document.createElement('style'), { textContent: 'details.item { margin-bottom: 1200px; }' }));
    await settle();
    [id, before] = await scrollTo('t34');
    const scrollWas = (innerWidth >= 900 ? root.querySelector('.split > main').scrollTop : scrollY);
    lanes[id] = 'review';
    signal();
    await drawn(() => laneOf(id) === 'review');
    out.small = { was: scrollWas, now: (innerWidth >= 900 ? root.querySelector('.split > main').scrollTop : scrollY) };

    // A card that fills the whole screen moves to In Review: the page follows it, so the screen looks the same.
    document.head.append(Object.assign(document.createElement('style'), { textContent: 'details.item { min-height: 150vh; }' }));
    await settle();
    [id, before] = await scrollTo('t35');
    const r0 = el(id).getBoundingClientRect();
    const fills = r0.top <= screen().top && r0.bottom >= screen().bottom;
    lanes[id] = 'review';
    signal();
    await drawn(() => laneOf(id) === 'review');
    report('follow', id, before, { fills, lane: laneOf(id), r0: [r0.top, r0.bottom, screen().top, screen().bottom] });
  })().catch((e) => { out.error = String(e?.stack || e); }).finally(() => {
    const probe = document.createElement('pre');
    probe.id = 'probe';
    probe.textContent = JSON.stringify(out);
    document.body.append(probe);
  });
}

// The board's page running script, a function's source. A script that throws reports at once, rather than leaving the
// probe to time out.
const pageOf = (script) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css">
<script>addEventListener('error', (e) => { if (!document.getElementById('probe')) document.documentElement.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify({ error: e.message + ' at ' + e.filename + ':' + e.lineno }) })); });</script>
</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${script})()</script></body></html>`;

// Serves the page running script, board/public under /app/, and a 200px-tall image, which the page asks for only once
// the board has taken its anchor.
async function serve(script, run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/page.html') return res.setHeader('content-type', 'text/html').end(pageOf(script));
    if (p === '/tall.svg') return res.setHeader('content-type', 'image/svg+xml').end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="200"></svg>');
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, ok));
  try { return await run(`http://localhost:${server.address().port}/page.html`); } finally { server.close(); }
}

for (const width of [390, 1280]) {
  test(`at ${width}px the topmost card on screen holds within 1px through an image loading and a card collapsing above it and a lane change below it, and the page follows the only card on screen as it moves`, { skip: !chromeInstalled }, async () => {
    const got = await serve(scenario, (url) => chrome.probe(url, width));
    assert.equal(got.error, undefined, got.error);
    const held = (name, id) => {
      assert.equal(got[name].id, id, `${name}: the topmost card on screen`);
      assert.ok(Math.abs(got[name].after - got[name].before) <= 1, `${name}: ${id} moved from ${got[name].before} to ${got[name].after}`);
    };
    assert.equal(got.image.grew, 200, 'the image loaded at its height');
    held('image', 't20');
    assert.ok(got.collapse.shrank > 0, 'the card above collapsed');
    held('collapse', 't25');
    assert.equal(got.lane.lane, 'review', 'the card below moved to In Review');
    held('lane', 't30');
    assert.equal(got.small.now, got.small.was, 'a card short of the screen leaves the page where it was');
    assert.deepEqual([got.follow.fills, got.follow.lane], [true, 'review'], `a card filling the screen ${got.follow.r0}, moved to In Review`);
    held('follow', 't35');
    assert.ok(Math.abs(got.blurred.before - got.blurred.was) <= 1, `the box moved with its card from ${got.blurred.was} to ${got.blurred.before}`);
    assert.equal(got.blurred.grew, 200, 'the image loaded at its height');
    assert.ok(Math.abs(got.blurred.after - got.blurred.before) <= 1, `the blurred box moved from ${got.blurred.before} to ${got.blurred.after}`);
    assert.equal(got.field.grew, 200, 'the image loaded at its height');
    assert.ok(Math.abs(got.field.after - got.field.before) <= 1, `the focused box moved from ${got.field.before} to ${got.field.after}`);
  });
}

// docs/adr/2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md
// A card link the owner taps lands its card's title row at the top of the screen, on screen already or not, the last
// card on the page and a New task's row included, and the card stays put while the card above it grows, open or closed.
// An old link ending &reply lands the same, with no text box focused. A link to a Done card the archive holds opens it in
// Done without moving Show more's cursor; a key nobody holds shows a notice. Runs in the page: mounts board-a over a
// stub server, with no room added to the page but the board's own, and leaves T, the steps the test drives with real
// clicks.
function linkScenario() {
  const card = (id, lane, sortAt) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id} with a title long enough to wrap on a phone`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [], sortAt });
  const fresh = { ...card('n1', 'todo'), isNew: true, created: '2026-10-30T09:00:00.000Z', ask: { eventId: 'n1', askedAt: '2026-10-30T09:00:00.000Z', since: '2026-10-30T09:00:00.000Z', state: 'waiting', text: 'A new task', canEdit: true } };
  const items = [fresh, ...Array.from({ length: 40 }, (_, i) => card(`t${i}`, 'todo')), ...Array.from({ length: 25 }, (_, i) => card(`d${i}`, 'done', `2026-10-${String(30 - i).padStart(2, '0')}T00:00:00Z`))];
  const board = { title: 'A', generatedAt: '2026-10-30T10:00:00.000Z', items, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 300 };
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  // Every GET /api/done, its query. The archive holds a0…a298 and, oldest, gone1, and pages them 100 at a time
  // past the before= cursor.
  const doneAsks = [];
  const archive = [...Array.from({ length: 299 }, (_, i) => card(`a${i}`, 'done', new Date(Date.UTC(2026, 8, 1) - i * 60000).toISOString())), card('gone1', 'done', '2025-01-01T00:00:00.000Z')];
  window.fetch = async (url) => {
    const u = new URL(url, location.href);
    if (u.pathname.endsWith('/api/board')) return json(board);
    if (u.pathname.endsWith('/api/thread')) return json([]);
    if (u.pathname.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    if (u.pathname.endsWith('/api/done')) {
      doneAsks.push(u.search);
      const key = u.searchParams.get('key');
      if (key) return json({ cards: archive.filter((c) => c.key === key), left: 0 });
      const before = u.searchParams.get('before');
      const older = archive.filter((c) => !before || `${c.sortAt}|${c.key}` < before);
      return json({ cards: older.slice(0, 100), left: Math.max(0, older.length - 100) });
    }
    return json({});
  };
  window.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  window.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = BoardView.markup({ title: 'A' });
  BoardView.create(root, '/board-a', { signal: () => () => {}, streaming: () => true }).mount();
  // The links the owner taps, pinned to the screen's bottom inside the board.
  const bar = root.appendChild(document.createElement('div'));
  bar.style.cssText = 'position:fixed;left:0;bottom:0;z-index:50;background:#fff';

  const desk = () => innerWidth >= 900;
  const scroller = () => (desk() ? root.querySelector('.split > main') : window);
  const scrollNow = () => (desk() ? scroller().scrollTop : scrollY);
  const screenTop = () => (desk() ? root.querySelector('.split > main').getBoundingClientRect().top : 0);
  const el = (id) => root.querySelector(`details.item[data-key="w/${id}"]`);
  const titleTop = (id) => Math.round(el(id).querySelector('summary').getBoundingClientRect().top - screenTop());
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async (n = 2) => { for (let i = 0; i < n; i++) await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  window.T = {
    ready: () => drawn(() => el('t39')),
    // Puts a link to card id, its hash ending in suffix, in the bar, opens card `open` first and scrolls card `at` to `y`
    // px below the screen's top. → the link's centre, for a real click.
    async setup({ to, open, at, y, suffix = '' }) {
      bar.innerHTML = `<a href="#selectedCard=${encodeURIComponent(`w/${to}`)}${suffix}" style="display:inline-block;padding:8px">Link ${to}</a>`;
      if (open) { el(open).open = true; await drawn(() => el(open).querySelector('.detail')); }
      if (at) scroller().scrollBy(0, el(at).getBoundingClientRect().top - screenTop() - y);
      await settle();
      const r = bar.firstChild.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    // Waits for card id's title on screen, → where it sits and the page's scroll.
    async landed(id) {
      await drawn(() => el(id)?.open && el(id).querySelector('summary').getBoundingClientRect().height > 0);
      return { top: titleTop(id), scroll: scrollNow(), lane: el(id).closest('details.lane')?.dataset.lane };
    },
    scrollNow,
    // How far the board can still scroll.
    room: () => { const box = desk() ? root.querySelector('.split > main') : document.documentElement; return box.scrollHeight - box.clientHeight - scrollNow(); },
    // The last card shown on the page.
    last: () => [...root.querySelectorAll('details.item')].filter((d) => d.getBoundingClientRect().height > 0).at(-1).dataset.key.slice(2),
    // Where New task id's row sits below the screen's top, once it is tinted.
    async row(id) {
      const row = () => root.querySelector(`#newStrip .new-entry[data-key="w/${id}"]`);
      await drawn(() => row()?.classList.contains('tint'));
      return Math.round(row().getBoundingClientRect().top - screenTop());
    },
    // Whether a text box has the focus, and the address, once card id's reply box is drawn.
    async focused(id) {
      await drawn(() => el(id).querySelector('form[data-reply] textarea'));
      return { box: document.activeElement.matches('textarea, input'), hash: location.hash };
    },
    // The card just above id grows by 300px, in its body when open, else in its title row. → id's title top before and after.
    async growAbove(id) {
      const shown = [...root.querySelectorAll('details.item')].filter((d) => d.getBoundingClientRect().height > 0);
      const above = shown[shown.indexOf(el(id)) - 1];
      const before = titleTop(id);
      const block = document.createElement('div');
      block.style.height = '300px';
      (above.open ? above.querySelector('.detail') : above.querySelector('summary')).append(block);
      await settle();
      return { above: above.dataset.key, open: above.open, before, after: titleTop(id) };
    },
    // Done's count, the GET /api/done queries made and the dialog showing, if any.
    async archive() {
      await settle();
      return { count: root.querySelector('details.lane[data-lane="done"] .count')?.textContent, asks: doneAsks, hash: location.hash,
        dialog: document.querySelector('dialog[open]')?.textContent.trim() || null };
    },
    // Resolves once Done has asked for a page of its archive.
    paged: () => drawn(() => doneAsks.some((q) => !q.includes('key='))),
    noticed: () => drawn(() => document.querySelector('dialog[open]')),
  };
}

for (const width of [390, 1280]) {
  test(`at ${width}px a tapped card link lands its card and holds it through growth above, and opens an archived card in Done or says it is gone`, { skip: !chromeInstalled }, async () => {
    await serve(linkScenario, async (url) => {
      const tab = await openTab(chrome.port);
      try {
        const ev = async (expr) => {
          const r = await tab.cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
          return r.result.value;
        };
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await tab.cdp('Page.enable');
        // The page's scripts run before its load event, so T is there once it fires.
        const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(); } }); });
        await tab.cdp('Page.navigate', { url });
        await loaded;
        await ev('T.ready()');
        const tap = async (c) => {
          const { x, y } = await ev(`T.setup(${JSON.stringify(c)})`);
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        };
        // Below, with the card above it closed; then with the card above it open.
        for (const c of [{ to: 't30', at: 't3', y: 40 }, { to: 't20', open: 't19', at: 't2', y: 40 }]) {
          await tap(c);
          const landed = await ev(`T.landed('${c.to}')`);
          assert.ok(landed.top >= 0 && landed.top <= 40, `${c.to} landed ${landed.top}px below the screen's top`);
          const grew = await ev(`T.growAbove('${c.to}')`);
          assert.equal(grew.open, Boolean(c.open), `the card above ${c.to} is ${c.open ? 'open' : 'closed'}`);
          assert.ok(Math.abs(grew.after - grew.before) <= 1, `${c.to} moved from ${grew.before} to ${grew.after} as ${grew.above} grew`);
        }
        const atTop = (top, what) => assert.ok(top >= 0 && top <= 40, `${what} landed ${top}px below the screen's top`);
        // Already on screen: it goes to the top all the same, and holds as the card above it grows.
        await tap({ to: 't15', at: 't15', y: 400 });
        atTop((await ev(`T.landed('t15')`)).top, 't15, on screen,');
        const held = await ev(`T.growAbove('t15')`);
        assert.ok(Math.abs(held.after - held.before) <= 1, `t15 moved from ${held.before} to ${held.after} as ${held.above} grew`);
        // A card near the end of the page lands as high as the page goes: at the top, or with the page at its end.
        const asHigh = async (top, what) => assert.ok((top >= 0 && top <= 40) || (await ev('T.room()')) <= 1, `${what} landed ${top}px below the screen's top with the page able to scroll on`);
        const last = await ev('T.last()');
        await tap({ to: last });
        await asHigh((await ev(`T.landed('${last}')`)).top, `${last}, the last card,`);
        // A New task's row comes to the top too.
        await tap({ to: 'n1' });
        atTop(await ev(`T.row('n1')`), "n1's New row");
        // An old link ending &reply lands at the title, with no text box focused.
        await tap({ to: 't25', suffix: '&reply' });
        atTop((await ev(`T.landed('t25')`)).top, 't25, by a &reply link,');
        assert.deepEqual(await ev(`T.focused('t25')`), { box: false, hash: '#selectedCard=w%2Ft25' });
        // An archived card opens in Done, which keeps its count and pages Show more from its newest card.
        const countBefore = (await ev('T.archive()')).count;
        await tap({ to: 'gone1' });
        const gone = await ev(`T.landed('gone1')`);
        assert.equal(gone.lane, 'done', 'the archived card opens in Done');
        await asHigh(gone.top, 'gone1');
        await ev('T.paged()');
        const archive = await ev('T.archive()');
        assert.deepEqual([countBefore, archive.count], ['325', '325'], "Done's count stays the board's and the archive's cards");
        assert.ok(archive.asks.includes('?key=w%2Fgone1'), `the card came by its exact key: ${archive.asks}`);
        const pages = archive.asks.filter((q) => !q.includes('key='));
        assert.equal(pages[0], '', `Show more's first page starts at the archive's newest: ${pages}`);
        // The last card with Done open.
        const lastDone = await ev('T.last()');
        await tap({ to: lastDone });
        await asHigh((await ev(`T.landed('${lastDone}')`)).top, `${lastDone}, the last card with Done open,`);
        // A key nothing holds shows a notice and leaves the address.
        await tap({ to: 'nope' });
        await ev('T.noticed()');
        const none = await ev('T.archive()');
        assert.match(none.dialog || '', /T-nope|w\/nope/, 'a notice names the missing task');
        assert.equal(none.hash, '', 'the address drops it');
      } finally { await tab.close(); }
    });
  });
}

// The address names a card before the first load: the saved copy lands it, and the first load, held until release, runs
// the same link again, which moves a page the owner has scrolled since nowhere. Runs in the page: mounts board-a over a
// saved copy and a stub server and leaves T.
function loadScenario() {
  const card = (id) => ({ key: `w/${id}`, id, kind: 'work', lane: 'todo', title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [] });
  const boardOf = (generatedAt, ids) => ({ title: 'A', generatedAt, items: ids.map(card), files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const ids = Array.from({ length: 40 }, (_, i) => `t${i}`);
  const saved = { board: boardOf('2026-10-30T10:00:00.000Z', ids), threads: {}, notes: {}, prototypes: {}, owes: [], savedAt: '2026-10-30T10:00:00.000Z' };
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  /** @type {() => void} */
  let release;
  const held = new Promise((ok) => { release = () => ok(undefined); });
  window.fetch = async (url) => {
    const p = new URL(String(url), location.href).pathname;
    if (p.endsWith('/api/board')) { await held; return json(boardOf('2026-10-30T10:05:00.000Z', ['added', ...ids])); }
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  Object.assign(window, {
    ClaudeSite: { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) },
    BoardAttach: { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} },
  });
  window['BoardUI'].boardCopy = async () => saved;
  const BoardView = window['BoardView'];
  history.replaceState(null, '', '#selectedCard=w%2Ft20');
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = BoardView.markup({ title: 'A' });
  BoardView.create(root, '/board-a', { signal: () => () => {}, streaming: () => true }).mount();

  const desk = () => innerWidth >= 900;
  const main = () => /** @type {HTMLElement} */ (root.querySelector('.split > main'));
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  /** @type {() => Promise<void>} */
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async (n = 2) => { for (let i = 0; i < n; i++) await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  window['T'] = {
    ready: () => drawn(() => el('t20')?.open),
    top: () => Math.round(el('t20').querySelector('summary').getBoundingClientRect().top - (desk() ? main().getBoundingClientRect().top : 0)),
    scrollNow: () => (desk() ? main().scrollTop : scrollY),
    settle,
    async live() { release(); await drawn(() => el('added')); },
  };
}

for (const width of [390, 1280]) {
  test(`at ${width}px a link on load lands on the saved copy, and the first load keeps it there, or leaves the page where the owner scrolled since`, { skip: !chromeInstalled }, async () => {
    await serve(loadScenario, async (url) => {
      for (const scrolls of [false, true]) {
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
          const top = await ev('T.top()');
          assert.ok(top >= 0 && top <= 40, `the copy landed t20 ${top}px below the screen's top`);
          const landed = await ev('T.scrollNow()');
          if (scrolls) {
            // Over the board's column, left of the pane on desktop.
            await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 450, deltaX: 0, deltaY: 300 });
            for (let i = 0; i < 50 && (await ev('T.scrollNow()')) === landed; i++) await ev('T.settle(1)');
            await ev('T.settle(20)');
          }
          const was = await ev('T.top()');
          await ev('T.live()');
          const now = await ev('T.top()');
          assert.ok(Math.abs(now - was) <= 1, `${scrolls ? 'the scrolled page' : 'the landed card'} moved from ${was} to ${now} at the first load`);
          if (scrolls) assert.ok(was < top - 100, `the wheel scrolled: ${top} → ${was}`);
        } finally { await tab.close(); }
      }
    });
  });
}

// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
// A card the owner bumps is followed as the tap moves it and not later, one marked done is not, and a focused reply box is, into Done too. Runs in the page: mounts board-a over a stub server and leaves T, the steps the test drives with real clicks, wheels and typing.
function followScenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [], bumpable: true, holdable: true, finishable: true });
  const ids = Array.from({ length: 40 }, (_, i) => `t${i}`);
  const all = [['r0', 'review'], ['p0', 'progress'], ...ids.map((id) => [id, 'todo'])];
  const lanes = Object.fromEntries(all);
  const bumped = new Set();
  const forced = new Set();
  const board = () => ({ title: 'A', generatedAt: '2026-10-30T10:00:00.000Z',
    items: all.map(([id], order) => ({ ...card(id, lanes[id]), order, ...(bumped.has(id) ? { bumpedAt: '2026-10-30T09:00:00.000Z' } : {}), ...(forced.has(id) ? { forcedAt: '2026-10-30T09:00:00.000Z' } : {}) })).sort(window['BoardUI'].laneOrder),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url) => {
    const p = new URL(String(url), location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    return json({});
  };
  const send = async (kind, { key }) => {
    if (kind === 'card-done') lanes[key.slice(2)] = 'done';
    if (kind === 'card-bump') bumped.add(key.slice(2));
    if (kind === 'card-unbump') bumped.delete(key.slice(2));
    if (kind === 'card-force') forced.add(key.slice(2));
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
  main().style.paddingBottom = '3000px';
  let signal = null;
  BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; }, streaming: () => true }).mount();

  const desk = () => innerWidth >= 900;
  const scroller = () => (desk() ? main() : window);
  const scrollNow = () => (desk() ? main().scrollTop : scrollY);
  const screen = () => ({ top: desk() ? main().getBoundingClientRect().top : 0, bottom: innerHeight });
  const el = (id) => /** @type {HTMLDetailsElement} */ (root.querySelector(`details.item[data-key="w/${id}"]`));
  const top = (id) => el(id).getBoundingClientRect().top;
  const laneOf = (id) => el(id)?.closest('details.lane')?.getAttribute('data-lane');
  /** @type {() => Promise<void>} */
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async (n = 2) => { for (let i = 0; i < n; i++) await frame(); };
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); await settle(); };
  const centre = (node) => { const r = node.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  // The topmost card on screen but `not`, as the board picks it.
  const topmost = (not) => [...root.querySelectorAll('details.item')].map((d) => /** @type {HTMLElement} */ (d)).find((d) => { const r = d.getBoundingClientRect(); return d.dataset.key !== `w/${not}` && r.bottom > Math.max(r.top, screen().top) && r.top < screen().bottom; }).dataset.key.slice(2);
  window['T'] = {
    ready: () => drawn(() => el('t39')),
    // Scrolls card id to y px below the screen's top, as a script does, with no press or wheel.
    async place(id, y) { scroller().scrollBy(0, top(id) - screen().top - y); await settle(); },
    // → the centre of card id's "…", of the open menu's Bump and its Force run, of its title row, of its Done, of its reply box. yes taps the confirm's OK, moving no mouse.
    more: (id) => centre(el(id).querySelector('button[data-card-menu]')),
    bump: () => centre(root.querySelector('#cardMenu button[data-card-bump]')),
    force: () => centre(root.querySelector('#cardMenu button[data-card-force]')),
    firstTodo: () => /** @type {HTMLElement} */ (root.querySelector('details.lane[data-lane="todo"] details.item')).dataset.key.slice(2),
    title: (id) => centre(el(id).querySelector('summary')),
    async done(id) { await drawn(() => el(id).querySelector('button[data-confirm="finish"]')); return centre(el(id).querySelector('button[data-confirm="finish"]')); },
    async yes() { const ok = () => /** @type {HTMLElement} */ (document.querySelector('dialog[open] [data-confirm-yes]')); await drawn(ok); ok().click(); await settle(); },
    async box(id) { await drawn(() => el(id).querySelector('form[data-reply] textarea')); return centre(el(id).querySelector('form[data-reply] textarea')); },
    settle,
    scrollNow,
    // The card at x, y.
    under: (x, y) => /** @type {HTMLElement} */ (document.elementFromPoint(x, y).closest('details.item')).dataset.key.slice(2),
    // Card id's top and the topmost other card on screen, with its top.
    where(id) { const other = topmost(id); return { top: top(id), other, otherTop: top(other) }; },
    top,
    // Moves each [id, lane] at once as the board's next load. → each card's lane then.
    async move(pairs) {
      for (const [id, lane] of pairs) lanes[id] = lane;
      signal();
      await drawn(() => pairs.every(([id, lane]) => laneOf(id) === lane));
      return pairs.map(([id]) => laneOf(id));
    },
    // The focused field: whether it is card id's reply box, its text, its selection and its top.
    focus(id) {
      const a = /** @type {HTMLTextAreaElement} */ (document.activeElement);
      return { box: a === el(id)?.querySelector('form[data-reply] textarea'), value: a?.value, sel: [a?.selectionStart, a?.selectionEnd], top: a?.getBoundingClientRect().top };
    },
    // Opens In Progress from the pane glance's lane line, which scrolls the board to the lane, and signals a repaint in
    // the same task, before the scroll's own event. → the page's scroll before, just after the jump and after the repaint.
    async jump() {
      const link = root.appendChild(Object.assign(document.createElement('button'), { hidden: true }));
      link.dataset.glanceLane = 'progress';
      const before = scrollNow();
      link.click();
      const jumped = scrollNow();
      signal();
      await settle(20);
      link.remove();
      return { before, jumped, after: scrollNow() };
    },
  };
}

for (const width of [390, 1280]) {
  test(`at ${width}px the page follows a card the owner just tapped Bump on as the tap moves it and not later, doesn't follow one tapped Done, and a focused reply box follows its card into Done`, { skip: !chromeInstalled }, async () => {
    await serve(followScenario, async (url) => {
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
        const click = async (expr) => {
          const { x, y } = await ev(expr);
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
          await ev('T.settle()');
        };
        const bump = async (id) => { await click(`T.more('${id}')`); await click('T.bump()'); };
        const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1, `${what}: ${a} → ${b}`);

        // Bump: the card goes up its lane and stays where it was on screen. The board moving it later isn't followed, and
        // the page stays with the card under the mouse.
        await ev(`T.place('t10', 100)`);
        const bumpedWas = await ev(`T.top('t10')`);
        await bump('t10');
        near(bumpedWas, await ev(`T.top('t10')`), 'the bumped card stays where it was');
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 150, y: 600 });
        await ev('T.settle()');
        const beneath = await ev('T.under(150, 600)');
        const beneathWas = await ev(`T.top('${beneath}')`);
        let was;
        assert.deepEqual(await ev(`T.move([['t10', 'progress']])`), ['progress']);
        near(beneathWas, await ev(`T.top('${beneath}')`), 'the bumped card is not followed into In Progress');

        // Bump, then a wheel scroll, then the move: the page keeps the topmost card on screen, not the bumped one.
        await ev(`T.place('t20', 300)`);
        await bump('t20');
        const scrolled = await ev('T.scrollNow()');
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 150, y: 450, deltaX: 0, deltaY: 60 });
        for (let i = 0; i < 50 && (await ev('T.scrollNow()')) === scrolled; i++) await ev('T.settle(1)');
        await ev('T.settle()');
        was = await ev(`T.where('t20')`);
        // The wheel was a mouse's, so the card under it is the one held.
        const under = await ev('T.under(150, 450)');
        const underWas = await ev(`T.top('${under}')`);
        await ev(`T.move([['t20', 'progress']])`);
        let now = await ev(`T.where('t20')`);
        near(underWas, await ev(`T.top('${under}')`), `after the wheel the card under the mouse ${under} held`);
        assert.ok(Math.abs(now.top - was.top) > 1, `after the wheel the bumped card isn't followed: ${was.top} → ${now.top}`);

        // Done tapped and confirmed, the card goes to Done: the page keeps the topmost card on screen.
        await ev(`T.place('t30', 300)`);
        await click(`T.title('t30')`);
        await click(`T.done('t30')`);
        // With the mouse off the board, as what it is over would be held first.
        await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        was = await ev(`T.where('t30')`);
        await ev('T.yes()');
        await ev(`T.move([['t30', 'done']])`);
        near(was.otherTop, await ev(`T.top('${was.other}')`), `after Done the topmost card ${was.other} held`);

        // A reply box typed in, its card moved to Done: the box keeps focus, its text, its cursor and its place.
        await ev(`T.place('t5', 100)`);
        await click(`T.title('t5')`);
        await click(`T.box('t5')`);
        await tab.cdp('Input.insertText', { text: 'a draft' });
        await ev('T.settle()');
        const typed = await ev(`T.focus('t5')`);
        assert.deepEqual([typed.box, typed.value, typed.sel], [true, 'a draft', [7, 7]], 'the box took the typing');
        assert.deepEqual(await ev(`T.move([['t5', 'done']])`), ['done']);
        const kept = await ev(`T.focus('t5')`);
        assert.deepEqual([kept.box, kept.value, kept.sel], [true, 'a draft', [7, 7]], 'the box in Done keeps focus, text and cursor');
        near(typed.top, kept.top, 'the box followed its card into Done');
        await ev('document.activeElement.blur()');

        // The board scrolls itself to a lane and a repaint lands before that scroll's event: the scroll stays.
        await ev(`T.place('t20', 100)`);
        await bump('t20');
        const jump = await ev('T.jump()');
        assert.ok(Math.abs(jump.jumped - jump.before) > 50, 'the board scrolled to the lane');
        near(jump.jumped, jump.after, 'the repaint left the board-made scroll');

        // Force run: the card goes above the bumped ones and stays where it was on screen, as a bumped one does.
        await ev(`T.place('t15', 100)`);
        const forcedWas = await ev(`T.top('t15')`);
        await click(`T.more('t15')`);
        await click('T.force()');
        near(forcedWas, await ev(`T.top('t15')`), 'the forced card stays where it was');
        assert.equal(await ev(`T.firstTodo()`), 't15');
      } finally { await tab.close(); }
    });
  });
}
