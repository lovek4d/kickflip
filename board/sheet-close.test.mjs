// Every .sheet closes by playing its entry backwards (the .closing class, 180 ms), instantly under reduced motion; a
// sheet asked to open for what it already shows stays where it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const timers = [];
const reduced = { matches: false };
// The page's history: its entries, each push one more over the one shown, and backs the page's own back() calls not
// landed yet.
const page = new EventTarget();
const history = {
  entries: [{ idx: 0 }], at: 0, backs: 0,
  get state() { return this.entries[this.at]; },
  pushState(state) { this.entries.splice(this.at + 1, Infinity, state); this.at++; },
  back() { this.backs++; },
};
const popstate = () => page.dispatchEvent(Object.assign(new Event('popstate'), { state: history.state }));
// The owner's Back: one entry down, and its popstate.
const pop = () => { history.at--; popstate(); };
// The browser landing a back the page asked for.
const land = () => { history.backs--; pop(); };
// The document: its capture keydown listeners, the focused element, and the dialog an Escape would reach natively.
const keys = [];
const doc = { addEventListener: (type, fn, capture) => { if (type === 'keydown' && capture) keys.push(fn); }, activeElement: null, querySelector: () => null,
  documentElement: { toggleAttribute() {}, style: { setProperty() {} }, clientHeight: 844 } };
const context = vm.createContext({
  document: doc, getComputedStyle: () => ({ getPropertyValue: () => '' }), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443', href: 'https://mac.ts.net/board-a/' }, navigator: { onLine: true },
  setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout, matchMedia: () => reduced, history, Event,
  addEventListener: (type, fn) => page.addEventListener(type, fn),
  // A phone's view with no keyboard up, which every sheet is fitted to as it opens.
  innerHeight: 844, visualViewport: Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 }),
});
context.window = context;
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-sheet.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const later = (ms, fn) => timers.push({ fn, ms });
const { closeSheet: close, cutClose } = context.BoardUI;
const closeSheet = (sheet, done) => close(sheet, later, done);

const dialog = () => {
  const classes = new Set();
  return { open: true, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); } }, close() { this.open = false; } };
};
// A dialog as the stack sees it: shown modal or not, its close event, its --layer, its scroll, and the events it got.
// showing: the shown dialogs in the order they show, the last on top.
const made = [];
const showing = [];
const sheetEl = (name) => {
  const el = Object.assign(new EventTarget(), dialog(), { name, open: false, modal: null, layer: null, scrollTop: 0, got: [] });
  const shown = (modal) => { el.open = true; el.modal = modal; showing.splice(showing.indexOf(el) >>> 0, 1); showing.push(el); };
  el.showModal = () => shown(true);
  el.show = () => shown(false);
  // As a browser does, the close event comes a task later; the dialog's scroll goes with its box.
  el.close = () => {
    if (!el.open) return;
    Object.assign(el, { open: false, scrollTop: 0 });
    showing.splice(showing.indexOf(el), 1);
    queueMicrotask(() => el.dispatchEvent(new Event('close')));
  };
  const attrs = new Set();
  el.style = { setProperty: (k, v) => { if (k === '--layer') el.layer = Number(v); }, removeProperty: () => {} };
  el.toggleAttribute = (k, on) => { if (on) attrs.add(k); else attrs.delete(k); };
  el.removeAttribute = (k) => attrs.delete(k);
  el.querySelectorAll = () => [];
  el.querySelector = () => null;
  el.contains = (n) => n === el;
  // A reader-family sheet, not a modal.
  el.matches = (selector) => selector === '.reader-sheet';
  el.tabIndex = 0;
  el.focus = (opts) => { doc.activeElement = el; el.focused = opts; };
  for (const type of ['sheet-return', 'cancel', 'page-back']) el.addEventListener(type, () => el.got.push(type));
  made.push(el);
  return el;
};
const tick = () => new Promise((r) => setImmediate(r));
const src = (f) => fs.readFileSync(new URL(`./public/${f}`, import.meta.url), 'utf8');

test('a closing sheet plays .closing for 180 ms, then closes and calls done', () => {
  timers.length = 0;
  const sheet = dialog();
  let done = 0;
  closeSheet(sheet, () => { done++; });
  assert.ok(sheet.open && sheet.classList.contains('closing'));
  assert.equal(timers[0].ms, 180);
  timers[0].fn();
  assert.ok(!sheet.open && !sheet.classList.contains('closing'));
  assert.equal(done, 1);
});

