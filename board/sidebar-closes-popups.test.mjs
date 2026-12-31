// The sidebar starting to show closes the open popup, which the browser draws above it, and so does a press on any of
// its controls ([Every popup opens through one seam](../docs/adr/2026-11-18-0300-every-popup-opens-through-one-seam.md)).
// A real Chrome, with the shared sidebar.js and popup.js, and a board menu anchored on the header's brand, which holds
// the logo as app.html's does, and opened by the board's name.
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
const SCRIPTS = ['ui-progress-bar.js', 'ui-icon-text.js', 'ui.js', 'ui-page-header.js', 'ui-sidebar.js', 'popup.js', 'col-resize.js', 'sidebar.js'];

const FIXTURE = (collapsed) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"><link rel="stylesheet" href="${pub}sidebar.css"><link rel="stylesheet" href="${pub}page.css"></head>
<body class="has-sidebar">
<header class="top"><span class="brand" id="brand"><a class="hub" href="#" style="display:inline-block;width:32px;height:32px">K</a><button type="button" id="name">Board</button></span></header>
<div id="menu" class="board-menu"><button type="button" class="board-menu-item">Settings</button></div>
<div class="col-handle" data-col="sidebar" tabindex="0"></div>
<aside id="sidebar" class="sidebar"><a href="#" id="railLogo" data-sidebar-close style="display:block;width:32px;height:32px">K</a><button type="button" id="inside">More</button><div id="insideMenu" class="board-menu" style="display:none"><button type="button" class="board-menu-item">Row</button></div></aside>
<div id="sidebarScrim" class="sidebar-scrim"></div>
<script>localStorage.clear(); localStorage.setItem('hub:sidebarCollapsed', '${collapsed ? 1 : 0}');</script>
${SCRIPTS.map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>
window.shut = 0;
BoardUI.focusLeftPane = () => {}; // ui.js's, which the app shell loads besides
BoardUI.changes = { of: () => null, watch() {} }; // changes.js's, likewise
window.side = Sidebar.mount({});
window.openMenu = () => Popup.open(document.getElementById('menu'), document.getElementById('brand'), { opener: document.getElementById('name'), onClose: () => { window.shut++; } });
window.state = () => ({ menu: document.getElementById('menu').matches(':popover-open'), shut: window.shut,
  drawer: document.getElementById('sidebar').classList.contains('open'), seen: getComputedStyle(document.getElementById('sidebar')).visibility === 'visible' });
openMenu(); window.ready = true;
</script></body></html>`;

async function withPage({ width = 390, collapsed = false, reducedMotion = false }, run) {
  const file = path.join(tempDir('sidebar-popups-'), 'page.html');
  fs.writeFileSync(file, FIXTURE(collapsed));
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
    // A phone takes touches; a wide screen is driven by the mouse.
    if (width < 900) await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }] });
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    assert.equal(await ev('window.ready'), true, 'the page opened its menu');
    const at = (selector) => ev(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const tap = async (selector) => {
      const { x, y } = await at(selector);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    };
    const swipe = async (...xs) => {
      for (const [i, x] of xs.entries()) await tab.cdp('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y: 400 }] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const key = async (k) => {
      for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key: k, ...(type === 'keyDown' ? { text: k } : {}) });
    };
    const mouse = (type, x, y) => tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await run({ ev, tap, swipe, key, mouse, state: () => ev('state()') });
  } finally { await tab.close(); }
}

const skip = { skip: !chromeInstalled };

test("at 390px the sidebar opened by the header's logo closes the board menu, telling its owner", skip, async () => {
  await withPage({}, async ({ tap, state }) => {
    await tap('.top a.hub');
    assert.deepEqual(await state(), { menu: false, shut: 1, drawer: true, seen: true });
  });
});

test('at 390px a swipe from the left edge closes the board menu as the finger lands', skip, async () => {
  await withPage({}, async ({ swipe, state }) => {
    // Past a tap's slop, so no click follows, and short of the 40px that opens.
    await swipe(8, 36);
    assert.deepEqual(await state(), { menu: false, shut: 1, drawer: false, seen: false });
  });
});

test('at 390px the sidebar opened by switch mode closes the board menu', skip, async () => {
  await withPage({}, async ({ ev, key, state }) => {
    // Switch mode needs a copy of the boards.
    await ev(`side.setData({ sites: [], version: '1', starting: [] })`);
    await key('s'); await key('s');
    assert.deepEqual(await state(), { menu: false, shut: 1, drawer: true, seen: true });
  });
});

test('at 390px a popup in the open sidebar opens over it', skip, async () => {
  await withPage({}, async ({ ev, tap }) => {
    await tap('.top a.hub');
    // Opened once the drawer's slide has ended, so the popup sits by its button's resting place.
    await ev(`Promise.all(document.getElementById('sidebar').getAnimations().map((a) => a.finished)).then(() => true)`);
    await ev(`(() => { const m = document.getElementById('insideMenu'); m.style.display = ''; Popup.open(m, document.getElementById('inside')); })()`);
    assert.equal(await ev(`(() => { const m = document.getElementById('insideMenu'); const r = m.getBoundingClientRect();
      return m.matches(':popover-open') && m.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`), true);
  });
});

for (const { what, collapsed, selector } of [{ what: "the page's logo, which brings the rail back", collapsed: true, selector: '.top a.hub' },
  { what: "the rail's own logo", collapsed: false, selector: '#railLogo' }, { what: "the rail's drag edge", collapsed: false, selector: '.col-handle' }]) {
  test(`at 1280px a press on ${what}, closes the board menu`, skip, async () => {
    await withPage({ width: 1280, collapsed }, async ({ tap, state }) => {
      await tap(selector);
      const got = await state();
      assert.deepEqual([got.menu, got.shut], [false, 1]);
    });
  });
}

test('at 1280px switch mode showing a collapsed rail over the page closes the board menu', skip, async () => {
  await withPage({ width: 1280, collapsed: true }, async ({ ev, key, state }) => {
    await ev(`side.setData({ sites: [], version: '1', starting: [] })`);
    await key('s'); await key('s');
    const got = await state();
    assert.deepEqual([got.menu, got.shut, got.seen], [false, 1, true]);
  });
});

test('at 1280px switch mode over a rail beside the board leaves the menu', skip, async () => {
  await withPage({ width: 1280 }, async ({ ev, key, state }) => {
    await ev(`side.setData({ sites: [], version: '1', starting: [] })`);
    await key('s'); await key('s');
    assert.equal(await ev(`document.getElementById('sidebar').classList.contains('ks-on')`), true, 'switch mode is on');
    assert.equal((await state()).menu, true);
  });
});
