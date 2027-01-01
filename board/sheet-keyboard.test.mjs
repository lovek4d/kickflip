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

test('where the window reads short while the view is slid, a sheet still clears the keyboard\'s bar', { skip: !chromeInstalled }, async () => {
  await onPhone(PAGE, async ({ ev }) => {
    await ev(`open_('long'); document.getElementById('longBox').focus({ preventScroll: true })`);
    await ev(`view(55); Object.defineProperty(window, 'innerHeight', { value: ${HEIGHT - 55}, configurable: true }); vv.dispatchEvent(new Event('resize'))`);
    assert.equal(await ev(`document.getElementById('long').style.getPropertyValue('--kb')`), '55px');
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

// [An iPhone's Home Screen page goes back once the keyboard has closed](../docs/adr/2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md)
// The stand-in is that app as iOS has it: scrollY is where the view's top is on the page, the layout's scroll plus how far
// the view slid, and a scroll to a place puts the view back over the page. The keyboard closed, the view stays SHORT.
const SHORT = 68;
const HOME_SCREEN = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}../../shared/colors.css"><link rel="stylesheet" href="${pub}style.css"><style>*, ::backdrop { animation: none !important; transition: none !important; }</style></head>
<body class="view-board"><main style="height:3000px">the board<button id="opener" style="position:fixed;left:10px;bottom:10px">menu</button></main>
<script>
  const vv = Object.assign(new EventTarget(), { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
  const page = () => document.documentElement.scrollTop;
  Object.defineProperties(vv, { pageLeft: { get: () => scrollX }, pageTop: { get: () => page() + vv.offsetTop } });
  Object.defineProperty(window, 'visualViewport', { value: vv });
  Object.defineProperty(window, 'scrollY', { get: () => page() + vv.offsetTop, configurable: true });
  window.scrolls = [];
  window.scrollTo = (x, y) => { scrolls.push(y); vv.offsetTop = 0; document.documentElement.scrollTop = y; };
  window.found = [];
  window.Jank = { stuck: (size, more) => found.push({ size, ...more }) };
  window.standalone = true;
  Object.defineProperty(navigator, 'standalone', { get: () => window.standalone, configurable: true });
</script>
${['ui-icon-text', 'ui', 'ui-sheet', 'ui-turn', 'popup', 'shell'].map((f) => `<script src="${pub}${f}.js"></script>`).join('')}
<dialog class="sheet" id="sheet"><form><textarea id="box"></textarea></form></dialog>
<textarea id="pageBox"></textarea><iframe id="frame" srcdoc="<textarea></textarea>"></iframe><iframe id="opaque" sandbox srcdoc="<textarea></textarea>"></iframe>
<div id="menu">${rows(30)}</div>
<script>
  // The view \`covered\` px short and \`slid\` px down the layout, its top \`top\` px down the page.
  window.view = (covered, slid, top, type = 'resize') => {
    vv.height = innerHeight - covered; vv.offsetTop = slid;
    if (top !== undefined) document.documentElement.scrollTop = top - slid;
    vv.dispatchEvent(new Event(type));
  };
  window.frameBox = () => document.getElementById('frame').contentDocument.querySelector('textarea');
  // The view left \`covered\` px short and \`slid\` px down the layout, with no resize to say so.
  window.stick = (covered, slid) => Object.assign(vv, { height: innerHeight - covered, offsetTop: slid });
  // The waits a return sets are held, and later(n) runs the next n of them, with those they set in turn.
  const held = [];
  window.waits = [];
  const holding = (fn) => {
    const real = window.setTimeout;
    window.setTimeout = (next, ms) => { held.push(next); waits.push(ms); return 0; };
    try { fn(); } finally { window.setTimeout = real; }
  };
  window.comeBack = (type = 'pageshow') => {
    held.length = 0;
    waits.length = 0;
    holding(() => (type === 'visibilitychange' ? document : window).dispatchEvent(new Event(type)));
  };
  window.later = (n = Infinity) => holding(() => { for (; n > 0 && held.length; n--) held.shift()(); });
  window.holds = () => held.length;
</script></body></html>`;
const onHomeScreen = (fn) => onPhone(HOME_SCREEN, async (on) => {
  // The load's own check would else run on whatever a test has set up by then.
  await on.ev('comeBack(); later()');
  await on.ev('document.documentElement.scrollTop = 223');
  // The page hears of its own scroll a frame later.
  await settle(on.tab);
  await fn(on);
});
// The keyboard up, iOS having slid the view 166px, then closed with the view still short and slid.
const up = (ev) => ev(`view(${KEYBOARD}, 166, 223 + 166)`);
const closed = (ev, top = 223 + 166) => ev(`view(${SHORT}, ${SHORT}, ${top})`);

test('once the keyboard has closed with the view still slid, the page goes back by as far as iOS slid it', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    await ev(`BoardUI.openSheet(document.getElementById('sheet')); document.getElementById('box').focus({ preventScroll: true })`);
    await up(ev);
    await ev(`document.getElementById('box').blur()`);
    await closed(ev);
    assert.deepEqual([await ev('scrollY'), await ev('vv.offsetTop')], [223, 0]);
    // The view still reads short, and the sheet takes that for no keyboard.
    await ev(`view(${SHORT}, 0)`);
    assert.equal(await ev(`document.getElementById('sheet').style.getPropertyValue('--kb')`), '0px');
  });
});

test('typing in a box inside a frame moves nothing, though this page gets no focus event for it', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    await ev('frameBox().focus({ preventScroll: true })');
    await up(ev);
    await ev(`view(${KEYBOARD}, 200, 223 + 200, 'scroll')`);
    await ev(`view(${KEYBOARD}, 200, 223 + 200)`);
    assert.equal(await ev('scrollY'), 423);
  });
});

test('the owner\'s own scroll while typing stays, the page going back only by what iOS slid', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    await up(ev);
    await ev(`dispatchEvent(new Event('touchmove'))`);
    await ev(`view(${KEYBOARD}, 266, 489, 'scroll')`);
    await closed(ev, 489);
    assert.equal(await ev('scrollY'), 323);
  });
});

test('where iOS scrolled the page under the view as well as sliding it, the page goes back all the way', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    // A box at the very foot: the view slides by the whole keyboard, and the page by 111 more.
    await ev(`view(${KEYBOARD}, ${KEYBOARD}, 223 + ${KEYBOARD} + 111)`);
    await closed(ev, 223 + KEYBOARD + 111);
    assert.equal(await ev('scrollY'), 223);
  });
});

test('a scroll of the board\'s own while typing, such as room made above it, stays', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ tab, ev }) => {
    await up(ev);
    await ev('document.documentElement.scrollTop += 50');
    await settle(tab);
    await closed(ev, 223 + 166 + 50);
    assert.equal(await ev('scrollY'), 273);
  });
});

test('after a turn of the phone with the keyboard up, no place from the other width is gone back to, only the slide left', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ tab, ev }) => {
    await up(ev);
    await ev(`dispatchEvent(new Event('touchmove'))`);
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 700, height: HEIGHT, deviceScaleFactor: 1, mobile: true });
    await settle(tab);
    await closed(ev);
    assert.deepEqual([await ev('scrollY'), await ev('vv.offsetTop')], [389 - SHORT, 0]);
  });
});

test('in Safari, under a pinch zoom and over a hardware keyboard\'s bar, the page is left where it is', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    await ev('window.standalone = false');
    await up(ev);
    await closed(ev);
    assert.equal(await ev('scrollY'), 389, 'Safari');
    await ev('window.standalone = true; vv.scale = 2');
    await up(ev);
    await closed(ev);
    assert.equal(await ev('scrollY'), 389, 'zoomed');
    await ev('vv.scale = 1');
    await ev('view(55, 40, 263)');
    await ev('view(0, 40, 263)');
    assert.equal(await ev('scrollY'), 263, 'a bar is no keyboard');
  });
});

test('a sheet keeps its lift over a hardware keyboard\'s bar while a box is typed in, in a frame too, and none with nothing typed in', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    await ev(`BoardUI.openSheet(document.getElementById('sheet'), { modal: false })`);
    const lift = async (focus) => {
      await ev(focus);
      await ev(`view(0, 0); view(55, 0)`);
      return ev(`document.getElementById('sheet').style.getPropertyValue('--kb')`);
    };
    assert.equal(await lift(`document.getElementById('box').focus({ preventScroll: true })`), '55px', 'its own box');
    assert.equal(await lift('frameBox().focus({ preventScroll: true })'), '55px', 'a box in a frame');
    assert.equal(await lift(`document.getElementById('opaque').focus({ preventScroll: true })`), '55px', 'a frame the page cannot read');
    assert.equal(await lift('document.activeElement.blur()'), '0px', 'nothing typed in');
    assert.equal(await lift(`frameBox().focus({ preventScroll: true }); frameBox().blur()`), '0px', 'a frame with no box typed in');
  });
});

test('once the keyboard has closed, what is sized by the view takes the whole screen again', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    const height = () => ev('BoardUI.viewHeight(window)');
    await ev(`view(${SHORT}, 0)`);
    assert.equal(await height(), HEIGHT, 'short with nothing typed in');
    await ev(`Popup.open(document.getElementById('menu'), document.getElementById('opener'))`);
    assert.ok(await ev(`document.getElementById('menu').getBoundingClientRect().height`) > HEIGHT - SHORT - 40, 'a popup has that room');
    await ev(`Popup.close(document.getElementById('menu')); document.getElementById('pageBox').focus({ preventScroll: true })`);
    assert.equal(await height(), HEIGHT - SHORT, 'a box typed in: a bar may be there');
    await ev(`document.activeElement.blur(); view(${KEYBOARD}, 0)`);
    assert.equal(await height(), HEIGHT - KEYBOARD, 'a keyboard up');
    await ev(`window.standalone = false; view(${SHORT}, 0)`);
    assert.equal(await height(), HEIGHT - SHORT, 'Safari');
  });
});

// [A Home Screen app checks its sizes as it comes back](../docs/adr/2026-12-31-1620-a-home-screen-app-checks-its-sizes-as-it-comes-back.md)
const FAULT = 347; // a keyboard's height, by which the owner's header stood too high
// Runs a return's waits in turn, frames apart as the real ones are.
const runOut = async ({ tab, ev }) => { while (await ev('holds()')) { await ev('later(1)'); await settle(tab); } };
const back = async (on, type = 'pageshow') => { await on.ev(`comeBack('${type}')`); await runOut(on); };

test('coming back with the view short and slid, the page goes back and what it saw is recorded', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async (on) => {
    const { ev } = on;
    await ev(`stick(${FAULT}, ${FAULT}); scrolls.length = 0`);
    await ev('comeBack()');
    assert.equal(await ev('scrolls.length'), 0, 'iOS gets to settle first');
    await runOut(on);
    assert.deepEqual(await ev('waits'), [400, 1000, 400]);
    assert.deepEqual([await ev('scrollY'), await ev('vv.offsetTop')], [223, 0]);
    const [record, ...more] = await ev('found');
    assert.deepEqual(more, []);
    const { before, after, os, safari, ...rest } = record;
    assert.deepEqual(rest, { size: FAULT, why: ['slid', 'view'], left: ['view'], woke: 'pageshow' });
    const { screen, pageTop, ...sizes } = before;
    assert.deepEqual(sizes, { inner: HEIGHT, client: HEIGHT, view: HEIGHT - FAULT, offsetTop: FAULT, dvh: HEIGHT, foot: HEIGHT, tallest: HEIGHT });
    assert.deepEqual([pageTop, after.offsetTop, after.pageTop], [223 + FAULT, 0, 223]);
    assert.ok(screen > 0);
  });
});

test('a view left short, not slid, gets a scroll there and back, and the record says whether that put it right', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async (on) => {
    const { tab, ev } = on;
    await ev(`stick(${FAULT}, 0); scrolls.length = 0`);
    await ev('comeBack("focus"); later(1)');
    await settle(tab);
    assert.deepEqual([await ev('scrolls'), await ev('scrollY')], [[222, 223], 223]);
    await runOut(on);
    assert.deepEqual(await ev('found.map((r) => [r.why, r.left, r.woke])'), [[['view'], ['view'], 'focus']]);
    // A page the scroll does put right.
    await ev(`found.length = 0; const byStandIn = scrollTo; window.scrollTo = (x, y) => { byStandIn(x, y); vv.height = innerHeight; }`);
    await back(on, 'visibilitychange');
    assert.deepEqual(await ev('found.map((r) => [r.why, r.left, r.woke])'), [[['view'], [], 'visibilitychange']]);
  });
});

test('a page itself left short of the tallest it has stood at this width is found, and a turn of the phone is not', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async (on) => {
    const { tab, ev } = on;
    const size = async (width, height) => {
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await settle(tab);
      await ev('stick(0, 0); found.length = 0');
    };
    const width = await ev('innerWidth');
    await size(700, 390);
    await back(on);
    assert.deepEqual(await ev('found'), []);
    await size(width, HEIGHT - FAULT);
    await back(on);
    assert.deepEqual(await ev('found.map((r) => [r.why, r.size, r.before.inner, r.before.tallest])'), [[['page'], FAULT, HEIGHT - FAULT, HEIGHT]]);
  });
});

test('coming back to a healthy page, a typed-in box, a pinch zoom or a browser tab, nothing is done', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async (on) => {
    const { ev } = on;
    const untouched = async (words) => {
      await ev('scrolls.length = 0');
      for (const type of ['visibilitychange', 'pageshow', 'focus']) await back(on, type);
      assert.deepEqual([await ev('scrolls'), await ev('found')], [[], []], words);
    };
    await untouched('healthy');
    await ev('stick(55, 0)');
    await untouched('a bar');
    await ev(`stick(${FAULT}, ${FAULT}); document.getElementById('pageBox').focus({ preventScroll: true })`);
    await untouched('a box typed in');
    await ev('document.activeElement.blur(); frameBox().focus({ preventScroll: true })');
    await untouched('a box typed in inside a frame');
    await ev('document.activeElement.blur(); vv.scale = 2');
    await untouched('zoomed');
    await ev('vv.scale = 1; window.standalone = false');
    await untouched('Safari');
  });
});

test('what was seen is recorded as the app is left again, and with no sizes after once a box is typed in', { skip: !chromeInstalled }, async () => {
  await onHomeScreen(async ({ ev }) => {
    await ev(`stick(${FAULT}, 0); comeBack(); later(1)`);
    await ev(`Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange'))`);
    assert.deepEqual(await ev('found.map((r) => [r.why, r.left])'), [[['view'], ['view']]]);
    await ev(`delete document.hidden; found.length = 0; comeBack(); later(2); document.getElementById('pageBox').focus({ preventScroll: true }); later()`);
    assert.deepEqual(await ev(`found.map((r) => [r.why, 'before' in r, 'after' in r, 'left' in r])`), [[['view'], true, false, false]]);
  });
});