test('reduced motion closes at once', () => {
  reduced.matches = true;
  const sheet = dialog();
  let done = 0;
  closeSheet(sheet, () => { done++; });
  reduced.matches = false;
  assert.ok(!sheet.open);
  assert.equal(done, 1);
});

test('a second close while closing, and a close of a shut sheet, do nothing', () => {
  timers.length = 0;
  const sheet = dialog();
  closeSheet(sheet);
  closeSheet(sheet);
  assert.equal(timers.length, 1);
  const shut = dialog();
  shut.open = false;
  closeSheet(shut);
  assert.equal(timers.length, 1);
});

test('cutClose ends a close in progress, so the sheet can open again; the timer then does nothing', () => {
  timers.length = 0;
  const sheet = dialog();
  let done = 0;
  closeSheet(sheet, () => { done++; });
  cutClose(sheet);
  assert.ok(!sheet.open);
  sheet.open = true;
  timers[0].fn();
  assert.ok(sheet.open);
  assert.equal(done, 0);
});

// The reader leaving the notes already shown in place, and its close-out, are tested by behaviour in view.test.mjs ("a
// card's notes the board's sync carried open in the sheet").

test('the questions sheet closes through the shared helper', () => {
  assert.match(src('app-questions-sheet.js'), /closeSheet\(sheet, later, \(\) => \{ topic = null; fetched = null; \}\)/);
});

test('no sheet keeps its own copy of the closing class dance', () => {
  for (const f of ['app-header.js', 'app-cards.js', 'new-task.js']) assert.doesNotMatch(src(f), /classList\.add\('closing'\)/, f);
});

// docs/adr/2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md
const { openSheet, pushPage, popPage, isTopSheet, afterSheets } = context.BoardUI;
// A new page: every sheet a test left open shut, and a history of one entry.
const fresh = async () => {
  for (const el of made) el.close();
  await tick();
  Object.assign(history, { entries: [{ idx: 0 }], at: 0, backs: 0 });
  timers.length = 0;
};
// sheet opened while under is on top: it stacks on it.
const openOver = (_under, sheet) => openSheet(sheet);
const noHistory = () => assert.deepEqual([history.entries.length, history.at, history.backs], [1, 0, 0], 'no entry pushed, none stepped back');

test('a sheet opened over another stacks on it; closing it returns to the one beneath, which hears sheet-return; no history entry is made or spent', async () => {
  await fresh();
  const questions = sheetEl('questions'), reader = sheetEl('reader');
  openSheet(questions);
  openOver(questions, reader);
  assert.deepEqual([questions.open, reader.open, isTopSheet(reader), reader.layer], [true, true, true, 1], 'both open, the new on top');
  closeSheet(reader);
  assert.deepEqual([questions.open, isTopSheet(questions), questions.got], [true, true, ['sheet-return']]);
  timers[0].fn();
  await tick();
  assert.deepEqual([reader.open, questions.open], [false, true]);
  noHistory();
});

test('opening A then B and closing A then B never steps history, so no older address can come back', async () => {
  await fresh();
  const a = sheetEl('a'), b = sheetEl('b');
  openSheet(a);
  openOver(a, b);
  closeSheet(a);
  closeSheet(b);
  noHistory();
  assert.deepEqual([isTopSheet(a), isTopSheet(b)], [false, false]);
});

test('a sheet shut by its own close() leaves the stack; one under another closing leaves the top as it is', async () => {
  await fresh();
  const a = sheetEl('a'), b = sheetEl('b'), c = sheetEl('c');
  openSheet(a); openOver(a, b); openOver(b, c);
  b.close();
  await tick();
  assert.deepEqual([isTopSheet(c), c.got], [true, []], 'b goes, c stays on top');
  c.close();
  await tick();
  assert.deepEqual([isTopSheet(a), a.got], [true, ['sheet-return']]);
  noHistory();
});

