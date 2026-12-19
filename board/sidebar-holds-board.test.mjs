// Below 900px the open sidebar drawer holds the page still, as a sheet does ([The board stays still behind an open sheet at every width](../docs/adr/2026-12-19-2230-the-board-stays-still-behind-an-open-sheet-at-every-width.md)).
// A real Chrome, on a page long enough to scroll, with the shared sidebar.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled } from '../shared/test-helpers.mjs';
import { startChrome, openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const pub = fileURLToPath(new URL('./public/', import.meta.url));

const FIXTURE = (open) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}sidebar.css"></head>
<body><div style="height:5000px">the board</div>
<div class="sidebar-scrim ${open ? 'on' : ''}"></div><nav class="sidebar ${open ? 'open' : ''}"></nav>
<script>document.documentElement.scrollTop = 1000; document.title = 'ready';</script></body></html>`;

async function withPage(width, open, run) {
  const dir = tempDir('sidebar-holds-');
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, FIXTURE(open));
  const chrome = await startChrome(tempDir('sidebar-holds-chrome-'), ['--allow-file-access-from-files']);
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(undefined); } }); });
    await tab.cdp('Page.enable');
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    await run(ev, tab);
  } finally { await tab.close(); await chrome.stop(); }
}

const OVERFLOW = `getComputedStyle(document.documentElement).overflowY`;
const SCRIM_TOUCH = `getComputedStyle(document.querySelector('.sidebar-scrim')).touchAction`;

test('at 390px the open drawer locks the page and its cover takes no touch pan', { skip: !chromeInstalled }, async () => {
  await withPage(390, true, async (ev) => {
    assert.equal(await ev(OVERFLOW), 'hidden');
    assert.equal(await ev(SCRIM_TOUCH), 'none');
  });
});

test('at 390px a closed drawer leaves the page scrollable', { skip: !chromeInstalled }, async () => {
  await withPage(390, false, async (ev) => {
    assert.equal(await ev(OVERFLOW), 'visible');
  });
});

test('at 1280px the sidebar is a rail and the page still scrolls', { skip: !chromeInstalled }, async () => {
  await withPage(1280, true, async (ev) => {
    assert.equal(await ev(OVERFLOW), 'visible');
  });
});
