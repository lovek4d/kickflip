// docs/adr/2026-12-25-0241-sheets-stack-and-only-a-sheet-replaces-one-that-opened-by-itself.md: in a real page with
// style.css, whatever the owner opens stacks, wherever the tap was; a sheet takes the place of one that opened by
// itself and a modal replaces nothing; an auto-open does nothing over the owner's; reopening a lower sheet moves it to
// the top; the sheets beneath show as peek strips, scaled back, and each closes by a pull down once it is on top.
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

// Three standard sheets, each closing through its own cancel as a view's does and dragging to dismiss, a button inside
// each that opens the next (c's reopens a), and a board button behind them. modal: whether openSheet shows them modal.
const SHEET = (id, to) => `<dialog id="${id}" class="sheet reader-sheet"><div class="sheet-head"><h2>Sheet ${id}</h2></div>
<p><button id="${id}To" data-to="${to}">open ${to}</button></p></dialog>`;
// still: the page plays no animation of its own accord, which a test of what the stylesheet plays leaves out.
async function load({ width = 390, height = 760, modal = true, still = true } = {}) {
  const file = path.join(tempDir('stack-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css">${still ? '<style>*, ::backdrop { animation: none !important; }</style>' : ''}</head><body><button id="board" style="position:fixed;left:10px;top:200px">board</button>
${SHEET('a', 'b')}${SHEET('b', 'c')}${SHEET('c', 'a')}
<dialog id="m" class="settings-modal"><div class="sheet-head"><h2>Settings</h2></div><p>body</p></dialog>
<dialog id="n" class="settings-modal"><div class="sheet-head"><h2>Sign in a device</h2></div><p>pin</p></dialog>
<script src="${pub}ui-icon-text.js"></script><script src="${pub}ui.js"></script><script src="${pub}ui-sheet.js"></script><script>
const later = (ms, fn) => fn();
const open = (el, opts) => BoardUI.openSheet(el, { modal: ${modal}, ...opts });
for (const el of [m, n]) {
  el.addEventListener('cancel', (ev) => { ev.preventDefault(); BoardUI.closeSheet(el, later); });
  el.addEventListener('click', (ev) => { if (BoardUI.onBackdrop(ev, el) && BoardUI.outsideBox(ev, el)) BoardUI.closeSheet(el, later); });
}
for (const el of [a, b, c]) {
  el.addEventListener('cancel', (ev) => { ev.preventDefault(); BoardUI.closeSheet(el, later); });
  el.querySelector('button').addEventListener('click', (ev) => open(document.getElementById(ev.target.dataset.to)));
  BoardUI.swipeToDismiss(el);
}
board.addEventListener('click', () => open(b));
window.state = () => ({ open: BoardUI.openSheets().map((s) => s.id), anchored: BoardUI.anchored() });
window.box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, bottom: r.bottom }; };
window.ready = true;
</script></body></html>`);
  const tab = await openTab(chrome.port);
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 });
  await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await tab.cdp('Page.enable');
  const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); });
  await tab.cdp('Page.navigate', { url: `file://${file}` });
  await loaded;
  const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  assert.equal(await run('window.ready'), true);
  const tapAt = async (x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  return {
    run,
    tab,
    state: () => run('state()'),
    box: (id) => run(`box('${id}')`),
    tapAt,
    // A real click in the middle of the element.
    tap: async (selector) => {
      const r = await run(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await tapAt(r.x, r.y);
    },
    escape: async () => {
      for (const type of ['keyDown', 'keyUp']) await tab.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    },
    // A finger on the sheet's head, pulled down by `by`.
    pull: async (id, by = 400) => {
      const r = await run(`box('${id}')`);
      const x = r.left + r.width / 2;
      const y = r.top + 12;
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let d = 20; d <= by; d += 40) await tab.cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + d }] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    close: () => tab.close(),
  };
}

const openDialogs = (p) => p.run(`[...document.querySelectorAll('dialog[open]')].map((d) => d.id)`);

// From 900px the stylesheet names the reader sheet's slide by where it opens, in the pane or folded onto the board.
for (const [width, folded] of /** @type {[number, boolean][]} */ ([[390, false], [1280, false], [1280, true]])) {
  test(`with reduced motion, at ${width}${folded ? ' with the pane folded' : ''} a sheet opens with no slide`, { skip: !chromeInstalled }, async () => {
    const p = await load({ width, still: false });
    try {
      await p.run(`document.documentElement.classList.toggle('pane-collapsed', ${folded})`);
      assert.equal(await p.run('open(a); getComputedStyle(a).animationName'), 'none');
    } finally { await p.close(); }
  });
}

test('a second sheet by hand stacks, from inside the top one or from the board behind, and closing it shows the one beneath', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, modal: false });
  try {
    await p.run('open(a)');
    await p.tap('#board');
    assert.deepEqual((await p.state()).open, ['a', 'b'], 'a tap on the board stacked its sheet');
    await p.tap('#bTo');
    assert.deepEqual((await p.state()).open, ['a', 'b', 'c'], 'a tap inside the top sheet stacked the next');
    await p.escape();
    await p.escape();
    assert.deepEqual(await openDialogs(p), ['a']);
  } finally { await p.close(); }
});