test('a sheet the page swapped away leaves the stack with the sheet closing over it, and is never shown again', async () => {
  await fresh();
  const settings = sheetEl('settings'), shut = sheetEl('close');
  const showModal = settings.showModal;
  settings.showModal = () => { if (!settings.isConnected) throw new Error('InvalidStateError'); showModal(); };
  settings.isConnected = true;
  openSheet(settings);
  openOver(settings, shut);
  settings.isConnected = false;
  settings.open = false;
  showing.splice(showing.indexOf(settings), 1);
  closeSheet(shut);
  assert.equal(isTopSheet(settings), false, 'the removed sheet left the stack');
  timers[0].fn();
  await tick();
  noHistory();
});

test('a sheet opened again while under another moves to the top; the ones above it stay open beneath', async () => {
  await fresh();
  const reader = sheetEl('reader'), questions = sheetEl('questions');
  openSheet(reader);
  openOver(reader, questions);
  openOver(questions, questions);
  assert.deepEqual([questions.open, isTopSheet(questions), questions.got], [true, true, []], 'open on top: left as it is');
  openOver(questions, reader);
  assert.deepEqual([reader.open, questions.open, isTopSheet(reader), reader.layer, questions.layer, questions.classList.contains('closing')], [true, true, true, 1, 0, false], 'the reader is on top, the questions sheet beneath it');
  closeSheet(reader);
  assert.equal(isTopSheet(questions), true, 'closing the reader leaves the questions sheet on top');
  closeSheet(questions);
  noHistory();
});

test('a page a sheet stacks on itself is a layer of its own, which popPage takes off; raised over another sheet with it, the sheet goes back under it, which shows again where it was', async () => {
  await fresh();
  const reader = sheetEl('reader'), questions = sheetEl('questions');
  openSheet(reader);
  pushPage(reader);
  assert.deepEqual([isTopSheet(reader), showing], [true, [reader]]);
  popPage(reader);
  assert.deepEqual([reader.got, reader.open], [[], true]);

  openOver(reader, questions);
  questions.scrollTop = 40;
  pushPage(reader);
  assert.deepEqual([isTopSheet(reader), showing, reader.layer, questions.layer], [true, [questions, reader], 1, 0], 'a page over the questions sheet raises the sheet');
  popPage(reader);
  await tick();
  assert.deepEqual([isTopSheet(questions), showing, questions.scrollTop, questions.got, reader.open], [true, [reader, questions], 40, ['sheet-return'], true], 'popPage puts it back under the questions sheet, shown again where it was');

  pushPage(reader);
  closeSheet(reader);
  assert.equal(isTopSheet(questions), true, 'the sheet closing takes its pages with it');
  noHistory();
});

test('the sheet stack never touches the browser history', () => {
  assert.doesNotMatch(src('ui-sheet.js'), /history\.|popstate|afterSheets/);
  assert.doesNotMatch(src('app-reader.js'), /afterSheets|entry: true|page-back/);
});

