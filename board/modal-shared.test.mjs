// docs/adr/2026-12-16-1227-every-modal-is-the-one-shared-sheet.md: every modal opens and closes through the one shared sheet
// (ui-sheet.js openSheet and closeSheet) and draws its header with BoardUI.sheetHead, so Host load looks and closes as
// New task does, and a sheet opened from settings stacks on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const pub = fileURLToPath(new URL('./public/', import.meta.url));

// The raw showModal() calls, by file, and how many: the stack itself, and showApart for the two dialogs outside it by
// design, the lightbox (a full-window image, no sheet) and BoardDialogs' confirm card (it stands in for window.confirm
// and window.alert, above any sheet).
const RAW = { 'ui-sheet.js': 2 };

test('no modal opens with a raw showModal() outside the shared sheet', () => {
  const found = {};
  for (const file of fs.readdirSync(pub).filter((f) => /\.(m?js|html)$/.test(f) && !f.includes('.test.'))) {
    const n = (fs.readFileSync(path.join(pub, file), 'utf8').match(/\.showModal\(/g) || []).length;
    if (n) found[file] = n;
  }
  assert.deepEqual(found, RAW);
});

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js', 'draft-box.js', 'ui-progress-bar.js', 'ui-page-header.js', 'ui-sidebar.js', 'new-task.js']) {
  vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
}
const ui = context.BoardUI;
// A sheet's header with its ids, data- hooks and title taken out: what's left is the shape every sheet shares.
const shape = (html) => html.match(/<div class="sheet-head">.*?<\/button><\/div>/s)?.[0]
  .replace(/ (id|data-[\w-]+)(="[^"]*")?/g, '').replace(/<h2([^>]*)>.*?<\/h2>/s, '<h2$1></h2>');

test('Host load, a failed start and the shortcuts draw the header and ghost ✕ New task draws', () => {
  const newTask = shape(context.BoardNewTask.markup());
  assert.equal(newTask, '<div class="sheet-head"><h2></h2><button type="button" class="ghost" aria-label="Close">✕</button></div>');
  assert.equal(shape(ui.loadSheet(null)), newTask, 'Host load');
  assert.equal(shape(ui.failedStart({ route: 'a', title: 'A', failed: true })), newTask, 'a failed start');
  assert.equal(shape(ui.shortcuts()), newTask, 'the shortcuts');
});

test('a sheet header with a subtitle and its own close label is still the one sheetHead', () => {
  const head = ui.sheetHead({ id: 't', title: 'Linear', sub: 'Hub settings', close: 'data-x', label: 'Close Linear key' });
  assert.equal(head, '<div class="sheet-head"><div><h2 id="t">Linear</h2><p class="muted small">Hub settings</p></div>'
    + '<button type="button" class="ghost" data-x aria-label="Close Linear key">✕</button></div>');
});

test('no modal draws a header of its own: the settings modals and the Linear key use sheetHead', () => {
  const own = fs.readdirSync(pub).filter((f) => /\.(m?js|html|css)$/.test(f) && !f.includes('.test.') && /settings-head/.test(fs.readFileSync(path.join(pub, f), 'utf8')));
  assert.deepEqual(own, []);
  for (const file of ['view-settings.js', 'linear-key.js', 'view-hub-settings.js', 'view-hub.js']) {
    assert.match(fs.readFileSync(path.join(pub, file), 'utf8'), /sheetHead\(/, file);
  }
});

test('no sheet title takes a size of its own', () => {
  const css = fs.readFileSync(path.join(pub, 'sidebar.css'), 'utf8');
  assert.doesNotMatch(css, /\.sheet-head h2 \{[^}]*font-size/);
});

// A settings modal and a button in it for each sheet settings opens over itself: Change branch, a choice (Pull in
// issues) and the Linear key.
const chrome = sharedChrome();
async function load(width) {
  const file = path.join(tempDir('modal-shared-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"><link rel="stylesheet" href="${pub}sidebar.css"><style>*, ::backdrop { animation: none !important; }</style></head><body>
<dialog id="settings" class="settings-modal"><div class="sheet-head"><h2>Settings</h2></div>
<p><button id="toBranch">branch</button><button id="toChoose">choose</button><button id="toKey">key</button></p></dialog>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script>
<script src="${pub}draft-box.js"></script><script src="${pub}app-sends.js"></script><script src="${pub}draft-sends.js"></script><script src="${pub}form-drafts.js"></script>
<script src="${pub}dialogs.js"></script><script src="${pub}linear-key.js"></script><script>
settings.addEventListener('cancel', (ev) => { ev.preventDefault(); BoardUI.closeSheet(settings); });
toBranch.addEventListener('click', () => BoardDialogs.branchSheet({ repo: { github: 'o/r', branch: 'main' }, site: '/shop', save: async () => {} }));
toChoose.addEventListener('click', () => BoardDialogs.choose('Pull in 2 open issues?', 'Which?', [{ value: 'all', label: 'All' }]));
toKey.addEventListener('click', () => LinearKey.open());
BoardUI.openSheet(settings, { centred: true });
window.state = () => [...document.querySelectorAll('dialog')].filter((d) => d.open).map((d) => ({ id: d.id || d.className, over: d.hasAttribute('data-over'), under: d.hasAttribute('data-under') }));
window.ready = true;
</script></body></html>`);
  const tab = await openTab(chrome.port);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: width < 900 });
  await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await tab.cdp('Page.enable');
  const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
  await tab.cdp('Page.navigate', { url: `file://${file}` });
  await loaded;
  const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  assert.equal(await run('window.ready'), true);
  const tap = async (selector) => {
    const r = await run(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
  };
  // Escape, then wait for the top sheet's own close event.
  const escape = async () => {
    await run(`window.closed = new Promise((resolve) => [...document.querySelectorAll('dialog')].filter((d) => d.open).at(-1).addEventListener('close', resolve, { once: true })); true`);
    for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await run('window.closed.then(() => true)');
  };
  return { run, tap, escape, state: () => run('state()'), close: () => tab.close() };
}

// Whether the top sheet dims the one beneath it.
const DIMS = `document.querySelector('dialog[data-under]').style.filter.startsWith('brightness(')`;

test('on a phone, a sheet opened from settings stacks on it: dims it, settings a peek strip, Escape back to settings', { skip: !chromeInstalled }, async () => {
  const page = await load(390);
  try {
    for (const [button, top] of [['#toBranch', 'branchSheet'], ['#toChoose', 'sheet choose-sheet keyboard-sheet'], ['#toKey', 'linearKeyModal']]) {
      await page.tap(button);
      assert.deepEqual(await page.state(), [{ id: 'settings', over: false, under: true }, { id: top, over: true, under: false }], top);
      assert.equal(await page.run(DIMS), true, `${top} dims settings`);
      await page.escape();
      assert.deepEqual(await page.state(), [{ id: 'settings', over: false, under: false }], `${top} closed back to settings`);
    }
  } finally { await page.close(); }
});

test('on a desktop, a sheet opened from the centred settings opens over it and leaves it open', { skip: !chromeInstalled }, async () => {
  const page = await load(1280);
  try {
    for (const [button, top] of [['#toBranch', 'branchSheet'], ['#toChoose', 'sheet choose-sheet keyboard-sheet'], ['#toKey', 'linearKeyModal']]) {
      await page.tap(button);
      assert.deepEqual(await page.state(), [{ id: 'settings', over: false, under: true }, { id: top, over: true, under: false }], `${top}: settings a peek strip`);
      assert.equal(await page.run(DIMS), true, `${top} dims settings`);
      await page.escape();
      assert.deepEqual((await page.state()).map((s) => s.id), ['settings'], `${top} closed back to settings`);
    }
  } finally { await page.close(); }
});
