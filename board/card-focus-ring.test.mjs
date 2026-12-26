// A card's header takes the board's accent focus ring, as a lane header does, in place of the browser default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { untilInPage } from '../shared/page-wait.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const colors = fileURLToPath(new URL('../shared/colors.css', import.meta.url));

test('a focused card header draws the accent ring, and a lane header draws the same', { skip: !chromeInstalled }, async () => {
  const file = path.join(tempDir('card-ring-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><link rel="stylesheet" href="${colors}"><link rel="stylesheet" href="${pub}style.css"></head><body>
<details class="lane"><summary id="lane">lane</summary></details><div class="item"><details><summary id="card">card</summary></details></div>
<details class="item"><summary id="item">item</summary></details></body></html>`);
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(null); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    // A key press first, so a focus afterwards matches :focus-visible.
    await tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    await tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    const ring = (id) => run(`(() => { const el = document.getElementById('${id}'); el.focus(); const s = getComputedStyle(el); return [el.matches(':focus-visible'), s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset].join(' '); })()`);
    const lane = await ring('lane');
    assert.match(lane, /^true solid 2px /);
    assert.equal(await ring('item'), lane, 'the card header takes the lane header ring');
  } finally { await tab.close(); }
});

// [A focus outline shows only while the owner moves by keyboard](../docs/adr/2026-12-26-1305-a-focus-outline-shows-only-while-moving-by-keyboard.md):
// real taps and a real Tab, with the board's sheets and styles. After a tap a phone's browser can take focus moved by
// code for the keyboard's, so every such move here asks for that guess.
test('a tap opens and closes a sheet and nothing has an outline but the text box, then Tab shows one', { skip: !chromeInstalled }, async () => {
  const file = path.join(tempDir('tap-ring-'), 'page.html');
  const styles = [colors, ...['base', 'cards', 'threads', 'sheets', 'questions'].map((f) => `${pub}${f}.css`)];
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
${styles.map((f) => `<link rel="stylesheet" href="${f}">`).join('')}<style>*, ::backdrop { animation: none !important; transition: none !important; }</style></head><body>
<details class="item"><summary id="card">card <button type="button" id="start">Start</button></summary></details>
<script>
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (options) { focus.call(this, { ...options, focusVisible: true }); };
</script>
${['keyboard-focus', 'ui-icon-text', 'ui', 'ui-sheet'].map((f) => `<script src="${pub}${f}.js"></script>`).join('')}
<script>
  start.onclick = (ev) => {
    ev.preventDefault();
    card.focus();
    window.sheet = BoardUI.makeSheet({ labelledBy: 'headT', html: BoardUI.sheetHead({ id: 'headT', title: 'Start', close: 'data-close', focus: true })
      + '<div class="view-questions"><label class="opt" id="opt"><input type="radio" id="radio"><span>Yes</span></label><textarea id="box"></textarea></div>' });
    const x = sheet.querySelector('[data-close]');
    x.id = 'shut';
    x.onclick = () => BoardUI.closeSheet(sheet, (ms, fn) => fn());
  };
  // Every element drawing an outline.
  window.outlined = () => [...document.querySelectorAll('body *')].filter((el) => { const s = getComputedStyle(el); return el.getClientRects().length && s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0; })
    .map((el) => el.id || el.localName);
  // The focus moved by code onto id, as a sheet or a tap moves it.
  window.moveTo = (id) => { const el = document.getElementById(id); el.blur(); el.focus(); return outlined(); };
</script></body></html>`);
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(null); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const tap = async (id) => {
      const at = await run(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.left + 4, y: r.top + 4 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    };
    const key = async (name, code) => {
      for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
    };

    await tap('start');
    assert.deepEqual(await run('outlined()'), [], 'the sheet opened');
    assert.deepEqual(await run(`moveTo('headT')`), [], 'its header');
    assert.deepEqual(await run(`moveTo('shut')`), [], 'its ✕');
    assert.deepEqual(await run(`moveTo('radio')`), [], 'an option, neither itself nor its row');
    assert.deepEqual(await run(`moveTo('box')`), ['box'], 'a text box keeps its outline');
    await tap('shut');
    // Chrome tells of a dialog's close on its next frame, and makeSheet gives the focus back then.
    await tab.cdp('Runtime.evaluate', { expression: untilInPage(`!document.querySelector('dialog')`), awaitPromise: true });
    assert.deepEqual(await run('[document.activeElement.id, outlined()]'), ['card', []], 'closed, the card has the focus back');

    await key('Tab', 9);
    assert.deepEqual(await run('[document.activeElement.id, outlined()]'), ['start', ['start']], 'Tab shows it');
    assert.deepEqual(await run(`moveTo('card')`), ['card'], 'and code moving the focus then does');
    await tap('start');
    assert.deepEqual(await run(`moveTo('headT')`), [], 'after a tap, none');
    await key('Tab', 9);
    assert.deepEqual(await run(`moveTo('headT')`), [], 'a header shows none even by keyboard');
    assert.deepEqual(await run(`moveTo('radio')`), ['opt'], 'an option’s row does');
  } finally { await tab.close(); }
});