test('a sheet lower in the stack, opened from the board, moves to the top with no second copy', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, modal: false });
  try {
    await p.run('open(b); open(c)');
    await p.tap('#board');
    assert.deepEqual((await p.state()).open, ['c', 'b']);
  } finally { await p.close(); }
});

// A modal is any sheet that is not a reader-family one: it opens over the sheet and leaves it open, however that opened.
for (const width of [390, 1280]) {
  for (const auto of [false, true]) {
    test(`at ${width}, a modal over ${auto ? 'an auto-opened' : 'a hand-opened'} sheet leaves it open, and closing it shows the sheet`, { skip: !chromeInstalled }, async () => {
      const p = await load({ width, modal: width < 900 });
      try {
        await p.run(`open(a, { auto: ${auto} })`);
        await p.run('BoardUI.openSheet(m)');
        assert.deepEqual((await p.state()).open, ['a', 'm']);
        await p.escape();
        assert.deepEqual(await openDialogs(p), ['a']);
      } finally { await p.close(); }
    });
  }
}

test('a sheet takes the place of one that opened by itself, a modal over it or not', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, modal: false });
  try {
    await p.run('open(a, { auto: true })');
    await p.tap('#board');
    assert.deepEqual([(await p.state()).open, await openDialogs(p)], [['b'], ['b']]);
    await p.escape();
    await p.run('open(a, { auto: true })');
    await p.tap('#aTo');
    assert.deepEqual((await p.state()).open, ['b'], 'from inside it too');
    await p.escape();
    await p.run('open(a, { auto: true }); BoardUI.openSheet(m); open(c)');
    assert.deepEqual((await p.state()).open, ['m', 'c']);
  } finally { await p.close(); }
});

test('a sheet opened over a modal is in reach above it, and the pane sheet is non-modal again once the modal goes', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, modal: false });
  // In the page's order, not the stack's.
  const modal = () => p.run("[...document.querySelectorAll('dialog[open]')].map((d) => [d.id, d.matches(':modal')])");
  try {
    await p.run('BoardUI.openSheet(m); open(a)');
    assert.deepEqual(await modal(), [['a', true], ['m', true]]);
    assert.equal(await p.run(`(() => { const r = document.querySelector('#aTo').getBoundingClientRect(); return document.elementFromPoint(r.left + 2, r.top + 2)?.id; })()`), 'aTo');
    await p.run('BoardUI.closeSheet(m)');
    assert.deepEqual(await modal(), [['a', false]]);
  } finally { await p.close(); }
});

test('reopening a sheet lower in the stack from inside the top moves it to the top, with no second copy', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open(a)');
    await p.tap('#aTo');
    await p.tap('#bTo');
    await p.tap('#cTo');
    assert.deepEqual((await p.state()).open, ['b', 'c', 'a'], 'c reopened a: it moved to the top, b and c stay beneath');
    await p.escape();
    assert.deepEqual((await p.state()).open, ['b', 'c'], 'one Escape closes a, and c is on top again');
  } finally { await p.close(); }
});

test('an auto-open replaces an auto sheet, and does nothing while the owner has one open', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open(a, { auto: true })');
    assert.deepEqual(await p.state(), { open: ['a'], anchored: false });
    await p.run('open(b, { auto: true })');
    assert.deepEqual(await p.state(), { open: ['b'], anchored: false }, 'the next auto-open replaced the auto sheet');
    await p.run('open(c)');
    await p.run('open(a, { auto: true })');
    assert.deepEqual(await p.state(), { open: ['c'], anchored: true }, 'over the owner’s sheet an auto-open does nothing');
    await p.escape();
    await p.run('BoardUI.openSheet(m); open(a, { auto: true })');
    assert.deepEqual((await p.state()).open, ['m'], 'nor over the owner’s modal');
  } finally { await p.close(); }
});

test('at 390, the sheets beneath show as peek strips above the top one, scaled back, and a tap on a strip closes the sheets above it', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open(a)');
    const alone = await p.box('a');
    await p.tap('#aTo');
    await p.tap('#bTo');
    const [ba, bb, bc] = [await p.box('a'), await p.box('b'), await p.box('c')];
    assert.ok(ba.top < bb.top && bb.top < bc.top, `each sheet beneath peeks above the one over it: ${ba.top} < ${bb.top} < ${bc.top}`);
    assert.ok(bc.top - ba.top >= 24, 'the strips have room to read');
    assert.ok(ba.width < bb.width && bb.width < bc.width, `deeper is scaled further back: ${ba.width} < ${bb.width} < ${bc.width}`);
    assert.equal(ba.top, alone.top, 'the bottom sheet stands where it stood alone');
    // c takes .35 of b's light, and b that much again of a's: ui-sheet.js dimPage.
    for (const [id, light] of [['a', 'brightness(0.423)'], ['b', 'brightness(0.65)'], ['c', '']]) assert.equal(await p.run(`${id}.style.filter`), light, `${id} is dimmed by the sheets over it`);
    assert.equal(await p.run(`document.documentElement.style.getPropertyValue('--page-dim')`), '0.725', 'the board by all three');
    await p.tapAt(ba.left + ba.width / 2, ba.top + 4);
    assert.deepEqual((await p.state()).open, ['a'], 'the tap on a’s strip closed b and c');
    assert.deepEqual(await p.box('a'), alone, 'alone again, a has no strip and stands as before');
  } finally { await p.close(); }
});

