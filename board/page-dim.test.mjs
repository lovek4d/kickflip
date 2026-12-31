// docs/adr/2026-12-25-1652-nothing-we-open-puts-a-fixed-box-at-the-top-edge-of-a-phone.md: on a phone, whatever is open
// leaves the point Safari tests at the top edge clear of a fixed box and a drawn ::backdrop, while the page behind is
// dimmed, still and out of reach, and a tap outside closes it. A real Chrome, with the board's own scripts and styles.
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

// A long page scrolled past its top, with each kind of thing the board opens, and window.open.<kind>() to open one.
async function load({ width = 390, height = 700 } = {}) {
  const file = path.join(tempDir('page-dim-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${colors}"><link rel="stylesheet" href="${pub}style.css"><link rel="stylesheet" href="${pub}sidebar.css">
<style>*, ::after, ::backdrop { animation: none !important; transition: none !important; }</style></head><body class="has-sidebar">
<aside id="sidebar" class="sidebar"></aside><div id="sidebarScrim" class="sidebar-scrim"></div>
<div class="view-board"><div class="top"><a class="hub" href="#">logo</a></div><button id="behind" style="display:block;width:100%;height:4000px">the board</button></div>
<div id="pop" class="board-menu"><button type="button" class="board-menu-item">Row</button></div>
<dialog id="low" class="sheet"><div class="sheet-head"><h2>New task</h2></div><p>short</p></dialog>
<dialog id="reader" class="sheet reader-sheet"><div class="reader-head"><h2>Notes</h2></div></dialog>
<dialog id="settings" class="settings-modal"><div class="sheet-head"><h2>Settings</h2></div></dialog>
<dialog id="lightbox" class="lightbox"><img alt=""></dialog>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script><script src="${pub}popup.js"></script><script src="${pub}dialogs.js"></script><script src="${pub}ui-sidebar.js"></script><script src="${pub}sidebar.js"></script><script>
window.pressed = 0;
behind.addEventListener('click', () => { window.pressed++; });
for (const el of [low, reader, settings]) {
  el.addEventListener('cancel', (ev) => { ev.preventDefault(); BoardUI.closeSheet(el, (ms, fn) => fn()); });
  el.addEventListener('click', (ev) => { if (BoardUI.onBackdrop(ev, el) && BoardUI.outsideBox(ev, el)) BoardUI.closeSheet(el, (ms, fn) => fn()); });
  BoardUI.swipeToDismiss(el);
}
BoardUI.changes = { of: () => null, watch() {} }; // changes.js's, which the app shell loads besides
window.side = Sidebar.mount({});
window.open = { popup: () => Popup.open(pop, behind.previousElementSibling || behind), sheet: () => BoardUI.openSheet(low), reader: () => BoardUI.openSheet(reader), settings: () => BoardUI.openSheet(settings),
  confirm: () => { BoardDialogs.confirm('Really?'); }, sidebar: () => side.toggle(), lightbox: () => BoardUI.showApart(lightbox) };
// What Safari would take for a fixed header: a fixed or sticky box, or a drawn ::backdrop, over the point 4px under the
// middle of the top edge.
window.atTopEdge = () => {
  const covers = (top, bottom, left, right) => top <= 4 && bottom > 4 && left <= innerWidth / 2 && right > innerWidth / 2;
  const boxes = [...document.querySelectorAll('*')].filter((el) => {
    const s = getComputedStyle(el); const r = el.getBoundingClientRect();
    return ['fixed', 'sticky'].includes(s.position) && s.display !== 'none' && s.visibility !== 'hidden' && covers(r.top, r.bottom, r.left, r.right);
  }).map((el) => el.id || el.className);
  const drawn = [...document.querySelectorAll('dialog:modal, :popover-open')].filter((el) => {
    const s = getComputedStyle(el, '::backdrop');
    return s.display !== 'none' && !(parseFloat(s.top) > 4);
  }).map((el) => el.id + '::backdrop');
  return [...boxes, ...drawn];
};
// How dark the page is, 0 to 1: its cover's, which must lie over the whole screen, and the ground beyond the page's end.
window.dimmed = () => {
  // The cover is html's ::after, as large as html, and the drawer's is its scrim.
  const covers = [[document.documentElement, '::after'], [document.querySelector('.sidebar-scrim')]].filter(([el]) => {
    const r = el.getBoundingClientRect();
    return r.top <= 0 && r.bottom >= innerHeight && r.left <= 0 && r.right >= innerWidth;
  });
  const alpha = ([el, pseudo]) => { const s = getComputedStyle(el, pseudo); const a = /rgba\\(0, 0, 0, ([\\d.]+)\\)/.exec(s.backgroundColor); return Number(s.opacity) * (a ? Number(a[1]) : s.backgroundColor === 'rgb(0, 0, 0)' ? 1 : 0); };
  return Math.round((1 - covers.reduce((light, one) => light * (1 - alpha(one)), 1)) * 1000) / 1000;
};
window.ground = () => getComputedStyle(document.body).backgroundColor;
scrollTo(0, 300);
window.ready = true;
</script></body></html>`);
  const tab = await openTab(chrome.port);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  // Light: in the dark the page's ground is black already.
  await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await tab.cdp('Page.enable');
  const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(undefined); } }); });
  await tab.cdp('Page.navigate', { url: `file://${file}` });
  await loaded;
  const run = async (expression) => {
    const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(exceptionDetails, undefined, `${expression}: ${exceptionDetails?.exception?.description}`);
    return result.value;
  };
  assert.equal(await run('window.ready'), true);
  return {
    run,
    // Until a frame after it, by when a dialog it closed has sent its close event.
    tap: async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))');
    },
    wheel: async (x, y) => {
      await tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 200 });
      await run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))');
    },
    close: () => tab.close(),
  };
}
const OPEN = `document.querySelectorAll('dialog[open], :popover-open, .sidebar.open').length`;