test('closing a sheet never scrolls the board: no window scroll, no scrollToFocus, no scroll restoration in the sheet code', () => {
  for (const file of ['ui-sheet.js', 'app-reader.js']) assert.doesNotMatch(src(file), /scrollTo\(|scrollBy\(|scrollIntoView|scrollToFocus|scrollRestoration/, file);
});

test('swapSheet is gone: a sheet opened from another stacks on it', () => {
  assert.equal(context.BoardUI.swapSheet, undefined);
  for (const f of fs.readdirSync(new URL('./public/', import.meta.url)).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(src(f), /swapSheet/, f);
});

// One Escape for the stack, in ui.js.
// A keydown of Escape as the page's capture listener gets it, aimed at target; whether it was kept from the browser.
const escape = (target = null, key = 'Escape') => {
  let kept = false;
  for (const fn of keys) fn({ key, target, preventDefault: () => { kept = true; } });
  return kept;
};
// Each sheet runs its own close path on a cancel, as a view's does.
const closing = (el) => el.addEventListener('cancel', (ev) => { ev.preventDefault(); closeSheet(el); });

test('Escape closes only the top sheet, and again the one beneath, each held by the stack', async () => {
  await fresh();
  const a = sheetEl('a'), b = sheetEl('b');
  closing(a); closing(b);
  openSheet(a); openOver(a, b);
  assert.equal(escape(b), true, 'kept from the browser');
  timers.shift().fn();
  await tick();
  assert.deepEqual([a.open, b.open, isTopSheet(a)], [true, false, true]);
  assert.equal(escape(a), true);
  timers.shift().fn();
  await tick();
  assert.deepEqual([a.open, b.open], [false, false]);
  assert.equal(escape(null), false, 'no sheet open: left to the page');
});

// A target in dialog, whose closest answers only 'dialog' (and, for a field that takes its own Escape, '[data-own-escape]').
const inDialog = (dialog, own = false) => ({ closest: (sel) => (sel === 'dialog' ? dialog : sel === '[data-own-escape]' && own ? {} : null) });

test('Escape in a dialog that is not the top sheet, in an open popup, in a field that takes its own, or any other key, is left alone', async () => {
  await fresh();
  const a = sheetEl('a'), b = sheetEl('b'), confirm = sheetEl('confirm');
  closing(a); closing(b);
  openSheet(a);
  assert.equal(escape(inDialog(confirm)), false, 'a confirm dialog outside the stack closes itself');
  assert.equal(escape(inDialog(a, true)), false, 'a field marked data-own-escape (the Related to search) closes itself');
  assert.ok(a.open);
  openOver(a, b);
  assert.equal(escape(inDialog(a)), true, 'focus left in a lower sheet still closes the top one');
  assert.ok(timers.some((t) => t.ms === 180) && b.classList.contains('closing') && !a.classList.contains('closing'), 'b closes, not a');
  await fresh();
  openSheet(a);
  doc.querySelector = (sel) => (sel === ':popover-open' ? {} : null);
  assert.equal(escape(a), false, 'a popup closes itself');
  doc.querySelector = () => null;
  assert.equal(escape(a, 'Enter'), false);
  assert.ok(a.open);
});

test('a sheet with no cancel of its own closes on Escape through closeSheet', async () => {
  await fresh();
  const a = sheetEl('a');
  openSheet(a);
  escape(a);
  assert.ok(timers.some((t) => t.ms === 180), 'closing played');
});

test('a dialog takes focus in its heading when it has no autofocus field, modal or not, and keeps focus already inside it', async () => {
  await fresh();
  const { focusIn } = context.BoardUI;
  const head = { tabIndex: 0, matches: () => false, focus(o) { doc.activeElement = head; head.focused = o; } };
  const a = sheetEl('a');
  a.querySelector = (sel) => (sel === 'h1, h2' ? head : null);
  a.contains = (n) => n === a || n === head;
  a.open = true;
  doc.activeElement = null;
  focusIn(a);
  assert.deepEqual([doc.activeElement, head.focused?.preventScroll, head.tabIndex], [head, true, -1]);
  doc.activeElement = { other: true };
  a.contains = (n) => n === a || n === head || n === doc.activeElement;
  focusIn(a);
  assert.deepEqual(doc.activeElement, { other: true }, 'focus already inside stays');
  const shut = sheetEl('shut');
  shut.open = false;
  doc.activeElement = null;
  focusIn(shut);
  assert.equal(doc.activeElement, null, 'a closed dialog takes none');
});

test('every hand-built modal opens through showApart, which gives it the focus', () => {
  for (const file of ['dialogs.js', 'app-lightbox.js']) {
    assert.match(src(file), /BoardUI\.showApart\(/, file);
    assert.doesNotMatch(src(file), /\.showModal\(/, file);
  }
  const box = sheetEl('box');
  doc.activeElement = null;
  context.BoardUI.showApart(box);
  assert.deepEqual([box.modal, doc.activeElement], [true, box]);
  box.close();
});

test('a sheet takes focus when it opens or comes back on top: its autofocus field, else itself', async () => {
  await fresh();
  const a = sheetEl('a'), b = sheetEl('b'), field = { focus: (o) => { doc.activeElement = field; field.focused = o; } };
  b.querySelector = (sel) => (sel === '[autofocus]' ? field : null);
  openSheet(a);
  assert.deepEqual([doc.activeElement, a.focused?.preventScroll, a.tabIndex], [a, true, -1]);
  openOver(a, b);
  assert.deepEqual([doc.activeElement, field.focused?.preventScroll], [field, true]);
  b.contains = (n) => n === b || n === field;
  closeSheet(b);
  assert.equal(doc.activeElement, a, 'a is on top again, and takes it back');
});
