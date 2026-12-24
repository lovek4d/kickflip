// docs/adr/2026-12-08-0030-confirmations-are-the-pages-own.md: BoardDialogs.confirm and notice draw a centred card
// over the dimmed page in a real Chrome, and answer by its buttons, its keys, a tap outside and an aborted signal.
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

// A page with a Done button whose tap asks, as a card's does, and a document Escape listener standing for the drawer's.
async function load({ width = 390, height = 700 } = {}) {
  const file = path.join(tempDir('in-page-confirm-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${colors}"><link rel="stylesheet" href="${pub}style.css"></head><body>
<button id="done">Done</button>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script><script src="${pub}dialogs.js"></script><script>
window.answers = [];
window.escapes = 0;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) window.escapes++; });
// Each asks and returns nothing, so an evaluate never waits on the owner's answer; the answer lands in answers.
window.ask = (message, opts) => { BoardDialogs.confirm(message, opts).then((a) => { window.answers.push(a); }); };
window.tell = (message) => { BoardDialogs.notice(message).then((a) => { window.answers.push(a === undefined ? 'dismissed' : a); }); };
document.getElementById('done').addEventListener('click', () => ask('Done T-1149? It moves to Done and Claude stops work on it.'));
window.card = () => {
  const d = document.querySelector('dialog.confirm-modal[open]');
  if (!d) return null;
  const box = d.querySelector('.confirm-card').getBoundingClientRect();
  return { role: d.getAttribute('role'), message: d.querySelector('.confirm-message').textContent,
    buttons: [...d.querySelectorAll('button')].map((b) => b.textContent), active: document.activeElement.textContent,
    centre: [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)], width: Math.round(box.width),
    dim: getComputedStyle(d, '::backdrop').backgroundColor };
};
// Resolves once no card is in the page: a link's card closes after its click.
window.cardGone = () =>new Promise((resolve) => {
  if (!card()) return resolve();
  new MutationObserver((_, seen) => { if (!card()) { seen.disconnect(); resolve(); } }).observe(document.body, { childList: true });
});
window.ready = true;
</script></body></html>`);
  const tab = await openTab(chrome.port);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.cdp('Page.enable');
  const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); });
  await tab.cdp('Page.navigate', { url: `file://${file}` });
  await loaded;
  const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  assert.equal(await run('window.ready'), true);
  const CODES = { Escape: 27, Enter: 13 };
  return {
    run,
    card: () => run('card()'),
    answers: () => run('window.answers'),
    key: async (key) => {
      for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: CODES[key], ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
    },
    repeatEnter: () => tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', autoRepeat: true }),
    tap: async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    },
    tapButton: async (words) => {
      const [x, y] = await run(`(() => { const b = [...document.querySelectorAll('dialog.confirm-modal[open] button')].find((b) => b.textContent === ${JSON.stringify(words)}); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    },
    // A frame: by then the card has answered and its promise's then has written the answer.
    settle: () => run('new Promise((r) => requestAnimationFrame(() => r()))'),
    close: () => tab.close(),
  };
}

test('a tapped Done asks in a centred card over the dimmed page, focused on its OK; Enter answers yes and focus goes back to Done', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`document.getElementById('done').focus(); document.getElementById('done').click()`);
    const card = await p.card();
    assert.equal(card.role, 'dialog');
    assert.equal(card.message, 'Done T-1149? It moves to Done and Claude stops work on it.');
    assert.deepEqual(card.buttons, ['Cancel', 'OK']);
    assert.equal(card.active, 'OK', 'the confirm button takes the focus');
    assert.deepEqual(card.centre, [195, 350], 'centred on the phone');
    assert.ok(card.width <= 380, `at most 380 wide, was ${card.width}`);
    assert.notEqual(card.dim, 'rgba(0, 0, 0, 0)', 'the page beneath is dimmed');
    await p.key('Enter');
    await p.settle();
    assert.equal(await p.card(), null, 'the card closed');
    assert.deepEqual(await p.answers(), [true]);
    assert.equal(await p.run('document.activeElement.id'), 'done', 'focus is back on the tapped button');
  } finally { await p.close(); }
});

test('Cancel, Escape and a tap on the dim area each answer no; Escape goes no further than the card', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, height: 800 });
  try {
    await p.run(`ask('Delete this message? Claude will skip it.')`);
    assert.deepEqual((await p.card()).centre, [640, 400], 'centred on the desktop');
    await p.tapButton('Cancel');
    await p.settle();
    await p.run(`ask('Delete this message? Claude will skip it.')`);
    await p.key('Escape');
    await p.settle();
    assert.equal(await p.run('window.escapes'), 0, 'the drawer under the card never hears the Escape');
    await p.run(`ask('Delete this message? Claude will skip it.')`);
    await p.tap(20, 20);
    await p.settle();
    assert.equal(await p.card(), null);
    assert.deepEqual(await p.answers(), [false, false, false]);
  } finally { await p.close(); }
});

test('a title heads the card, a long list after the message scrolls with the buttons in view, and a tapped link answers no and opens', { skip: !chromeInstalled }, async () => {
  const p = await load({ height: 500 });
  try {
    await p.run(`ask('Builds keep running.', { title: 'Restart Orchestrator?', ok: 'Restart', after: '<ul class="confirm-list"><li>Orchestrator, on <a href="#selectedCard=work%2FA1">A1</a></li>' + '<li>Helper: read the logs</li>'.repeat(30) + '</ul>' })`);
    const drawn = await p.run(`(() => { const d = document.querySelector('dialog.confirm-modal'); const list = d.querySelector('.confirm-list'); const line = d.querySelector('.confirm-message');
      return { title: d.querySelector('.confirm-title').textContent, labelled: d.getAttribute('aria-labelledby'), scrolls: list.scrollHeight > list.clientHeight,
        line: line.scrollHeight <= line.clientHeight, ok: d.querySelector('[data-confirm-yes]').getBoundingClientRect().bottom <= innerHeight }; })()`);
    assert.deepEqual(drawn, { title: 'Restart Orchestrator?', labelled: 'confirmTitle', scrolls: true, line: true, ok: true });
    const [x, y] = await p.run(`(() => { const r = document.querySelector('.confirm-list a').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await p.tap(x, y);
    await p.run('cardGone()');
    assert.equal(await p.card(), null, 'the card closed');
    assert.deepEqual(await p.answers(), [false]);
    assert.equal(await p.run('location.hash'), '#selectedCard=work%2FA1');
    await p.run(`ask('Builds keep running.', { after: '<a href="#selectedCard=work%2FB2">B2</a>' }); document.querySelector('.confirm-card a').focus()`);
    await p.key('Enter');
    await p.run('cardGone()');
    assert.deepEqual(await p.answers(), [false, false],'Enter on a focused link opens it and confirms nothing');
    assert.equal(await p.run('location.hash'), '#selectedCard=work%2FB2');
  } finally { await p.close(); }
});

test("a caller's labels name the buttons; Enter on the focused Cancel answers no", { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`ask('Stop node server.mjs (pid 4821)? It ends the process and anything it’s doing.', { ok: 'Stop process', cancel: 'Keep running' })`);
    assert.deepEqual((await p.card()).buttons, ['Keep running', 'Stop process']);
    await p.run(`[...document.querySelectorAll('dialog.confirm-modal button')].find((b) => b.textContent === 'Keep running').focus()`);
    await p.key('Enter');
    await p.settle();
    assert.deepEqual(await p.answers(), [false]);
  } finally { await p.close(); }
});