// Each kind, how dark it leaves the page, and a point outside it.
/** @type {[string, number, [number, number]][]} */
const KINDS = [['sheet', 0.35, [195, 100]], ['reader', 0.35, [195, 10]], ['settings', 0.4, [195, 10]], ['confirm', 0.45, [195, 100]], ['sidebar', 0.4, [370, 300]]];
for (const [kind, dark, outside] of KINDS) {
  test(`on a phone, ${kind} open leaves the top edge clear, the page dimmed and still, and a tap outside closes it`, { skip: !chromeInstalled }, async () => {
    const p = await load();
    try {
      assert.deepEqual(await p.run('atTopEdge()'), [], 'clear with nothing open');
      const bare = await p.run('ground()');
      await p.run(`open.${kind}(); true`);
      assert.equal(await p.run(OPEN), 1);
      assert.deepEqual(await p.run('atTopEdge()'), []);
      assert.equal(await p.run('dimmed()'), dark);
      assert.notEqual(await p.run('ground()'), bare, 'the ground past the page’s end is dimmed with it');
      await p.wheel(...outside);
      assert.equal(await p.run('scrollY'), 300, 'the page stayed still');
      await p.tap(...outside);
      assert.equal(await p.run(OPEN), 0, 'the tap closed it');
      assert.equal(await p.run('window.pressed'), 0, 'the page behind took no tap');
      assert.equal(await p.run('dimmed()'), 0);
      assert.equal(await p.run('ground()'), bare);
    } finally { await p.close(); }
  });
}

test('on a phone, a popup and the image viewer leave the top edge clear', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open.popup(); true');
    assert.deepEqual(await p.run('atTopEdge()'), []);
    assert.equal(await p.run('dimmed()'), 0, 'a popup dims nothing');
    await p.run('Popup.cover(); open.lightbox(); true');
    assert.deepEqual(await p.run('atTopEdge()'), []);
    assert.equal(await p.run('dimmed()'), 0.9);
    assert.deepEqual(await p.run('(() => { const r = lightbox.getBoundingClientRect(); return [r.top, r.height]; })()'), [0, 700], 'it covers the screen');
  } finally { await p.close(); }
});

test('a tap in the sliver at the very top closes the top one only; the ones beneath are darkened by it', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open.reader(); open.settings(); open.confirm(); true');
    assert.equal(await p.run('dimmed()'), 0.785, 'each layer darkens what the ones over it left');
    const shade = (id) => p.run(`getComputedStyle(${id}).filter`);
    assert.equal(await shade('settings'), 'brightness(0.55)');
    assert.equal(await shade('reader'), 'brightness(0.33)');
    await p.tap(195, 3);
    assert.equal(await p.run(OPEN), 2, 'the confirm closed');
    assert.equal(await shade('settings'), 'none');
    await p.tap(195, 3);
    assert.deepEqual(await p.run('BoardUI.openSheets().map((s) => s.id)'), ['reader']);
    assert.equal(await p.run('window.pressed'), 0);
  } finally { await p.close(); }
});

test('a click a script makes on the page behind closes no sheet', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open.sheet(); behind.click(); true');
    assert.equal(await p.run(OPEN), 1);
    assert.equal(await p.run('window.pressed'), 1);
  } finally { await p.close(); }
});

test('a pull down lightens the page with the sheet, and a sheet taken off the page leaves no dim behind', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`open.sheet(); (() => { const touch = (type, y) => { const t = new Touch({ identifier: 1, target: low, clientY: y, screenY: y, screenX: 100, clientX: 100 });
      low.querySelector('h2').dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
      touch('touchstart', 0); touch('touchmove', low.offsetHeight / 2); })()`);
    assert.equal(await p.run('dimmed()'), 0.175, 'half way down, half as dark');
    await p.run('low.remove()');
    assert.equal(await p.run('dimmed()'), 0);
  } finally { await p.close(); }
});
