// The sidebar opens at its top, and its one banner, the update strip, is pinned above what scrolls
// (docs/adr/2026-12-26-0200-a-banner-lives-on-the-board-or-in-the-sidebar.md). A real Chrome, with the shared sidebar.js
// and sidebar.css, as a phone's drawer and as a desktop's rail.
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
window.side = Sidebar.mount({ data: window.data, reload: () => { window.reloads++; } });
window.list = () => document.querySelector('.sb-scroll');
window.box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), left: Math.round(r.left), width: Math.round(r.width) }; };
window.ready = true;
</script></body></html>`;

async function withPage({ width = 390, boards = MANY }, run) {
  const file = path.join(tempDir('sidebar-top-'), 'page.html');
  fs.writeFileSync(file, FIXTURE(boards));
  const tab = await openTab(chrome.port);
  try {
    await setScreen(tab, { width, height: 700, touch: width < 900 });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    assert.equal(await ev('window.ready'), true);
    // Past a scroll's event and a resize observer's report.
    const settle = () => ev('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(1))))');
    const scrollDown = async () => { await ev('list().scrollTop = 1e6'); await settle(); };
    await settle();
    await run({ ev, settle, scrollDown });
  } finally { await tab.close(); }
}

const skip = { skip: !chromeInstalled };

for (const boards of [FEW, MANY]) {
  test(`at 390px the drawer opens at its top every time, with ${boards} boards`, skip, async () => {
    await withPage({ boards }, async ({ ev, settle, scrollDown }) => {
      for (let i = 0; i < 2; i++) {
        await ev('side.toggle()');
        await settle();
        assert.equal(await ev('list().scrollTop'), 0);
        await scrollDown();
        await ev('side.close()');
      }
    });
  });

  test(`at 1280px the rail opens at its top at first paint and each time it is brought back, with ${boards} boards`, skip, async () => {
    await withPage({ width: 1280, boards }, async ({ ev, settle, scrollDown }) => {
      assert.equal(await ev('list().scrollTop'), 0);
      await scrollDown();
      await ev('side.toggle(); side.toggle()');
      await settle();
      assert.equal(await ev('list().scrollTop'), 0);
    });
  });
}

test('at 1280px a collapsed rail that switch mode shows is at its top', skip, async () => {
  await withPage({ width: 1280 }, async ({ ev, settle, scrollDown }) => {
    await scrollDown();
    await ev('side.toggle()');
    await ev("for (const key of ['s', 's']) side.keydown(new KeyboardEvent('keydown', { key }))");
    await settle();
    assert.equal(await ev('list().scrollTop'), 0);
  });
});

test('a list shorter than the screen sits at the bottom, on the foot with the Hub and New', skip, async () => {
  await withPage({ boards: FEW }, async ({ ev, settle }) => {
    await ev('side.toggle()');
    await settle();
    const list = await ev("box('.sb-scroll')");
    assert.ok(list.bottom - (await ev("box('.sb-boards')")).bottom <= 16);
    assert.ok((await ev("box('.sb-boards')")).top - list.top > 16);
    assert.equal((await ev("box('.sb-foot')")).top, list.bottom);
  });
});

for (const width of [390, 1280]) {
  test(`at ${width}px the update strip is pinned above the list, which scrolls beneath it, and takes no space with no update`, skip, async () => {
    await withPage({ width }, async ({ ev, settle, scrollDown }) => {
      if (width < 900) await ev('side.toggle()');
      await settle();
      const firstCard = () => ev("box('.sb-boards a.sb-row')");
      const before = await firstCard();
      // Scoped: sidebar.js also sets an sb-update class on <html>, for the header logo's dot.
      const stripBox = () => ev("box('.sidebar .sb-update')");
      assert.equal((await stripBox()).height, 0);

      await ev("side.setUpdate('ready')");
      await settle();
      const strip = await stripBox();
      const list = await ev("box('.sb-scroll')");
      const sidebar = await ev("box('.sidebar')");
      assert.equal(strip.top, list.top, 'it covers the head of the list, so rows slide beneath it');
      assert.ok(strip.height >= 44, `a thumb's row: ${strip.height}`);
      assert.ok(sidebar.width - strip.width <= 1, `edge to edge: ${strip.width} of ${sidebar.width}`);
      assert.ok((await firstCard()).top >= strip.bottom, 'at the top, the first card is clear of it');
      assert.deepEqual(await ev("(() => { const i = document.querySelector('.sidebar .sb-update .icon'); return [i.offsetWidth, getComputedStyle(i).backgroundColor]; })()"), [18, 'rgba(0, 0, 0, 0)'], 'a slim mark, no tile');
      assert.doesNotMatch(await ev("getComputedStyle(document.querySelector('.sidebar .sb-update')).position"), /fixed|sticky/);

      await scrollDown();
      assert.ok((await firstCard()).top < before.top, 'the list moved');
      assert.deepEqual(await stripBox(), strip, 'the strip stayed');

      await ev('list().scrollTop = 0; side.setUpdate(null)');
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
    await withPage({ width }, async ({ ev, settle, scrollDown }) => {
      if (width < 900) await ev('side.toggle()');
      await settle();
      const fade = () => ev("getComputedStyle(list()).maskImage");
      assert.match(await fade(), /linear-gradient/);
      await scrollDown();
      assert.equal(await fade(), 'none');
    });
    await withPage({ width, boards: FEW }, async ({ ev, settle }) => {
      if (width < 900) await ev('side.toggle()');
      await settle();
      assert.equal(await ev("getComputedStyle(list()).maskImage"), 'none');
    });
  });
}
