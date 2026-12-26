// With a phone's keyboard up a sheet is the part of the screen in view, and one rule closes every sheet by a swipe,
// keyboard up or down: a pull that starts with the sheet at its top closes it, one that starts lower only scrolls
// (docs/adr/2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md).
// Real touch input in a real Chrome; the keyboard is a stand-in visualViewport, shrunk and slid as an iPhone's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromeInstalled } from '../shared/test-helpers.mjs';
import { phoneChrome, settle, centreOf, drag } from './phone-page.mjs';

const onPhone = phoneChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const HEIGHT = 700; // phone-page.mjs's tab
const KEYBOARD = 300;
const GAP = 12; // the gap at a sheet's top

const rows = (n) => Array.from({ length: n }, (_, i) => `<p class="line" style="height:40px;margin:0">line ${i}</p>`).join('');
// The phones' two measures of a slid view. Chrome measures client rects from the layout viewport, which fixed boxes hang
// on; an iPhone measures them from the top of what is in view, and its scrollY moves with the view.
const BROWSERS = ['Chrome', 'an iPhone'];
const page = (browser) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}../../shared/colors.css"><link rel="stylesheet" href="${pub}style.css"><style>*, ::backdrop { animation: none !important; transition: none !important; }</style></head>
<body class="view-board"><main>the board</main>
<script>
  const iPhone = ${browser === 'an iPhone'};
  const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, offsetLeft: 0, scale: 1 });
  Object.defineProperties(vv, { pageLeft: { get: () => scrollX }, pageTop: { get: () => (iPhone ? scrollY : scrollY + vv.offsetTop) } });
  Object.defineProperty(window, 'visualViewport', { value: vv });
  const realRect = Element.prototype.getBoundingClientRect;
  if (iPhone) {
    Object.defineProperty(window, 'scrollY', { get: () => vv.offsetTop, configurable: true });
    Element.prototype.getBoundingClientRect = function () { const r = realRect.call(this); return new DOMRect(r.x, r.y - vv.offsetTop, r.width, r.height); };
  }
  window.BoardView = { part() {} };
