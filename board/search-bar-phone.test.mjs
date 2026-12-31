// docs/adr/2026-11-17-0613-a-search-bar-narrows-the-board-as-you-type.md
// On a 390x844 phone the open search bar sits fixed above the bottom bar; the + and the toast stack sit above the bar and
// the last card, scrolled to, clears the bar. With the keyboard up, app-search.js measures it from visualViewport and the
// page's height and lifts the bar above it; the bar drops back on blur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));

// A visualViewport stub the keyboard shrinks by kb px; app-search.js runs as it is on the board, on a minimal BoardView.
const fixture = (kb) => `<!doctype html><html><head><link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board"><header class="top"><nav class="nav"><button style="min-height:44px;padding:0">a</button></nav></header>
<main>${Array.from({ length: 40 }, (_, i) => `<div class="card" style="height:80px">card ${i}</div>`).join('')}<div id="last" style="height:80px">last</div></main>
<div class="search-bar" id="searchBar"><input type="search" id="searchField"><button class="search-clear">×</button></div>
<button class="fab">+</button><div class="toast-stack"><div class="toast-row" id="toast"></div></div>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script>
<script>
  const vv = new EventTarget(); vv.height = innerHeight; vv.offsetTop = 0;
  Object.defineProperty(window, 'visualViewport', { value: vv });
  BoardUI.searchWords = (v) => v.split(' ').filter(Boolean);
  window.BoardView = { part(fn) { fn({ $: (s) => document.querySelector(s), state: { found: {} }, keep() {}, root: document, on: (t, e, f, o) => t.addEventListener(e, f, o), findArchived() {}, render() {} }); } };
</script><script src="${pub}app-search.js"></script>
<script>{
  scrollTo(0, document.documentElement.scrollHeight);
  const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
  const field = document.querySelector('#searchField');
  const probe = document.createElement('pre'); probe.id = 'probe';
  const snap = () => ({ bar: r('#searchBar'), nav: r('.top'), fab: r('.fab'), toast: r('#toast'), last: r('#last'), vh: innerHeight, vw: document.documentElement.clientWidth });
  field.dispatchEvent(new Event('focus'));
  vv.height = innerHeight - ${kb}; vv.dispatchEvent(new Event('resize'));
  const up = snap();
  field.dispatchEvent(new Event('blur'));
  probe.textContent = JSON.stringify({ up, down: snap() });
  document.body.append(probe);
}</script></body></html>`;

for (const kb of [0, 300]) {
  test(`at 390px the bar, the + and the last card do not overlap, keyboard ${kb ? 'up' : 'down'}`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('search-bar-phone-'), 'page.html');
    fs.writeFileSync(file, fixture(kb));
    const { up: g, down } = await chrome.probe(`file://${file}`, 390);
    assert.ok(Math.abs(g.bar.bottom - (kb ? g.vh - kb : g.nav.top)) <= 1, `the bar's foot: ${g.bar.bottom}, the nav's top ${g.nav.top}`);
    assert.ok(Math.abs(down.bar.bottom - down.nav.top) <= 1, `after blur the bar drops back above the bottom bar: ${down.bar.bottom}`);
    assert.ok(g.bar.right - g.bar.left === g.vw, 'the bar spans the phone');
    if (!kb) assert.ok(g.fab.bottom <= g.bar.top, `the + (${g.fab.bottom}) sits above the bar (${g.bar.top})`);
    assert.ok(g.toast.bottom <= g.fab.top, 'the toast stack sits above the +');
    assert.ok(g.last.bottom <= g.bar.top || kb, `the last card (${g.last.bottom}) clears the bar (${g.bar.top})`);
  });
}

// docs/adr/2026-12-26-0027-the-phones-search-bar-hides-while-another-box-is-typed-in.md
// shell.js's own focus listeners decide what counts as typing, so the page runs them as the file writes them.
const typingListeners = () => {
  const source = fs.readFileSync(path.join(pub, 'shell.js'), 'utf8')
    .match(/document\.addEventListener\('focusin'[\s\S]*?document\.addEventListener\('focusout'.*\n/);
  assert.ok(source, 'shell.js holds the listeners that set :root.typing');
  return source[0];
};
const typingFixture = () => `<!doctype html><html><head><link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board"><header class="top"><nav class="nav"><button style="min-height:44px;padding:0">a</button></nav></header>
<main>${Array.from({ length: 12 }, (_, i) => `<div class="card" style="height:80px">card ${i}</div>`).join('')}<textarea id="reply"></textarea></main>
<div class="search-bar" id="searchBar"><input type="search" id="searchField"><button class="search-clear">×</button></div>
<script>
  ${typingListeners()}
  const bar = document.querySelector('#searchBar');
  const seen = () => ({ bar: bar.getBoundingClientRect().height > 0, page: document.documentElement.scrollHeight });
  const idle = seen();
  // A headless tab may not hold the page's focus, so the events are sent rather than left to focus().
  const send = (type, id) => document.querySelector(id).dispatchEvent(new FocusEvent(type, { bubbles: true }));
  send('focusin', '#reply');
  const elsewhere = seen();
  send('focusout', '#reply');
  const after = seen();
  send('focusin', '#searchField');
  const own = seen();
  const probe = document.createElement('pre'); probe.id = 'probe';
  probe.textContent = JSON.stringify({ idle, elsewhere, after, own });
  document.body.append(probe);
</script></body></html>`;

for (const width of [390, 700]) {
  const phone = width < 700;
  test(`at ${width}px the search bar ${phone ? 'hides' : 'stays'} while another box is typed in`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('search-bar-typing-'), 'page.html');
    fs.writeFileSync(file, typingFixture());
    const { idle, elsewhere, after, own } = await chrome.probe(`file://${file}`, width);
    assert.equal(idle.bar, true, 'shown with nothing typed in');
    assert.equal(elsewhere.bar, !phone, 'while another box is typed in');
    assert.equal(elsewhere.page, idle.page, 'the page keeps its height, so it does not move');
    assert.equal(after.bar, true, 'back once the other box is left');
    assert.equal(own.bar, true, 'shown while its own field has focus');
  });
}

