import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ visualViewport: { offsetTop: 0, addEventListener() {} }, document: { addEventListener() {}, documentElement: { toggleAttribute() {}, style: { setProperty() {} } } }, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, Event });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const { swipeVerdict } = context.BoardUI;

test('a slow release past 30% of the height dismisses', () => {
  assert.equal(swipeVerdict(301, 1000, 5000), 'dismiss');
});

test('a slow release short of 30% springs back', () => {
  assert.equal(swipeVerdict(299, 1000, 5000), 'back');
});

test('a fast flick dismisses even when short', () => {
  assert.equal(swipeVerdict(80, 1000, 100), 'dismiss');
});

test('a tiny twitch is never a flick', () => {
  assert.equal(swipeVerdict(10, 1000, 5), 'back');
});

test('an upward drag springs back', () => {
  assert.equal(swipeVerdict(-200, 1000, 50), 'back');
});

test('every sheet that is shown as a modal registers the swipe first', () => {
  const dir = new URL('./public/', import.meta.url);
  let sites = 0;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(new URL(file, dir), 'utf8');
    // ui-sheet.js's own openSheet is the one showModal call that opens whatever sheet it is handed, and its makeSheet
    // registers the swipe for each sheet it makes. dialogs.js's other showModal is the confirm card, no sheet: it
    // doesn't drag.
    const shown = [...src.matchAll(/\b(\w+)\.showModal\(\)|\bBoardUI\.openSheet\((\w+)/g)].filter((m) => !['ui-sheet.js', 'dialogs.js'].includes(file) || m[2]);
    for (const [, shownSheet, openedSheet] of shown) {
      const sheet = shownSheet ?? openedSheet;
      sites++;
      assert.match(src, new RegExp(`BoardUI\\.swipeToDismiss\\(${sheet}\\)`), `${file}: ${sheet}.showModal() without swipeToDismiss(${sheet})`);
    }
  }
  assert.ok(sites > 0);
});

