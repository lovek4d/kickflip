// The sidebar's top stays put over the list, which starts at its end and keeps its place
// (docs/adr/2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md). A real Chrome, with the shared sidebar.js and
// sidebar.css, as a phone's drawer and as a desktop's rail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, setScreen, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = ['ui-progress-bar.js', 'ui-icon-text.js', 'ui.js', 'ui-page-header.js', 'ui-sidebar.js', 'popup.js', 'col-resize.js', 'sidebar.js'];
const FEW = 2;
const MANY = 25;

const FIXTURE = (boards) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"><link rel="stylesheet" href="${pub}sidebar.css"><link rel="stylesheet" href="${pub}page.css"></head>
<body class="has-sidebar">
<header class="top"><span class="brand"><a class="hub" href="#" style="display:inline-block;width:32px;height:32px">K</a></span></header>
<aside id="sidebar" class="sidebar"></aside>
<div id="sidebarScrim" class="sidebar-scrim"></div>
<script>localStorage.clear();</script>
${SCRIPTS.map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>
window.reloads = 0;
BoardUI.focusLeftPane = () => {}; // ui.js's, which the app shell loads besides
BoardUI.changes = { of: () => null, watch() {} }; // changes.js's, likewise
const sites = Array.from({ length: ${boards} }, (_, i) => ({ route: 'b' + i, title: 'Board ' + i, board: true, icon: '<span class="icon"></span>' }));
window.data = { sites, hub: { tone: 'ok', word: 'healthy' }, pause: { paused: true, resets_at: new Date(Date.now() + 3600000).toISOString() } };
window.side = Sidebar.mount({ data: window.data, open: () => {}, reload: () => { window.reloads++; } });
window.list = () => document.querySelector('.sb-scroll');
window.box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), left: Math.round(r.left), width: Math.round(r.width) }; };
window.ready = true;
</script></body></html>`;

async function withPage({ width = 390, height = 700, boards = MANY }, run) {
  const file = path.join(tempDir('sidebar-place-'), 'page.html');
  fs.writeFileSync(file, FIXTURE(boards));
  const tab = await openTab(chrome.port);
  try {
    await setScreen(tab, { width, height, touch: width < 900 });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    assert.equal(await ev('window.ready'), true);
    // Past a scroll's event and a resize observer's report.
    const settle = () => ev('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(1))))');
    const scrollTo = async (y) => { await ev(`list().scrollTop = ${y}`); await settle(); };
    const resize = async (to) => { await setScreen(tab, { width, height: to, touch: width < 900 }); await settle(); };
    await settle();
    await run({ ev, settle, scrollTo, resize });
  } finally { await tab.close(); }
}

const skip = { skip: !chromeInstalled };

const ATEND = 'Math.round(list().scrollHeight - list().clientHeight - list().scrollTop)';

test('at 390px the drawer first opens with its list at the end, New in view, and then where it was left', skip, async () => {
  await withPage({}, async ({ ev, settle, scrollTo }) => {
    assert.equal(await ev(ATEND), 0, 'in place before it opens');
    await ev('side.toggle()');
    await settle();
    assert.equal(await ev(ATEND), 0);
    assert.ok((await ev("box('[data-new-board]')")).bottom <= (await ev("box('.sb-scroll')")).bottom);
    await scrollTo(300);
    await ev('side.close(); side.setHere("b1"); side.toggle()');
    await settle();
    assert.equal(await ev('list().scrollTop'), 300);
  });
});

test('at 1280px the rail starts at the end, and keeps its place as it is collapsed, brought back, or shown by switch mode, whose key brings its card into view', skip, async () => {
  await withPage({ width: 1280 }, async ({ ev, settle, scrollTo }) => {
    assert.equal(await ev(ATEND), 0);
    await scrollTo(300);
    await ev('side.toggle(); side.toggle()');
    await settle();
    assert.equal(await ev('list().scrollTop'), 300);
    await ev('side.toggle()');
    await ev("window.press = (...keys) => { for (const key of keys) side.keydown(new KeyboardEvent('keydown', { key })); }; press('s', 's')");
    await settle();
    assert.equal(await ev('list().scrollTop'), 300);
    await ev("press('1')");
    await settle();
    assert.ok((await ev("box('a.sb-row[href=\"/b0/\"]')")).top >= (await ev("box('.sb-scroll')")).top);
  });
});

for (const width of [390, 1280]) {
  test(`at ${width}px a list shorter than the screen sits at the bottom with the empty space under the Hub, and is at its end once the window is too short for it`, skip, async () => {
    await withPage({ width, boards: FEW }, async ({ ev, settle, resize }) => {
      if (width < 900) await ev('side.toggle()');
      await settle();
      const list = await ev("box('.sb-scroll')");
      assert.equal((await ev("box('.sb-top')")).bottom, list.top);
      assert.equal(list.bottom - (await ev("box('[data-new-board]')")).bottom, 8);
      assert.ok((await ev("box('.sb-boards')")).top - list.top > 50);
      await resize(list.top * 2 + 10);
      assert.ok(await ev('list().scrollTop') > 0);
      assert.equal(await ev(ATEND), 0);
    });
  });
}

test('a list longer than the screen still scrolls up to its first card', skip, async () => {
  await withPage({}, async ({ ev, settle, scrollTo }) => {
    await ev('side.toggle()');
    await settle();
    await scrollTo(0);
    assert.equal((await ev("box('.sb-boards')")).top - (await ev("box('.sb-scroll')")).top, 8);
  });
});

test('a phone on its side scrolls the whole sidebar as one', skip, async () => {
  await withPage({ width: 700, height: 200 }, async ({ ev, settle }) => {
    await ev('side.toggle()');
    await settle();
    const top = () => ev("box('.sb-top')");
    await ev("document.querySelector('.sb-body').scrollTop = 0");
    await settle();
    const before = await top();
    await ev("document.querySelector('.sb-body').scrollTop = 60");
    await settle();
    assert.equal((await top()).top, before.top - 60);
  });
});

for (const width of [390, 1280]) {
  test(`at ${width}px the update strip is at the head of the top, moves no card as it comes or goes, and takes no space with no update`, skip, async () => {
    await withPage({ width }, async ({ ev, settle, scrollTo }) => {
      if (width < 900) await ev('side.toggle()');
      await scrollTo(300);
      const firstCard = () => ev("box('.sb-boards a.sb-row')");
      const before = await firstCard();
      // Scoped: sidebar.js also sets an sb-update class on <html>, for the header logo's dot.
      const stripBox = () => ev("box('.sidebar .sb-update')");
      assert.equal((await stripBox()).height, 0);

      await ev("side.setUpdate('ready')");
      await settle();
      const strip = await stripBox();
      const sidebar = await ev("box('.sidebar')");
      assert.equal(strip.top, (await ev("box('.sb-body')")).top);
      assert.ok(strip.height >= 44, `a thumb's row: ${strip.height}`);
      assert.ok(sidebar.width - strip.width <= 1, `edge to edge: ${strip.width} of ${sidebar.width}`);
      assert.ok((await ev("box('.sb-hub')")).top >= strip.bottom);
      assert.deepEqual(await firstCard(), before, 'no card moved');
      assert.deepEqual(await ev("(() => { const i = document.querySelector('.sidebar .sb-update .icon'); return [i.offsetWidth, getComputedStyle(i).backgroundColor]; })()"), [18, 'rgba(0, 0, 0, 0)'], 'a slim mark, no tile');
      assert.doesNotMatch(await ev("getComputedStyle(document.querySelector('.sidebar .sb-update')).position"), /fixed|sticky/);

      await scrollTo(1e6);
      assert.ok((await firstCard()).top < before.top, 'the list moved');
      assert.deepEqual(await stripBox(), strip, 'the strip stayed');

      await scrollTo(300 + strip.height);
      await ev('side.setUpdate(null)');
      await settle();
      assert.equal((await stripBox()).height, 0);
      assert.deepEqual(await firstCard(), before, 'no space is kept for it');
    });
  });
}