test('a repeat of the Enter that opened the card answers nothing; a fresh Enter does', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`ask('Start T-1149?')`);
    await p.repeatEnter();
    await p.settle();
    assert.ok(await p.card(), 'still open');
    await p.key('Enter');
    await p.settle();
    assert.deepEqual(await p.answers(), [true]);
  } finally { await p.close(); }
});

test('an aborted signal closes the open card as a no, and one already aborted answers no without asking', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`window.controller = new AbortController(); ask('Start T-1149?', { signal: controller.signal })`);
    assert.ok(await p.card());
    await p.run('controller.abort()');
    await p.settle();
    assert.equal(await p.card(), null);
    await p.run(`ask('Never shown?', { signal: controller.signal })`);
    assert.equal(await p.card(), null, 'nothing drawn');
    await p.settle();
    assert.deepEqual(await p.answers(), [false, false]);
  } finally { await p.close(); }
});

test('one card at a time: a second ask answers the first no and takes its place', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`ask('First?'); ask('Second?')`);
    await p.settle();
    assert.equal(await p.run(`document.querySelectorAll('dialog.confirm-modal').length`), 1);
    assert.equal((await p.card()).message, 'Second?');
    await p.tapButton('OK');
    await p.settle();
    assert.deepEqual(await p.answers(), [false, true]);
  } finally { await p.close(); }
});

test('a notice is the same card with one OK, read as an alert, and resolves once dismissed', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run(`tell('The hub did not answer. Restart it by hand with kickflip hub restart.')`);
    const card = await p.card();
    assert.deepEqual([card.role, card.buttons, card.active], ['alertdialog', ['OK'], 'OK']);
    assert.deepEqual(await p.answers(), [], 'waits for the owner');
    await p.key('Escape');
    await p.settle();
    assert.equal(await p.card(), null);
    assert.deepEqual(await p.answers(), ['dismissed']);
  } finally { await p.close(); }
});