// A sheet and a frame as bare listener tables: enough to drive swipeToDismiss without a DOM.
const listeners = () => {
  const map = {};
  return {
    addEventListener: (t, fn) => { (map[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { map[t] = (map[t] || []).filter((f) => f !== fn); },
    fire: (t, e) => (map[t] || []).forEach((f) => f(e)),
  };
};
const frameWindow = {};
const rig = (frameScroll) => {
  const win = listeners();
  const sheet = Object.assign(listeners(), {
    offsetHeight: 1000, getBoundingClientRect: () => ({ top: 0 }), parentElement: null, style: { setProperty() {}, removeProperty() {} }, classList: { contains: () => false },
    matches: () => /** @type {boolean} */ (false), open: true, closed: false, close() { this.closed = true; this.open = false; }, dispatchEvent() { return true; },
    ownerDocument: { defaultView: win }, querySelectorAll: () => [{ contentWindow: frameWindow, scrollTop: 0, parentElement: null, closest: () => null }],
  });
  const doc = Object.assign(listeners(), { scrollingElement: { scrollTop: frameScroll } });
  const page = { scrollTop: 0, parentElement: null, ownerDocument: doc, closest: () => null };
  context.BoardUI.swipeToDismiss(sheet);
  sheet.fire('load', { target: { tagName: 'IFRAME', contentDocument: doc } });
  return { sheet, doc, page, win };
};
const drag = (doc, page, to) => {
  const touch = (y) => ({ touches: [{ screenY: y }], target: page, timeStamp: 0, preventDefault() {} });
  doc.fire('touchstart', touch(100));
  doc.fire('touchmove', touch(100 + to));
  doc.fire('touchend', { ...touch(100 + to), timeStamp: 50, type: 'touchend' });
};

test('a drag down inside a frame whose page is at its top dismisses the sheet', () => {
  const { sheet, doc, page } = rig(0);
  drag(doc, page, 400);
  assert.equal(sheet.closed, true);
});

test('a drag inside a frame whose page is scrolled down leaves the sheet', () => {
  const { sheet, doc, page } = rig(300);
  drag(doc, page, 400);
  assert.equal(sheet.closed, false);
});

test('a frame of another origin is skipped without an error', () => {
  const sheet = Object.assign(listeners(), { ownerDocument: { defaultView: listeners() }, querySelectorAll: () => [] });
  context.BoardUI.swipeToDismiss(sheet);
  const frame = { tagName: 'IFRAME', get contentDocument() { throw new Error('cross-origin'); } };
  assert.doesNotThrow(() => sheet.fire('load', { target: frame }));
});

// A touch that starts on a scroller scrolled down only scrolls it; the next, from its top, drags the sheet.
const scrollerRig = () => {
  const { sheet } = rig(0);
  const scroller = { scrollTop: 300, parentElement: null, closest: () => null };
  const touch = (y) => ({ touches: [{ screenY: y }], target: scroller, timeStamp: 0, preventDefault() {} });
  return { sheet, scroller, touch };
};

test('a touch that starts mid-scroll never drags the sheet, past the top too; a new one from the top does', () => {
  const { sheet, scroller, touch } = scrollerRig();
  sheet.fire('touchstart', touch(100));
  sheet.fire('touchmove', touch(200));
  scroller.scrollTop = 0;
  sheet.fire('touchmove', touch(250));
  sheet.fire('touchmove', touch(750));
  sheet.fire('touchend', { ...touch(750), timeStamp: 50, type: 'touchend' });
  assert.equal(sheet.style.transform, undefined);
  assert.equal(sheet.closed, false);
  sheet.fire('touchstart', touch(100));
  sheet.fire('touchmove', touch(600));
  sheet.fire('touchend', { ...touch(600), timeStamp: 50, type: 'touchend' });
  assert.equal(sheet.closed, true);
});

test('a drag on the sheet body starts while the board behind it is scrolled', () => {
  const { sheet } = rig(0);
  const board = { scrollingElement: { scrollTop: 500 } };
  sheet.ownerDocument = board;
  const body = { scrollTop: 0, parentElement: null, ownerDocument: board, closest: () => null };
  const touch = (y) => ({ touches: [{ screenY: y }], target: body, timeStamp: 0, preventDefault() {} });
  sheet.fire('touchstart', touch(100));
  sheet.fire('touchmove', touch(600));
  sheet.fire('touchend', { ...touch(600), timeStamp: 50, type: 'touchend' });
  assert.equal(sheet.closed, true);
});

// iOS hands the pan to the page at the first touchmove nobody cancels, so a modal sheet claims a move nothing in it can scroll,
// the first move down before the sheet moves among them. On a modal sheet a move nothing in the sheet can scroll is claimed in every direction; a scroller with room keeps its move.
const modalRig = (scroller) => {
  const { sheet } = rig(0);
  sheet.matches = () => true;
  const doc = { documentElement: {}, defaultView: { getComputedStyle: () => ({ overflowX: 'auto', overflowY: 'auto' }) } };
  const target = { scrollTop: 0, scrollLeft: 0, scrollHeight: 100, clientHeight: 100, scrollWidth: 100, clientWidth: 100, parentElement: null, ownerDocument: doc, closest: () => null, ...scroller };
  const touch = (x, y, touches = 1) => {
    const e = { touches: Array.from({ length: touches }, () => ({ screenX: x, screenY: y })), target, timeStamp: 0, claimed: false };
    e.preventDefault = () => { e.claimed = true; };
    return e;
  };
  return { sheet, touch };
};
const claimed = (rigged, [x0, y0], [x1, y1], touches) => {
  rigged.sheet.fire('touchstart', rigged.touch(x0, y0));
  const move = rigged.touch(x1, y1, touches);
  rigged.sheet.fire('touchmove', move);
  return move.claimed;
};

test('a move up, down or sideways that nothing in the modal sheet can scroll is claimed', () => {
  for (const to of /** @type {[number, number][]} */ ([[50, 60], [50, 140], [90, 100], [10, 100]])) assert.equal(claimed(modalRig({}), [50, 100], to), true, `a move to ${to}`);
});

test('a move a scroller has room for is left to it', () => {
  assert.equal(claimed(modalRig({ scrollHeight: 400, scrollTop: 100 }), [50, 100], [50, 60]), false, 'up, with text below');
  assert.equal(claimed(modalRig({ scrollHeight: 400, scrollTop: 100 }), [50, 100], [50, 140]), false, 'down, with text above');
  assert.equal(claimed(modalRig({ scrollWidth: 400, scrollLeft: 100 }), [50, 100], [90, 100]), false, 'across');
  assert.equal(claimed(modalRig({ scrollHeight: 400, scrollTop: 0 }), [50, 100], [50, 140]), true, 'down at the top');
  assert.equal(claimed(modalRig({ scrollHeight: 400, scrollTop: 300 }), [50, 100], [50, 60]), true, 'up at the bottom');
});

test('a pinch, and a sheet that is not modal, are left alone', () => {
  assert.equal(claimed(modalRig({}), [50, 100], [50, 60], 2), false);
  const rigged = modalRig({});
  rigged.sheet.matches = () => false;
  assert.equal(claimed(rigged, [50, 100], [50, 60]), false);
});

// A sandboxed frame's pull, posted to the window as pull-relay.js posts it.
const post = (win, type, y, source = frameWindow) => win.fire('message', { source, data: { kickflip: 'pull', type, x: 50, y }, timeStamp: type === 'touchend' ? 5000 : 0 });

test('a pull posted by a frame in the sheet drags and dismisses it', () => {
  const { sheet, win } = rig(0);
  post(win, 'touchstart', 100);
  post(win, 'touchmove', 500);
  post(win, 'touchend', 500);
  assert.equal(sheet.closed, true);
});

test('a short posted pull springs back', () => {
  const { sheet, win } = rig(0);
  post(win, 'touchstart', 100);
  post(win, 'touchmove', 150);
  post(win, 'touchend', 150);
  assert.equal(sheet.closed, false);
});

test('a pull posted by a window that is not a frame in the sheet is ignored', () => {
  const { sheet, win } = rig(0);
  const other = {};
  post(win, 'touchstart', 100, other);
  post(win, 'touchmove', 500, other);
  post(win, 'touchend', 500, other);
  assert.equal(sheet.closed, false);
});

// pull-relay.js, in the frame: a pull that starts at the page's top is cancelled there and posted on.
const relayRig = (pageScroll) => {
  const relayContext = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL('./public/pull-relay.js', import.meta.url), 'utf8'), relayContext);
  const doc = Object.assign(listeners(), { scrollingElement: { scrollTop: pageScroll } });
  const sent = [];
  relayContext.pullRelay(doc, (m) => sent.push(m));
  const target = { scrollTop: 0, parentElement: null, closest: () => null };
  const touch = (x, y) => ({ touches: [{ screenX: x, screenY: y }], target, preventDefault() { this.claimed = true; } });
  return { doc, sent, touch };
};

test('a frame at its top cancels the pull down and posts it, with its release', () => {
  const { doc, sent, touch } = relayRig(0);
  doc.fire('touchstart', touch(50, 100));
  const move = touch(50, 140);
  doc.fire('touchmove', move);
  doc.fire('touchend', { ...touch(50, 140), touches: [] });
  assert.equal(move.claimed, true);
  assert.deepEqual(sent.map((m) => [m.kickflip, m.type, m.y]), [['pull', 'touchstart', 100], ['pull', 'touchmove', 140], ['pull', 'touchend', undefined]]);
});

test('a frame scrolled down keeps its touch and posts nothing', () => {
  const { doc, sent, touch } = relayRig(300);
  doc.fire('touchstart', touch(50, 100));
  const move = touch(50, 140);
  doc.fire('touchmove', move);
  assert.equal(move.claimed, undefined);
  assert.deepEqual(sent, []);
});

test('a frame at its top leaves a move up to its own scroll', () => {
  const { doc, touch } = relayRig(0);
  doc.fire('touchstart', touch(50, 100));
  const up = touch(50, 60);
  doc.fire('touchmove', up);
  assert.equal(up.claimed, undefined);
});