// At the very end of the page an iPhone slides its view up by the whole keyboard, so --kb reads 0 and the layout's foot is
// the keyboard's top: the bottom bar goes and the search bar takes its place there. Back up the page, an iPhone's Home
// Screen app reads innerHeight as short as the view while the view moves, and the bar stays on the keyboard.
for (const { slid, short } of [{ slid: 0, short: false }, { slid: 300, short: false }, { slid: 0, short: true }]) {
  test(`while its own field has focus the search bar sits on the keyboard, the bottom bar gone, the view slid ${slid}${short ? ', innerHeight read short' : ''}`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('search-bar-field-'), 'page.html');
    fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board"><header class="top"><nav class="nav"><button style="min-height:44px;padding:0">a</button></nav></header>
<main>${Array.from({ length: 40 }, (_, i) => `<div class="card" style="height:80px">card ${i}</div>`).join('')}</main>
<div class="search-bar" id="searchBar"><input type="search" id="searchField"><button class="search-clear">×</button></div>
<button class="fab">+</button>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script>
<script>
  window.screenHeight = innerHeight;
  const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0 });
  Object.defineProperty(window, 'visualViewport', { value: vv });
  BoardUI.searchWords = (v) => v.split(' ').filter(Boolean);
  window.BoardView = { part(fn) { fn({ $: (s) => document.querySelector(s), state: { found: {} }, keep() {}, root: document, on: (t, e, f, o) => t.addEventListener(e, f, o), findArchived() {}, render() {} }); } };
</script><script src="${pub}app-search.js"></script></body></html>`);
    const tab = await openTab(chrome.port);
    try {
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
      await tab.cdp('Page.enable');
      const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
      await tab.cdp('Page.navigate', { url: `file://${file}` });
      await loaded;
      const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
      const seen = () => run(`(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return { bar: b('#searchBar').bottom, barTop: b('#searchBar').top, fab: b('.fab').bottom, nav: b('.top').height, navTop: b('.top').top, vh: screenHeight }; })()`);
      if (short) await run(`Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => vv.height }); 1`);
      await run(`document.querySelector('#searchField').focus({ preventScroll: true }); vv.height = screenHeight - 300; vv.offsetTop = ${slid}; vv.dispatchEvent(new Event('resize'))`);
      const up = await seen();
      assert.equal(up.nav, 0, 'the bottom bar is gone');
      if (slid) assert.ok(up.fab <= up.barTop && up.barTop - up.fab < 40, `the + came down with the bar: ${up.fab}, ${up.barTop}`);
      assert.ok(Math.abs(up.bar - (up.vh - 300 + slid)) <= 1, `the bar's foot ${up.bar} is on the keyboard's top, ${up.vh - 300 + slid}`);
      await run(`document.querySelector('#searchField').blur(); vv.height = screenHeight; vv.offsetTop = 0; vv.dispatchEvent(new Event('resize'))`);
      const down = await seen();
      assert.ok(down.nav > 0 && Math.abs(down.bar - down.navTop) <= 1, `left, the bar is back on the bottom bar: ${down.bar}, ${down.navTop}`);
    } finally { await tab.close(); }
  });
}

// A finger on the × ends the search on pointerdown and the bar goes, so the touch's own click would land on what is then
// under the finger: the card behind, or the + that drops onto the × 's spot. The × cancels that click.
test('a touch tap on the × ends the search and no click reaches the + or a card behind it', { skip: !chromeInstalled }, async () => {
  const file = path.join(tempDir('search-bar-tap-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board"><header class="top"><nav class="nav"><button style="min-height:44px;padding:0">a</button></nav></header>
<main>${Array.from({ length: 12 }, (_, i) => `<div class="card" style="height:80px">card ${i}</div>`).join('')}</main>
<button id="searchOpen" hidden>s</button>
<div class="search-bar" id="searchBar"><input type="search" id="searchField"><button class="search-clear" data-search-clear>×</button></div>
<button class="fab">+</button>
<script>
  window.clicks = [];
  document.addEventListener('click', (ev) => { if (!ev.target.closest('[data-search-clear]')) clicks.push(ev.target.className || ev.target.tagName); }, true);
  window.BoardUI = { searchWords: (v) => v.split(' ').filter(Boolean) };
  window.BoardView = { part(fn) { fn({ $: (s) => document.querySelector(s), state: { found: {} }, keep() {}, root: document, on: (t, e, f, o) => t.addEventListener(e, f, o), findArchived() {}, render() {}, steadyPastKeyboard: (paint) => paint() }); } };
</script><script src="${pub}app-search.js"></script></body></html>`);
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    await run(`document.querySelector('#searchBar').hidden = false`);
    const { x, y } = await run(`(() => { const r = document.querySelector('.search-clear').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    // Once the bar is gone the + sits under the × 's left edge and a card under its centre: tap both spots.
    for (const dx of [0, -15]) {
      await run(`document.querySelector('#searchBar').hidden = false; clicks.length = 0`);
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + dx, y }] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      // The synthesized click, if any, fires within a frame or two of touchend.
      await run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))');
      assert.equal(await run(`document.querySelector('#searchBar').hidden`), true, 'the tap ended the search');
      assert.deepEqual(await run('clicks'), [], `no click reached what is behind the × (dx ${dx})`);
    }
  } finally { await tab.close(); }
});