</script>
${['ui-icon-text', 'ui', 'ui-sheet', 'dialogs', 'app-questions-sheet'].map((f) => `<script src="${pub}${f}.js"></script>`).join('')}
<script>
  const head = (id) => BoardUI.sheetHead({ id: id + 'T', title: id, close: 'data-close' });
  const foot = '<div class="sheet-actions"><button type="submit">Send</button></div>';
  document.body.insertAdjacentHTML('beforeend', \`
    <dialog class="sheet" id="long"><form>\${head('long')}<input id="longTop">${rows(30)}<textarea id="longBox"></textarea>\${foot}</form></dialog>
    <dialog class="sheet" id="short"><form>\${head('short')}<input id="shortBox">\${foot}</form></dialog>
    <dialog class="settings-modal" id="settings">\${head('settings')}<div class="settings-body">${rows(30)}<input id="settingsBox"></div><div class="settings-footer"><button>Done</button></div></dialog>
    <dialog class="sheet" id="plain"><div class="sheet-body">\${head('plain')}${rows(30)}</div></dialog>
    <dialog class="sheet reader-sheet" id="reader"><div class="reader-head"><h2>reader</h2></div><div class="reader-body">${rows(30)}<form id="reply"><textarea></textarea></form></div></dialog>\`
    + BoardQuestionsSheet.markup(' id="questions"'));
  document.querySelector('#questions .reader-body').innerHTML = '<div class="view-questions qs-body">${rows(30)}<textarea id="questionsBox"></textarea></div>';
  for (const el of document.querySelectorAll('dialog')) BoardUI.swipeToDismiss(el);
  window.open_ = (id) => BoardUI.openSheet(document.getElementById(id));
  // The keyboard covering \`covered\` px, the view slid \`slid\` px down the page.
  window.view = (covered, slid = 0) => { vv.height = innerHeight - covered; vv.offsetTop = slid; vv.dispatchEvent(new Event('resize')); };
  // Where a box stands in the tab, which the stand-in never slides.
  window.rect = (sel) => { const r = realRect.call(document.querySelector(sel)); return { top: r.top, bottom: r.bottom, height: r.height }; };
</script></body></html>`;
const PAGE = page('Chrome');

// Each sheet, its scroller, its head, the last thing at its foot and its box near the foot.
const SHEETS = [
  { id: 'long', scroller: '#long form', head: '#long .sheet-head', foot: '#long .sheet-actions button', box: '#longBox' },
  { id: 'settings', scroller: '#settings .settings-body', head: '#settings .sheet-head', foot: '#settings .settings-footer button', box: '#settingsBox' },
  { id: 'questions', scroller: '#questions .reader-body', head: '#questions .reader-head', foot: '#questions #send', box: '#questionsBox' },
];
const near = (a, b, words) => assert.ok(Math.abs(a - b) <= 1.5, `${words}: ${a}, not ${b}`);

for (const { id, scroller, head, foot, box } of SHEETS) {
  test(`the ${id} sheet is the part of the screen above the keyboard, and follows it as the phone slides it`, { skip: !chromeInstalled }, async () => {
    await onPhone(PAGE, async ({ ev }) => {
      await ev(`open_('${id}')`);
      const before = await ev(`rect('#${id}')`);
      for (const slid of [0, 120]) {
        await ev(`view(${KEYBOARD}, ${slid})`);
        const sheet = await ev(`rect('#${id}')`);
        near(sheet.top, slid + GAP, `its top, slid ${slid}`);
        near(sheet.bottom, slid + HEIGHT - KEYBOARD, `its bottom, slid ${slid}`);
        await ev(`document.querySelector('${scroller}').scrollTop = 300`);
        const [top, bottom] = [await ev(`rect('${head}')`), await ev(`rect('${foot}')`)];
        assert.ok(top.top >= sheet.top - 1 && top.bottom < sheet.bottom, 'its head stays in view while scrolled');
        assert.ok(bottom.top > top.bottom && bottom.bottom <= sheet.bottom, 'its button stays in view while scrolled');
      }
      await ev('view(0)');
      assert.deepEqual(await ev(`rect('#${id}')`), before, 'the keyboard gone, it is as it was');
    });
  });

  test(`the box typed in on the ${id} sheet comes into view as the keyboard opens, and a scroll away from it stays`, { skip: !chromeInstalled }, async () => {
    await onPhone(PAGE, async ({ ev }) => {
      await ev(`open_('${id}')`);
      await ev(`document.querySelector('${box}').focus({ preventScroll: true })`);
      await ev(`view(${KEYBOARD})`);
      const [field, top, bottom] = [await ev(`rect('${box}')`), await ev(`rect('${head}')`), await ev(`rect('${foot}')`)];
      assert.ok(field.top >= top.bottom && field.bottom <= bottom.top, `the box (${field.top} to ${field.bottom}) shows between the head and the foot`);
      await ev(`document.querySelector('${scroller}').scrollTop = 0`);
      await ev('vv.offsetTop = 40; vv.dispatchEvent(new Event("scroll"))');
      assert.equal(await ev(`document.querySelector('${scroller}').scrollTop`), 0);
    });
  });

  for (const keyboard of [0, KEYBOARD]) {
    const when = `keyboard ${keyboard ? 'up' : 'down'}`;
    const opened = (fn) => onPhone(PAGE, async ({ tab, ev }) => {
      await ev(`open_('${id}')`);
      await ev(`view(${keyboard})`);
      const pull = async (from, dy = 220) => { await drag(tab, from, dy); await settle(tab); return ev(`document.getElementById('${id}').open`); };
      const middle = async () => { const r = await ev(`rect('#${id}')`); return { x: 200, y: r.top + 130 }; };
      const scrolled = () => ev(`document.querySelector('${scroller}').scrollTop`);
      await fn({ ev, pull, middle, scrolled });
    });

    test(`a pull on the ${id} sheet at its top closes it, ${when}`, { skip: !chromeInstalled }, () => opened(async ({ pull, middle }) => {
      assert.equal(await pull(await middle()), false);
    }));

    test(`a pull on the ${id} sheet scrolled down only scrolls it to its top, and the next closes it, ${when}`, { skip: !chromeInstalled }, () => opened(async ({ ev, pull, middle, scrolled }) => {
      await ev(`document.querySelector('${scroller}').scrollTop = 60`);
      assert.equal(await pull(await middle()), true, 'the first pull leaves it open');
      assert.equal(await scrolled(), 0, 'and scrolls it to its top');
      assert.equal(await ev(`document.getElementById('${id}').style.transform`), '', 'the sheet did not move');
      assert.equal(await pull(await middle()), false, 'the next closes it');
    }));

    test(`a pull on the ${id} sheet's head closes it, scrolled down too, ${when}`, { skip: !chromeInstalled }, () => opened(async ({ ev, pull }) => {
      // With the keyboard down the long sheet's head scrolls away with its form.
      if (id !== 'long' || keyboard) await ev(`document.querySelector('${scroller}').scrollTop = 200`);
      const r = await ev(`rect('${head}')`);
      assert.equal(await pull({ x: 60, y: r.top + r.height / 2 }), false);
    }));
  }
}

test('a short sheet keeps its own height, standing on the keyboard', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ ev }) => {
    await ev(`open_('short')`);
    const before = await ev(`rect('#short')`);
    await ev(`view(${KEYBOARD}, 50)`);
    const up = await ev(`rect('#short')`);
    near(up.bottom, HEIGHT - KEYBOARD + 50, 'its bottom');
    assert.ok(up.height <= before.height + 1, `it did not stretch: ${before.height} to ${up.height}`);
  });
});

