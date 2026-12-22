// A one-finger drag on an open modal sheet never moves the board behind it, keyboard up included ([The board stays still behind an open sheet at every width](../docs/adr/2026-12-19-2230-the-board-stays-still-behind-an-open-sheet-at-every-width.md)).
// An iPhone with its keyboard up keeps the page scrollable whatever the html lock or a scroller's overscroll-behavior says, so the page here has both turned off.
// Real touch input over the DevTools protocol, in a real Chrome, on a board long enough to scroll.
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
// Returns once the page has painted three frames, so a scroll has been applied.
const settle = (tab) => tab.cdp('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))', awaitPromise: true });

const FIXTURE = (text) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"><style>html { overflow: visible !important; } .sheet, .sheet * { overscroll-behavior: auto !important; }</style></head>
<body class="view-board"><div class="split"><main><div style="height:5000px">the board</div></main><aside id="boardPane" class="board-pane"></aside></div>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script><script src="${pub}draft-box.js"></script><script src="${pub}new-task.js"></script>
<script>document.body.insertAdjacentHTML('beforeend', BoardNewTask.markup());
document.documentElement.scrollTop = 1000; const s = document.getElementById('sheet'); s.style.animation = 'none';
s.classList.add('keyboard-sheet');
BoardUI.swipeToDismiss(s);
document.getElementById('askText').value = ${JSON.stringify(text)};
s.showModal();
document.title = 'ready';</script></body></html>`;

const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');

// [name, the element to drag on, its text, how far it is scrolled first, the finger's moves in y: negative is up]
const CASES = [
  ['an empty text box, up', '#askText', '', 0, -80],
  ['an empty text box, down', '#askText', '', 0, 80],
  ['a short text, up', '#askText', 'a short note', 0, -80],
  ['a short text, down', '#askText', 'a short note', 0, 80],
  ['a long text at its top, down', '#askText', long, 0, 80],
  ['a long text at its bottom, up', '#askText', long, 1e6, -80],
  ['the sheet outside its text box, up', '.sheet-head', '', 0, -80],
  ['the sheet outside its text box, down', '.sheet-head', '', 0, 80],
];

// Runs fn with a phone-sized tab showing the fixture with text.
async function onPhone(text, fn) {
  const file = path.join(tempDir('sheet-touch-'), 'page.html');
  fs.writeFileSync(file, FIXTURE(text));
  const chrome = await startChrome(tempDir('sheet-touch-chrome-'), ['--allow-file-access-from-files']);
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: true });
    await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await load(tab, `file://${file}`);
    await fn({ tab, ev });
  } finally { await tab.close(); await chrome.stop(); }
}
// The middle of an element, near its top for a tall one.
const centreOf = async (ev, selector) => JSON.parse(await ev(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }); })()`));
// One finger down at (x, y), moving by dy in steps, held still, and up. The events carry their own times, so a busy host
// cannot space them unevenly, and the hold leaves Chrome no speed to coast on: coasting can run a scroll backwards.
async function drag(tab, { x, y }, dy) {
  const start = Date.now() / 1000;
  const send = (type, ms, ...at) => tab.cdp('Input.dispatchTouchEvent', { type, timestamp: start + ms / 1000, touchPoints: at.map((point) => ({ x, y: point, id: 1 })) });
  await send('touchStart', 0, y);
  for (let i = 1; i <= 8; i++) await send('touchMove', i * 16, y + (dy * i) / 8);
  await send('touchEnd', 8 * 16 + 100);
}
const BOARD_TOP = 'document.documentElement.scrollTop';

// The harness's control: with no sheet open, the same drag scrolls the board, so the cases below that leave it still are real.
test('a finger drag on the board with no sheet open scrolls it', { skip: !chromeInstalled }, async () => {
  await onPhone('', async ({ tab, ev }) => {
    await ev(`document.getElementById('sheet').close()`);
    const before = await ev(BOARD_TOP);
    await drag(tab, { x: 200, y: 300 }, -150);
    await settle(tab);
    assert.ok(await ev(BOARD_TOP) > before, 'the board scrolled');
  });
});

for (const [name, selector, text, scrollTo, dy] of CASES) {
  test(`a finger on ${name} leaves the board where it is`, { skip: !chromeInstalled }, async () => {
    await onPhone(text, async ({ tab, ev }) => {
      const before = await ev(BOARD_TOP);
      await ev(`document.querySelector('${selector}').scrollTop = ${scrollTo}`);
      await drag(tab, await centreOf(ev, selector), dy);
      await settle(tab);
      const after = await ev(BOARD_TOP);
      assert.equal(after, before, `the board moved from ${before} to ${after}`);
    });
  });
}

test('a long text in its middle still scrolls under a finger, and the board stays', { skip: !chromeInstalled }, async () => {
  await onPhone(long, async ({ tab, ev }) => {
    await ev(`document.getElementById('askText').scrollTop = 100`);
    const before = await ev(BOARD_TOP);
    for (const dy of [-60, 60]) {
      const text = await ev(`document.getElementById('askText').scrollTop`);
      await drag(tab, await centreOf(ev, '#askText'), dy);
      await settle(tab);
      assert.notEqual(await ev(`document.getElementById('askText').scrollTop`), text, `the text did not scroll for a drag of ${dy}`);
    }
    assert.equal(await ev(BOARD_TOP), before, 'the board moved');
  });
});

test('a swipe down from the sheet head still closes the sheet', { skip: !chromeInstalled }, async () => {
  await onPhone('', async ({ tab, ev }) => {
    await drag(tab, await centreOf(ev, '.sheet-head'), 300);
    await settle(tab);
    assert.equal(await ev(`document.getElementById('sheet').open`), false);
  });
});
