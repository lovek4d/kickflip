// A wheel over a sheet, or over its text box, never moves the board behind it ([The board stays still behind an open sheet at every width](../docs/adr/2026-12-19-2230-the-board-stays-still-behind-an-open-sheet-at-every-width.md)).
// Real wheel input over the DevTools protocol, in a real Chrome, on a board long enough to scroll.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled } from '../shared/test-helpers.mjs';
import { startChrome, openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const pub = fileURLToPath(new URL('./public/', import.meta.url));

// Navigates the tab and returns once the page's load event has fired.
async function load(tab, url) {
  const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
  await tab.cdp('Page.enable');
  await tab.cdp('Page.navigate', { url });
  await loaded;
}
// Returns once the page has painted three frames, so a wheel's scroll has been applied.
const settle = (tab) => tab.cdp('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))', awaitPromise: true });

const FIXTURE = (text) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board"><div class="split"><main><div style="height:5000px">the board</div></main><aside id="boardPane" class="board-pane"></aside></div>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script><script src="${pub}draft-box.js"></script><script src="${pub}new-task.js"></script>
<script>document.body.insertAdjacentHTML('beforeend', BoardNewTask.markup());
document.documentElement.scrollTop = 1000; document.querySelector('main').scrollTop = 1000; const s = document.getElementById('sheet'); s.style.animation = 'none';
if (innerWidth < 700) s.classList.add('keyboard-sheet');
document.getElementById('askText').value = ${JSON.stringify(text)};
s.showModal();
document.title = 'ready';</script></body></html>`;

// How far the board is scrolled: from 900px its column (main) scrolls and the window never does; below, the window does.
const BOARD_TOP = `(innerWidth >= 900 ? document.querySelector('main').scrollTop : document.documentElement.scrollTop)`;
const long =Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');

// [name, the box to wheel over, its text, how far it is scrolled first, the wheel's deltaY]
const CASES = [
  ['an empty text box', '#askText', '', 0, 120],
  ['an empty text box, wheeled up', '#askText', '', 0, -120],
  ['a long text at its top, wheeled up', '#askText', long, 0, -120],
  ['a long text at its bottom, wheeled down', '#askText', long, 1e6, 120],
  ['the sheet outside its text box', '.sheet-head', '', 0, 120],
];

// The harness's control: the same wheel scrolls the board when no sheet is open, so the cases below that leave it still are real.
test('at 1280px a wheel over the board with no sheet open scrolls it', { skip: !chromeInstalled }, async () => {
  const dir = tempDir('sheet-scroll-');
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, FIXTURE(''));
  const chrome = await startChrome(tempDir('sheet-scroll-chrome-'), ['--allow-file-access-from-files']);
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 700, deviceScaleFactor: 1, mobile: false });
    await load(tab, `file://${file}`);
    await ev(`document.getElementById('sheet').close()`);
    const before = await ev(BOARD_TOP);
    for (let i = 0; i < 3; i++) await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 50, y: 100, deltaX: 0, deltaY: 120 });
    await settle(tab);
    assert.ok(await ev(BOARD_TOP) > before, 'the board scrolled');
  } finally { await tab.close(); await chrome.stop(); }
});

// The Hub page has no scrolling column: the window scrolls, so a wheel over the dimmed area beside a sheet must not move it, and opening the sheet must not shift the page sideways.
const HUB_FIXTURE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"></head>
<body><div class="hub-view view-hub" id="edge" style="height:5000px">the hub page</div>
<dialog id="sheet" class="sheet"><div class="sheet-head">a sheet</div></dialog>
<script>document.documentElement.scrollTop = 1000; document.getElementById('sheet').style.animation = 'none'; document.title = 'ready';</script></body></html>`;

test('at 1280px a wheel over the dimmed area beside a sheet leaves the Hub page where it is, and the page does not shift', { skip: !chromeInstalled }, async () => {
  const dir = tempDir('sheet-scroll-');
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, HUB_FIXTURE);
  const chrome = await startChrome(tempDir('sheet-scroll-chrome-'), ['--allow-file-access-from-files']);
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 700, deviceScaleFactor: 1, mobile: false });
    await load(tab, `file://${file}`);
    const widthBefore = await ev(`document.getElementById('edge').getBoundingClientRect().width`);
    await ev(`document.getElementById('sheet').showModal()`);
    const widthOpen = await ev(`document.getElementById('edge').getBoundingClientRect().width`);
    const before = await ev('document.documentElement.scrollTop');
    for (let i = 0; i < 3; i++) await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 20, y: 100, deltaX: 0, deltaY: 120 });
    await settle(tab);
    assert.equal(await ev('document.documentElement.scrollTop'), before, 'the Hub page moved');
    assert.equal(widthOpen, widthBefore, 'the page shifted sideways as the sheet opened');
  } finally { await tab.close(); await chrome.stop(); }
});

for (const width of [1280, 390]) {
  for (const [name, selector, text, scrollTo, deltaY] of CASES) {
    test(`at ${width}px a wheel over ${name} leaves the board where it is`, { skip: !chromeInstalled }, async () => {
      const dir = tempDir('sheet-scroll-');
      const file = path.join(dir, 'page.html');
      fs.writeFileSync(file, FIXTURE(text));
      const chrome = await startChrome(tempDir('sheet-scroll-chrome-'), ['--allow-file-access-from-files']);
      const tab = await openTab(chrome.port);
      try {
        const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
        await load(tab, `file://${file}`);
        const before = await ev(BOARD_TOP);
        await ev(`document.querySelector('${selector}').scrollTop = ${scrollTo}`);
        const at = JSON.parse(await ev(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }); })()`));
        for (let i = 0; i < 3; i++) await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY });
        await settle(tab);
        const after = await ev(BOARD_TOP);
        assert.equal(after, before, `the board moved from ${before} to ${after}`);
      } finally { await tab.close(); await chrome.stop(); }
    });
  }
}