test("the strip's Reload reloads once and waits", skip, async () => {
  await withPage({}, async ({ ev, settle }) => {
    await ev("side.toggle(); side.setUpdate('ready')");
    await settle();
    await ev("document.querySelector('[data-app-reload]').click(); document.querySelector('[data-app-reload]').click()");
    assert.equal(await ev('window.reloads'), 1);
    assert.equal(await ev("document.querySelector('[data-app-reload]').getAttribute('aria-busy')"), 'true');
  });
});

test('a paused hub puts no pause banner in the sidebar', skip, async () => {
  await withPage({}, async ({ ev }) => {
    assert.equal(await ev("document.querySelectorAll('.sidebar :is(.hold-banner, #pauseBanner)').length"), 0);
    assert.match(await ev("document.querySelector('.sb-load').textContent"), /paused/);
  });
});

for (const width of [390, 1280]) {
  test(`at ${width}px the list fades at its bottom edge only while more follows`, skip, async () => {
    await withPage({ width }, async ({ ev, settle, scrollTo }) => {
      if (width < 900) await ev('side.toggle()');
      await settle();
      const fade = () => ev("getComputedStyle(list()).maskImage");
      assert.equal(await fade(), 'none');
      await scrollTo(300);
      assert.match(await fade(), /linear-gradient/);
    });
    await withPage({ width, boards: FEW }, async ({ ev, settle }) => {
      if (width < 900) await ev('side.toggle()');
      await settle();
      assert.equal(await ev("getComputedStyle(list()).maskImage"), 'none');
    });
  });
}