test('at 390, a pull down closes the top sheet, then each sheet beneath once it is on top', { skip: !chromeInstalled }, async () => {
  const p = await load();
  try {
    await p.run('open(a)');
    await p.tap('#aTo');
    await p.tap('#bTo');
    await p.pull('c');
    assert.deepEqual((await p.state()).open, ['a', 'b'], 'the pull closed c only');
    await p.pull('b');
    assert.deepEqual((await p.state()).open, ['a']);
    await p.pull('a');
    assert.deepEqual((await p.state()).open, []);
  } finally { await p.close(); }
});

// docs/adr/2026-11-25-0100-board-settings-and-repo-review-open-centred.md
test('from 900px a centred modal opens over the pane: the sheet beneath stays open and unstripped, the modal sits mid-screen', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, modal: false });
  try {
    await p.run('open(a)');
    await p.run('BoardUI.openSheet(m, { centred: true })');
    assert.deepEqual((await p.state()).open, ['a', 'm'], 'a stayed open beneath');
    assert.equal(await p.run(`document.getElementById('a').hasAttribute('data-under')`), false, 'no peek strip on the pane sheet');
    assert.equal(await p.run(`document.getElementById('m').hasAttribute('data-over')`), false);
    const box = await p.box('m');
    assert.ok(box.width <= 680, `at most 680px wide, got ${box.width}`);
    assert.ok(Math.abs(box.left + box.width / 2 - 640) < 2, 'centred across the window');
    await p.escape();
    assert.deepEqual((await p.state()).open, ['a'], 'Escape closed the modal, the card stayed');
  } finally { await p.close(); }
});

// The sign-in PIN over hub settings: a settings modal over another, at each width.
for (const width of [390, 1280]) {
  test(`at ${width}, a modal over a centred modal dims it, and a tap on the dim closes only the top one`, { skip: !chromeInstalled }, async () => {
    const p = await load({ width });
    try {
      await p.run('BoardUI.openSheet(m, { centred: true })');
      await p.run('BoardUI.openSheet(n, { centred: true })');
      assert.equal(await p.run('m.style.filter'), 'brightness(0.6)', 'the top modal dims the one beneath');
      await p.tapAt(5, 5);
      assert.deepEqual((await p.state()).open, ['m']);
    } finally { await p.close(); }
  });
}

test('a sheet opened over a centred modal stacks on it: the modal a peek strip',{ skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, modal: false });
  try {
    await p.run('BoardUI.openSheet(m, { centred: true })');
    await p.run('open(b)');
    assert.deepEqual((await p.state()).open, ['m', 'b']);
    const flag = (id, name) => p.run(`document.getElementById('${id}').hasAttribute('${name}')`);
    assert.equal(await flag('m', 'data-under'), true, 'the modal is a peek strip');
    assert.equal(await flag('b', 'data-over'), true, 'the sheet stands over the modal');
    assert.equal(await flag('b', 'data-under'), false);
  } finally { await p.close(); }
});

// docs/adr/2026-12-02-0615-a-drag-past-a-columns-minimum-collapses-it.md
test('collapsing the pane turns the open sheets into modal phone sheets in their order, restoring turns them back, and one that opened by itself closes', { skip: !chromeInstalled }, async () => {
  const p = await load({ width: 1280, height: 800, modal: false });
  try {
    const flip = (on) => p.run(`document.documentElement.classList.toggle('pane-collapsed', ${on}); document.dispatchEvent(new Event('pane-collapse'))`);
    const modal = () => p.run("[...document.querySelectorAll('dialog[open]')].map((d) => [d.id, d.matches(':modal')])");
    await p.run('open(a); open(b)');
    assert.deepEqual(await modal(), [['a', false], ['b', false]]);
    await flip(true);
    assert.deepEqual([(await p.state()).open, await modal()], [['a', 'b'], [['a', true], ['b', true]]]);
    const b = await p.box('b');
    assert.deepEqual([Math.round(b.width), Math.round(b.bottom), Math.round(b.left)], [560, 800, 360]);
    await flip(false);
    assert.deepEqual(await modal(), [['a', false], ['b', false]]);
    assert.equal(Math.round((await p.box('b')).bottom), 800);
    await p.escape();
    await p.escape();
    await p.run('open(c, { auto: true })');
    await flip(true);
    assert.deepEqual((await p.state()).open, []);
  } finally { await p.close(); }
});