test('a pull that starts on a text box never drags the sheet', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ tab, ev }) => {
    await ev(`open_('long')`);
    await ev(`view(${KEYBOARD})`);
    await drag(tab, await centreOf(ev, '#longTop'), 220);
    await settle(tab);
    assert.equal(await ev(`document.getElementById('long').open`), true);
  });
});

// The pulls above cover each sheet's own scroller; how far the view slid is one rule for them all.
for (const browser of BROWSERS) {
  test(`in ${browser}'s measure a pull from the top of the questions sheet's content closes it, however far the view slid`, { skip: !chromeInstalled }, async () => {
    for (const slid of [13, 150, 300]) {
      await onPhone(page(browser), async ({ tab, ev }) => {
        await ev(`open_('questions')`);
        await ev(`view(${KEYBOARD}, ${slid})`);
        const sheet = await ev(`rect('#questions')`);
        await drag(tab, { x: 200, y: sheet.top + 130 }, 220);
        await settle(tab);
        assert.equal(await ev(`document.getElementById('questions').open`), false, `slid ${slid}`);
      });
    }
  });

  // With less covered than a keyboard the sheet keeps its place, so a slid view can hide its head.
  test(`in ${browser}'s measure, while the slid view hides the sheet's top a pull does not close it; slid back, it does`, { skip: !chromeInstalled }, async () => {
    await onPhone(page(browser), async ({ tab, ev }) => {
      await ev(`open_('questions')`);
      const pull = async () => { await drag(tab, { x: 200, y: 300 }, 220); await settle(tab); return ev(`document.getElementById('questions').open`); };
      await ev(`view(55, 150)`);
      assert.equal(await pull(), true);
      await ev(`view(55, 0)`);
      assert.equal(await pull(), false);
    });
  });
}

test('a sheet with no form keeps its own scroller, above the keyboard', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ ev }) => {
    await ev(`open_('plain')`);
    for (const covered of [0, KEYBOARD]) {
      await ev(`view(${covered})`);
      const sheet = await ev(`rect('#plain')`);
      assert.ok(sheet.top >= 0 && sheet.bottom <= HEIGHT - covered + 1, `in view: ${sheet.top} to ${sheet.bottom}`);
      await ev(`document.getElementById('plain').scrollTop = 200`);
      assert.equal(await ev(`document.getElementById('plain').scrollTop`), 200, 'it scrolls its own rows');
    }
  });
});

test('a form inside a sheet\'s scrolling body is not made a scroller of its own', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ ev }) => {
    await ev(`open_('reader')`);
    await ev(`view(${KEYBOARD})`);
    assert.equal(await ev(`getComputedStyle(document.getElementById('reply')).overflowY`), 'visible');
  });
});

test('a hardware keyboard\'s bar and a pinch zoom resize nothing', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ ev }) => {
    await ev(`open_('long')`);
    const before = await ev(`rect('#long')`);
    await ev('view(55)');
    assert.deepEqual(await ev(`rect('#long')`), before);
    await ev('vv.scale = 2; view(350)');
    assert.equal(await ev(`document.getElementById('long').classList.contains('resized')`), false);
  });
});

test('a sheet over another stands a strip lower, both above the keyboard', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ ev }) => {
    await ev(`open_('settings'); open_('questions')`);
    await ev(`view(${KEYBOARD}, 80)`);
    const [under, over] = [await ev(`rect('#settings')`), await ev(`rect('#questions')`)];
    near(under.top, 80 + GAP, 'the lower one\'s top');
    near(over.top, 80 + GAP + 24, 'the upper one\'s top');
    near(over.bottom, 80 + HEIGHT - KEYBOARD, 'the upper one\'s bottom');
  });
});
