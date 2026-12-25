// No text of the question cards scrolling behind the collapsed Resolved band shows between it and the sheet's head: the
// head ends on a whole pixel, and covers one pixel under its line, so a scrolling body that reaches up over it, as a
// phone rounds a sheet ending between pixels, shows nothing.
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

const WORD = 'a prototype shows how the product will look ';
// Titles of one, two and three lines at 430px.
const TITLES = [WORD, WORD.repeat(2), WORD.repeat(3)];

// The sheet's top line at 71px, as the owner's phone showed it. overlap: the body reaches up over the head's last row.
// open: 'tap' shows the dialog as a tap does, 'auto' as the board opening it by itself does. band: the Resolved band 'folded', 'open'
// or 'none'. covered: false takes the head's cover away, to compare.
const BANDS = { folded: '<div class="qs-resolved">', open: '<div class="qs-resolved open">' };
const page = ({ title = TITLES[2], scrolled = true, overlap = false, open = 'tap', band = 'folded', covered = true } = {}) => `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${colors}"><link rel="stylesheet" href="${pub}style.css">
<style>
  .view-questions section.q { height: 120px; background: #f0f; border-color: #f0f; }
  ${overlap ? '.questions-sheet .reader-body { margin-top: -1px; position: relative; }' : ''}
  ${covered ? '' : '.questions-sheet .reader-head { box-shadow: none; }'}
</style></head><body>
<dialog class="sheet reader-sheet questions-sheet">
<div class="reader-head"><h2>questions</h2><span class="reader-ref">${title}</span><button type="button" class="ghost" aria-label="Close">✕</button></div>
<form class="qs-form"><div class="reader-body"><div class="view-questions qs-body">${band === 'none' ? '' : `${BANDS[band]}<button type="button" class="qs-res-head">Resolved</button></div>`}
${'<section class="q"></section>'.repeat(8)}</div></div><div class="qs-foot"></div></form></dialog>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui-requests.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script>
<script>
  const sheet = document.querySelector('dialog');
  sheet.style.height = sheet.style.maxHeight = (innerHeight - 71) + 'px';
  const show = () => BoardUI.openSheet(sheet);
  ${open === 'auto' ? 'BoardUI.openSheet(sheet, { auto: true });' : 'show();'}
  document.querySelector('.reader-body').scrollTop = ${scrolled ? 100 : 0};
</script></body></html>`;

/** @param {(run: (expression: string) => Promise<any>, load: (html: string) => Promise<void>, shot: (clip?: object) => Promise<string>, scheme: (s: string) => Promise<any>) => Promise<void>} body */
async function withTab(body) {
  const dir = tempDir('qs-resolved-');
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Page.enable');
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 700, deviceScaleFactor: 3, mobile: true });
    let pages = 0;
    await body(
      async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value,
      async (html) => {
        const file = path.join(dir, `page-${pages++}.html`);
        fs.writeFileSync(file, html);
        const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
        await tab.cdp('Page.navigate', { url: `file://${file}` });
        await loaded;
      },
      // The sheet slides in: wait it out before looking.
      async (clip) => {
        await tab.cdp('Runtime.evaluate', { expression: 'Promise.all(document.getAnimations().map((a) => a.finished))', awaitPromise: true });
        return (await tab.cdp('Page.captureScreenshot', { format: 'png', ...(clip && { clip }) })).data;
      },
      (value) => tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }),
    );
  } finally { await tab.close(); }
}

// The device rows from the head's top to just under the band's, right of the Resolved words.
const rowsOf = (data) => `(async () => {
  const img = await createImageBitmap(await (await fetch('data:image/png;base64,${data}')).blob());
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const band = document.querySelector('.qs-resolved').getBoundingClientRect();
  const head = document.querySelector('.reader-head').getBoundingClientRect();
  const rows = [];
  for (let y = Math.round((head.bottom - 4) * 3); y < Math.ceil((band.top + 8) * 3); y++) rows.push(Array.from(g.getImageData(900, y, 1, 1).data.slice(0, 3)));
  const probe = document.createElement('i'); probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--line').trim(); document.body.append(probe);
  return { rows, line: getComputedStyle(probe).color.match(/\\d+/g).slice(0, 3).map(Number) };
})()`;

test('no card shows between the head and the band when the body reaches up over the head, light and dark', { skip: !chromeInstalled }, async () => {
  await withTab(async (run, load, shot, scheme) => {
    for (const s of ['light', 'dark']) {
      await scheme(s);
      for (const scrolled of [false, true]) {
        await load(page({ scrolled, overlap: true }));
        const found = await run(rowsOf(await shot()));
        const magenta = found.rows.filter(([r, g, b]) => r > 243 && g < 12 && b > 243).length;
        assert.equal(magenta, 0, `${s}, scrolled ${scrolled}: ${magenta} device rows of card show between the head and the band`);
        const hairline = found.rows.filter((r) => r.every((v, i) => v === found.line[i])).length;
        assert.equal(hairline, 3, `${s}, scrolled ${scrolled}: the head's hairline keeps its 3 device rows, has ${hairline}`);
      }
    }
  });
});

test('the head\'s cover changes nothing at rest, with Resolved open or with no Resolved row', { skip: !chromeInstalled }, async () => {
  await withTab(async (run, load, shot) => {
    // Under the head, whose 68px end at 140: the row the cover paints and what follows.
    const top = { x: 0, y: 140, width: 420, height: 60, scale: 1 };
    for (const band of ['folded', 'open', 'none']) {
      await load(page({ band, scrolled: false }));
      const covered = await shot(top);
      await load(page({ band, scrolled: false, covered: false }));
      assert.ok(await shot(top) === covered, `the cover shows with the band ${band}`);
    }
  });
});

test('the head ends on a whole pixel with a title of one, two or three lines', { skip: !chromeInstalled }, async () => {
  await withTab(async (run, load) => {
    const lines = [];
    for (const title of TITLES) {
      await load(page({ title }));
      const found = await run(`({ height: document.querySelector('.reader-head').offsetHeight && document.querySelector('.reader-head').getBoundingClientRect().height / (new DOMMatrix(getComputedStyle(document.querySelector('dialog')).transform).a || 1),
        lines: document.querySelector('.reader-ref').offsetHeight / parseFloat(getComputedStyle(document.querySelector('.reader-ref')).lineHeight) })`);
      lines.push(Math.round(found.lines));
      assert.ok(Math.abs(found.height - Math.round(found.height)) < 0.01, `the head is ${found.height}px tall`);
    }
    assert.deepEqual(lines, [1, 2, 3]);
  });
});

test('a sheet the board opens by itself shows the same pixels as one opened by a tap', { skip: !chromeInstalled }, async () => {
  await withTab(async (run, load, shot) => {
    // The head and the band, without the body's scroll bar, which fades as it pleases.
    const top = { x: 0, y: 71, width: 420, height: 110, scale: 1 };
    await load(page({ open: 'tap' }));
    const tapped = await shot(top);
    await load(page({ open: 'auto' }));
    assert.ok(await shot(top) === tapped, 'the two ways of opening differ');
  });
});
