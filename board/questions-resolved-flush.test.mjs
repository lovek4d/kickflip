// The questions sheet's collapsed Resolved band covers a gap between it and the head: with the band forced 1px below the
// scrolling body's top edge, no row of the question cards behind it shows, and the head's hairline stays whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const colors = fileURLToPath(new URL('../shared/colors.css', import.meta.url));

const page = (scrolled) => `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${colors}"><link rel="stylesheet" href="${pub}style.css">
<style>
  body { margin: 0; background: #fff; }
  #sheet { position: absolute; left: 0; right: 0; top: 0; height: 400px; display: flex; flex-direction: column; background: var(--panel); }
  #sheet .reader-body { flex: 1; min-height: 0; overflow-y: auto; }
  #sheet section.q { height: 120px; margin: 12px 0; background: #f0f; }
  /* The gap the board shows only sometimes, held on. */
  .qs-resolved:not(.open) { top: 1px; }
</style></head><body>
<div id="sheet" class="questions-sheet"><div class="reader-head"><h2>questions</h2><span class="reader-ref">T-1474 · refactor(board): only the two automation switches let the orchestrator stage, ready or finish a task</span><button type="button" class="ghost" aria-label="Close">✕</button></div>
<div class="reader-body" id="body"><div class="qs-body"><div class="qs-resolved"><button class="qs-res-head">Resolved</button></div>
<section class="q"></section><section class="q"></section><section class="q"></section></div></div></div>
<script>document.getElementById('body').scrollTop = ${scrolled ? 100 : 0};</script>
</body></html>`;

const MAGENTA = [255, 0, 255];

test('the collapsed Resolved band covers a 1px gap under the head, light and dark, resting and scrolled', { skip: !chromeInstalled }, async () => {
  const dir = tempDir('qs-resolved-');
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Page.enable');
    const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 500, deviceScaleFactor: 3, mobile: true });
    for (const scheme of ['light', 'dark']) {
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      for (const scrolled of [false, true]) {
        const file = path.join(dir, `page-${scheme}-${scrolled}.html`);
        fs.writeFileSync(file, page(scrolled));
        const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
        await tab.cdp('Page.navigate', { url: `file://${file}` });
        await loaded;
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        const found = await run(`(async () => {
          const img = await createImageBitmap(await (await fetch('data:image/png;base64,${data}')).blob());
          const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
          const g = c.getContext('2d'); g.drawImage(img, 0, 0);
          const dpr = 3;
          const band = document.querySelector('.qs-resolved').getBoundingClientRect();
          const head = document.querySelector('.reader-head').getBoundingClientRect();
          const x = Math.round(300 * dpr);
          const rows = [];
          for (let y = Math.floor(head.top * dpr); y < Math.ceil((band.top + 8) * dpr); y++) rows.push(Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)));
          const probe = document.createElement('i'); probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--line').trim(); document.body.append(probe);
          return { rows, lineRgb: getComputedStyle(probe).color.match(/\\d+/g).slice(0, 3).map(Number) };
        })()`);
        const magenta = found.rows.filter((r) => r.every((v, i) => Math.abs(v - MAGENTA[i]) < 12)).length;
        assert.equal(magenta, 0, `${scheme}, scrolled ${scrolled}: ${magenta} device rows of card show between the head and the band`);
        const hairline = found.rows.filter((r) => r.every((v, i) => v === found.lineRgb[i])).length;
        assert.equal(hairline, 3, `${scheme}, scrolled ${scrolled}: the head's hairline keeps its 3 device rows, has ${hairline}`);
      }
    }
  } finally { await tab.close(); }
});
