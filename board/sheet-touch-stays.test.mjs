// A one-finger drag on an open modal sheet never moves the board behind it, keyboard up included ([The board stays still behind an open sheet at every width](../docs/adr/2026-12-19-2230-the-board-stays-still-behind-an-open-sheet-at-every-width.md)).
// An iPhone with its keyboard up keeps the page scrollable whatever the html lock or a scroller's overscroll-behavior says, so the page here has both turned off.
// Real touch input over the DevTools protocol, in a real Chrome, on a board long enough to scroll.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromeInstalled } from '../shared/test-helpers.mjs';
import { phoneChrome, settle, centreOf, drag } from './phone-page.mjs';

const onPhonePage = phoneChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));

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
const onPhone = (text, fn) => onPhonePage(FIXTURE(text), fn);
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
