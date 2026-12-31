import { web, write, inProcessHub } from '../hub/hub-fixture.mjs';
import { listedFiles } from '../hub/bundle.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import http from 'node:http';
import path from 'node:path';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { miniDom } from './mini-dom.mjs';
import { keyRange, memoryIndexedDB } from './memory-idb.mjs';
import { draftServer, serveDrafts } from './draft-server.mjs';
import { boardCss, desktopCss, outsideDesktopCss } from './board-css.mjs';
import { footerOf, buildBoard, slimDone, BUTTON, ACTION_KIND, resolvedByOf } from './domain.mjs';
import { freshSync, stamp, patchSince, firstBoard, syncAnswer } from './sync.mjs';
import { autoViews, buildersPriorityView, runsViews, testSuitesPriorityView } from '../shared/model-views.mjs';
import { DEFAULT_THINKING } from '../shared/hub-settings.mjs';
import { usageGate } from '../shared/usage-gate.mjs';

// The patch the server sends a page holding from once the board reads to, as board/sync.mjs makes it, between the
// versions the two boards name. threads, {from, to}, are the cards' threads beside each board.
function boardPatch(from, to, threads = { from: {}, to: {} }, notes = { from: {}, to: {} }) {
  // Every card's notes, null for none, as board/server.mjs buildPageBoard stamps them.
  const kept = (board, t, n) => ({ threads: new Map(Object.entries(t)), notes: new Map(board.items.map((i) => [i.key, n[i.key] ?? null])) });
  const held = stamp(freshSync(0), from, kept(from, threads.from, notes.from));
  const now = stamp(held.sync, to, kept(to, threads.to, notes.to));
  return { ...patchSince(now.sync, now.board, held.sync.n, kept(to, threads.to, notes.to)), since: from.version, version: to.version };
}

// What the server answers GET /api/sync?cards=… (cards) with for a board whose cards' threads and notes are these, by key.
const syncOf = (board, cards, threads = {}, notes = {}) => syncAnswer({ owner: [], ...board },
  { threads: new Map(board.items.map((i) => [i.key, threads[i.key] || []])), notes: new Map(board.items.map((i) => [i.key, notes[i.key] ?? null])), prototypes: new Map(), resolved: new Map(), runs: new Map() }, cards);

// app.html's scripts in its order, but for those that need a real page or its server.
const LEFT_OUT = ['claude.js', 'attach.js', 'col-resize.js', 'jank.js', 'shell.js'];
const SCRIPTS = listedFiles().scripts.filter((f) => !LEFT_OUT.includes(f));

// The time every test here builds its data from. A fake page's clock starts at it and moves only by its advance(ms)
// (docs/adr/2026-11-13-1417-ui-tests-freeze-date-in-their-sandbox.md). Local noon, so a day either side stays a day.
const NOW = new Date(2026, 10, 13, 12).getTime();

function memoryStorage(entries = []) {
  const storage = new Map(entries);
  return { storage, localStorage: { get length() { return storage.size; }, key: (i) => [...storage.keys()][i] ?? null, getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) } };
}

function fakePage(localStorage) {
  const listeners = [];
  const captureOf = (opts) => Boolean(opts === true || opts?.capture);
  class Target {
    addEventListener(type, fn, opts) {
      if (!listeners.some((l) => l.target === this && l.type === type && l.fn === fn && l.capture === captureOf(opts))) listeners.push({ target: this, type, fn, capture: captureOf(opts) });
    }
    removeEventListener(type, fn, opts) {
      const i = listeners.findIndex((l) => l.target === this && l.type === type && l.fn === fn && l.capture === captureOf(opts));
      if (i >= 0) listeners.splice(i, 1);
    }
    // An Event a page script made and sends itself, such as the sheet stack's cancel and sheet-return (ui.js).
    dispatchEvent(e) {
      for (const l of listeners.filter((x) => x.target === this && x.type === e.type)) l.fn(e);
      return !e.defaultPrevented;
    }
  }
  class El extends Target {
    constructor() {
      super();
      Object.assign(this, { value: '', hidden: false, innerHTML: '', open: false, disabled: false, dataset: {}, attrs: {}, classes: new Set(), els: new Map(), style: { setProperty() {}, removeProperty() {} } });
      this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c), contains: (c) => this.classes.has(c),
        toggle: (c, on = !this.classes.has(c)) => { if (on) this.classes.add(c); else this.classes.delete(c); return on; } };
    }
    querySelector(sel) { if (!this.els.has(sel)) this.els.set(sel, new El()); return this.els.get(sel); }
    querySelectorAll() { return []; }
    get tagName() { return 'DIV'; }
    get childNodes() { return [this]; }
    get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
    before() {}
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    toggleAttribute(k, on = !(k in this.attrs)) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; return on; }
    appendChild(el) { el.parentNode = this; return el; }
    remove() {}
    getBoundingClientRect() { return { height: 36 }; }
    checkVisibility() { return true; }
    showPopover() {}
    hidePopover() {}
    insertAdjacentHTML() {}
    contains() { return false; }
    closest() { return null; }
    matches() { return false; }
    focus() {}
    blur() {}
    showModal() { this.open = true; this.modal = true; }
    show() { this.open = true; this.modal = false; }
    close() {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    }
  }
  let ids = 0;
  const intervals = new Map();
  const timeouts = new Map();
  const watches = [];
  const document = Object.assign(new Target(), { hidden: false, visibilityState: 'visible', activeElement: null, documentElement: Object.assign(new El(), { dataset: { build: 'build-1', shape: '1' }, clientHeight: 844 }), querySelector: () => null, createElement: () => new El() });
  let now = 0;
  const frames = new Map();
  const observers = new Set();
  class MutationObserver { observe() { observers.add(this); } unobserve() {} disconnect() { observers.delete(this); } }
  // resized() runs every live ResizeObserver's callback, as the browser does after a layout that changed a size.
  class ResizeObserver extends MutationObserver { constructor(fn) { super(); this.fn = fn; } }
  // The thread's unread lines are watched by an IntersectionObserver; it fires only when a test calls onScreen(), which
  // reports every line watched as fully in view.
  const lookers = new Set();
  class IntersectionObserver { constructor(fn) { this.fn = fn; this.targets = new Set(); lookers.add(this); } observe(t) { this.targets.add(t); } unobserve(t) { this.targets.delete(t); } disconnect() { this.targets.clear(); } }
  const onScreen = () => { for (const o of lookers) if (o.targets.size) o.fn([...o.targets].map((target) => ({ target, intersectionRatio: 1 }))); };
  const resized = () => { for (const o of [...observers]) if (o instanceof ResizeObserver) o.fn([]); };
  const win = Object.assign(new Target(), {
    Date: fixedDate(() => NOW + now), URL, URLSearchParams, AbortController, Event, localStorage, document, CSS: { escape: (s) => s }, navigator: { platform: 'MacIntel' },
    location: { hostname: 'mac.ts.net', href: 'https://mac.ts.net/', hash: '', pathname: '/', search: '' }, history: { state: null, replaceState(_state, _title, url) { win.location.hash = url?.includes('#') ? url.slice(url.indexOf('#')) : ''; }, pushState(state) { this.state = state; }, back() {} }, innerHeight: 844,
    scrollX: 0, scrollY: 0, scrollTo(x, y) { win.scrollX = x; win.scrollY = y; },
    visualViewport: Object.assign(new Target(), { height: 844, offsetTop: 0, width: 390, offsetLeft: 0, scale: 1 }),
    getComputedStyle: () => ({ getPropertyValue: () => '', scrollMarginTop: '8px', scrollMarginRight: '8px', scrollMarginBottom: '8px', scrollMarginLeft: '8px' }),
    matchMedia: (query) => Object.assign(new Target(), { matches: query === '(min-width: 900px)' && win.innerWidth >= 900 }), MutationObserver, ResizeObserver, IntersectionObserver,
    performance: { now: () => now }, IDBKeyRange: keyRange,
    queueMicrotask,
    requestAnimationFrame: (fn) => { frames.set(++ids, fn); return ids; },
    cancelAnimationFrame: (id) => frames.delete(id),
    fetch: (_url) => new Promise(() => {}),
    setInterval: (fn, ms) => { intervals.set(++ids, { fn, ms }); return ids; },
    clearInterval: (id) => intervals.delete(id),
    setTimeout: (fn, ms) => { timeouts.set(++ids, { fn, ms }); return ids; },
    clearTimeout: (id) => timeouts.delete(id),
    BoardDialogs: { confirm: async () => false, notice: async () => {} },
    // attach.js's surface, idle; boxesOn fakes its boxes for a test. onChange keeps its listeners, which tell calls.
    BoardAttach: (() => {
      const heard = [];
      return { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {},
        onChange(fn) { heard.push(fn); return () => heard.splice(heard.indexOf(fn), 1); }, tell: (id) => heard.forEach((fn) => fn(id)) };
    })(),
    ClaudeSite: {
      site: (root) => {
        const url = (p) => new URL(`${root}/${p}`, 'https://mac.ts.net/').href;
        // A send is answered with the board the page's fetch serves, as the real one does: any other answer is a failed
        // send, which goes again.
        const send = async () => ({ board: await (await win.fetch(url('api/board'))).json() });
        return {
          root, url, send, events: async () => [], syncBadge() {},
          watch: () => { const w = { stopped: false, stop() { w.stopped = true; } }; watches.push(w); return w; },
        };
      },
    },
  });
  win.window = win;
  vm.createContext(win);
  for (const file of SCRIPTS) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), win);
  Object.assign(win.BoardDialogs, { confirm: async () => false, notice: async () => {} });
  const fire = (target, type, ev = {}) => {
    let stopped = false;
    const e = { target, type, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopImmediatePropagation() { stopped = true; }, ...ev };
    // A tap is a press then a click on the same element, so BoardUI.onBackdrop sees where it began.
    if (type === 'click' && !('pressed' in ev)) for (const l of listeners.filter((x) => x.target === document && x.type === 'pointerdown')) l.fn({ target: e.target });
    // A click or toggle passes the document's capture listeners first, as the sheet stack's that notes where it landed
    // (ui.js), and a click its others last. A toggle doesn't bubble.
    const onDocument = (capture) => { for (const l of listeners.filter((x) => x.target === document && x.type === type && x.capture === capture)) if (!stopped) l.fn(e); };
    const passes = target !== document;
    if (passes && ['click', 'toggle'].includes(type)) onDocument(true);
    for (const l of listeners.filter((x) => x.target === target && x.type === type).sort((a, b) => b.capture - a.capture)) { if (stopped) break; l.fn(e); }
    if (passes && type === 'click' && e.target instanceof Target) onDocument(false);
    return e;
  };
  const left = () => ({ listeners: listeners.length, intervals: intervals.size, timeouts: timeouts.size, watches: watches.filter((w) => !w.stopped).length, observers: observers.size, frames: frames.size });
  const advance = (ms) => {
    now += ms;
    const due = [...frames.values()];
    frames.clear();
    due.forEach((fn) => fn(now));
  };
  const runTimers = (ms = Infinity) => {
    for (const [id, t] of [...timeouts]) if (t.ms <= ms) { timeouts.delete(id); t.fn(); }
  };
  const runIntervals = (ms) => { for (const t of [...intervals.values()]) if (t.ms === ms) t.fn(); };
  return { win, El, Target, fire, left, advance, runTimers, runIntervals, resized, onScreen, listenerCount: (target) => listeners.filter((l) => l.target === target).length };
}

test("a board view mounted then unmounted leaves no listener, interval, timer or watch behind, and lets go of the shell's change signal", () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  const subscribed = new Set();
  const signal = (fn) => { subscribed.add(fn); return () => subscribed.delete(fn); };
  const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a', { signal });
  const loaded = page.left();
  view.mount();
  const mounted = page.left();
  assert.ok(mounted.listeners > loaded.listeners && mounted.intervals > 0, JSON.stringify(mounted));
  assert.deepEqual([mounted.watches, subscribed.size], [0, 1], 'the change signal, and no events watch');

  page.fire(root.querySelector('#compose'), 'click');
  page.fire(root.querySelector('#sheetClose'), 'click');
  view.B.toast('Saved');
  view.unmount();
  assert.deepEqual([page.left(), subscribed.size], [loaded, 0]);
});

// docs/adr/2026-11-07-0100-the-plus-is-the-board-pages-alone.md
test("a page that isn't the board's main page has no + and no new-task sheet; the board page has both", () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  const view = page.win.BoardView.page(root, 'https://mac.ts.net/board-a', () => {});
  view.mount();
  assert.doesNotMatch(root.innerHTML, /id="compose"|id="sheet"/);
  view.unmount();
  assert.match(page.win.BoardView.markup({ title: 'Shop' }), /id="compose"[\s\S]*id="sheet"[\s\S]*id="askForm"/);
});

test("a board's header shows the away moon right of its title while the owner reads away, and drops it once they're back", () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  let away = true;
  assert.match(page.win.BoardView.markup({ title: 'Shop' }), /<h1><button [^>]*id="boardMenuOpen"[^>]*>Shop<\/button><\/h1><span class="away-moon" role="img" aria-label="Away" aria-hidden="true"><svg/);
  const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a', { away: () => away });
  view.mount();
  const moon = root.querySelector('.away-moon');
  view.B.renderStatus();
  assert.deepEqual([moon.classList.contains('on'), moon.attrs['aria-hidden']], [true, 'false']);
  away = false;
  view.B.renderStatus();
  assert.deepEqual([moon.classList.contains('on'), moon.attrs['aria-hidden']], [false, 'true']);
  view.unmount();
});

test('the away moon fades in and out with the toasts: 150ms in and 200ms out, 80 and 100 with reduced motion', () => {
  const css = boardCss;
  assert.match(css, /\.away-moon \{[^}]*transition: opacity 200ms ease/);
  assert.match(css, /\.away-moon\.on \{[^}]*transition: opacity 150ms ease/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n  \.away-moon \{ transition: opacity 100ms ease[^}]*\}\n  \.away-moon\.on \{ transition: opacity 80ms ease/);
});

function toastOnDom({ reduced = false } = {}) {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  Element.prototype.getBoundingClientRect = () => ({ height: 36 });
  Element.prototype.setPointerCapture = function (id) { this.captured = id; };
  page.win.matchMedia = (query) => ({ matches: query === '(prefers-reduced-motion: reduce)' && reduced });
  const root = page.win.document.body.appendChild(new Element('div'));
  const loaded = page.left();
  const view = page.win.BoardView.page(root, 'https://mac.ts.net/_hub', () => {});
  view.mount();
  const toasts = () => root.querySelectorAll('.toast');
  const show = (text) => { view.B.toast(text); return toasts().at(-1); };
  const pointer = (el, type, extra = {}) => page.fire(el, type, { pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0, ...extra });
  return { page, root, view, loaded, toasts, show, pointer, advance: page.advance };
}

test('shared toasts fade in for 150ms, hold solid for 3s through 100 text characters or 5s above, then fade out for 200ms', () => {
  const t = toastOnDom();
  const short = t.show('😀'.repeat(100));
  const long = t.show('x'.repeat(101));
  assert.equal(short.style.opacity, 0);
  t.advance(75);
  assert.equal(short.style.opacity, .5);
  t.advance(75);
  assert.equal(short.style.opacity, 1);
  t.advance(2999);
  assert.equal(short.style.opacity, 1);
  t.advance(101);
  assert.equal(short.style.opacity, .5);
  assert.equal(long.style.opacity, 1);
  t.advance(100);
  assert.deepEqual(t.toasts(), [long]);
  t.advance(1800);
  assert.equal(long.style.opacity, 1);
  t.advance(100);
  assert.equal(long.style.opacity, .5);
  t.advance(100);
  assert.equal(t.toasts().length, 0);
  assert.equal(t.page.left().frames, 0);
  t.view.unmount();
  assert.deepEqual(t.page.left(), t.loaded);
});

test('hover and held touch pause a toast independently, then resume its remaining time; a long press releases without dismissing', () => {
  const t = toastOnDom();
  const el = t.show('Sending…');
  t.advance(1150);
  t.pointer(el, 'pointerenter', { pointerType: 'mouse' });
  t.advance(4000);
  t.pointer(el, 'pointerdown');
  assert.equal(el.captured, 1);
  t.pointer(el, 'pointerleave', { pointerType: 'mouse' });
  t.advance(4000);
  assert.equal(el.style.opacity, 1);
  t.pointer(el, 'pointerup');
  t.page.fire(el, 'click');
  t.advance(1999);
  assert.equal(el.style.opacity, 1);
  t.advance(101);
  assert.equal(el.style.opacity, .5);
  t.advance(100);
  assert.equal(t.toasts().length, 0);
  t.view.unmount();
  assert.deepEqual(t.page.left(), t.loaded);
});

test('hover during a fade holds full opacity and resumes a fresh exit; blur and hiding the page release holds', () => {
  const t = toastOnDom();
  const el = t.show('Saved');
  t.advance(3250);
  assert.equal(el.style.opacity, .5);
  t.pointer(el, 'pointerenter', { pointerType: 'mouse' });
  t.advance(5000);
  assert.equal(el.style.opacity, 1);
  t.page.fire(vm.runInContext('window', t.page.win), 'blur');
  t.advance(100);
  assert.equal(el.style.opacity, .5);
  t.pointer(el, 'pointerdown');
  t.advance(5000);
  assert.equal(el.style.opacity, 1);
  t.page.win.document.hidden = true;
  t.page.fire(t.page.win.document, 'visibilitychange');
  t.advance(200);
  assert.equal(t.toasts().length, 0);
  t.view.unmount();
});

test('a tap, mouse click while hovered, or keyboard dismissal starts the exit immediately, even while held', () => {
  for (const action of ['tap', 'click', 'Enter', 'Escape', ' ']) {
    const t = toastOnDom();
    const el = t.show('Could not send');
    t.advance(150);
    if (action === 'tap') {
      t.pointer(el, 'pointerdown');
      t.advance(100);
      t.pointer(el, 'pointerup');
      t.page.fire(el, 'click');
    } else {
      t.pointer(el, 'pointerenter', { pointerType: 'mouse' });
      t.page.fire(el, action === 'click' ? 'click' : 'keydown', { key: action });
    }
    t.advance(100);
    assert.equal(el.style.opacity, .5, action);
    t.advance(100);
    assert.equal(t.toasts().length, 0, action);
    t.advance(10000);
    assert.equal(t.toasts().length, 0, action);
    t.view.unmount();
    assert.deepEqual(t.page.left(), t.loaded);
  }
});

test('a canceled or dragged touch resumes the toast without dismissing it', () => {
  for (const type of ['pointercancel', 'lostpointercapture', 'pointerup']) {
    const t = toastOnDom();
    const el = t.show('Saved');
    t.advance(150);
    t.pointer(el, 'pointerdown');
    t.pointer(el, type, { clientX: 20 });
    t.page.fire(el, 'click');
    t.advance(3000);
    assert.equal(el.style.opacity, 1, type);
    t.advance(200);
    assert.equal(t.toasts().length, 0, type);
    t.view.unmount();
  }
});

test('toasts stack newest at the bottom, retain separate timers, and fade the oldest before a fourth can appear, even when held', () => {
  const t = toastOnDom();
  const first = t.show('First');
  t.advance(1150);
  const second = t.show('Second');
  t.advance(1150);
  const third = t.show('Third');
  t.advance(150);
  assert.deepEqual(t.toasts().map((el) => el.parentNode.style.transform), ['translateY(-124px)', 'translateY(-80px)', 'translateY(-36px)']);
  t.pointer(first, 'pointerenter', { pointerType: 'mouse' });
  t.show('Fourth');
  t.show('Fifth');
  assert.deepEqual(t.toasts().map((el) => el.textContent), ['First', 'Second', 'Third']);
  t.advance(100);
  assert.equal(first.style.opacity, .5);
  t.advance(100);
  assert.deepEqual(t.toasts().map((el) => el.textContent), ['Second', 'Third', 'Fourth']);
  t.advance(200);
  assert.deepEqual(t.toasts().map((el) => el.textContent), ['Third', 'Fourth', 'Fifth']);
  t.advance(2700);
  assert.equal(third.style.opacity, .5);
  t.advance(100);
  assert.deepEqual(t.toasts().map((el) => el.textContent), ['Fourth', 'Fifth']);
  assert.equal(second.isConnected, false);
  t.view.unmount();
  assert.deepEqual(t.page.left(), t.loaded);
  assert.equal(t.root.querySelector('.toast-stack'), null);
});

test('reduced motion uses short fades and a toast treats markup as text; leaving a view clears its pending arrivals', () => {
  const t = toastOnDom({ reduced: true });
  const el = t.show('<b>Saved & sent</b>');
  assert.equal(el.textContent, '<b>Saved & sent</b>');
  assert.equal(el.querySelector('b'), null);
  t.advance(40);
  assert.equal(el.style.opacity, .5);
  t.advance(40);
  t.advance(3000);
  t.advance(50);
  assert.equal(el.style.opacity, .5);
  t.advance(50);
  assert.equal(t.toasts().length, 0);
  for (const text of ['1', '2', '3', '4']) t.show(text);
  t.view.unmount();
  t.advance(10000);
  assert.deepEqual(t.page.left(), t.loaded);
  assert.equal(t.toasts().length, 0);
  t.view.B.toast('After leaving');
  assert.equal(t.toasts().length, 0);
  const css = boardCss;
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.toast-row\s*\{\s*transition: none;/);
});

test("a board name that wraps makes the phone's bottom bar taller, and what sits above the bar follows its height", async () => {
  const b = boardOnDom({ board: boardOf([]), threads: {} });
  const set = [];
  Reflect.get(b.page.win.document.documentElement, 'style').setProperty = (name, value) => set.push([name, value]);
  await b.settle();
  const height = (px) => { Object.defineProperty(b.root.querySelector('.top'), 'offsetHeight', { configurable: true, value: px }); b.page.resized(); };
  const followed = () => set.filter(([name]) => name === '--bar-h').map(([, value]) => value);
  height(71);
  assert.equal(followed().at(-1), '71px');
  const before = followed().length;
  height(0);
  assert.equal(followed().length, before, 'a bar hidden while typing keeps its last height');
  const css = boardCss;
  assert.match(css, /--app-bottom: max\(calc\(49px \+ max\(4px, env\(safe-area-inset-bottom\)\)\), var\(--bar-h, 0px\)\);/);
});

// docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md
// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
test('offline, the board stays readable with no toast and nothing held: the header time turns red, refresh retries, Settings still opens, and a tap reads retrying until the link is back, when it goes out at once', async () => {
  const T1 = workCard('T1', { bumpable: true, sortAt: '2026-10-01T00:00:00.000Z', order: 0 });
  const T2 = workCard('T2', { bumpable: true, sortAt: '2026-10-02T00:00:00.000Z', order: 1 });
  let down = true;
  const send = (kind, data, server) => (down ? Promise.reject(Object.assign(new TypeError('Failed to fetch'), { unreachable: true })) : { id: 'e1', board: structuredClone(server.board) });
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([T1, T2]), threads: { 'w/T1': [] }, send });
  await b.settle();
  const { B } = b.view;
  let retries = 0;
  const load = B.loadBoard;
  B.loadBoard = async () => { retries++; };
  B.linkDown();
  assert.deepEqual([b.root.querySelectorAll('.toast').length, b.root.classList.contains('offline'), B.state.link], [0, true, 'offline']);
  assert.match(b.root.querySelector('#status').innerHTML, /class="fresh" title="Offline: can't reach the host/);
  b.page.fire(b.root.querySelector('#boardMenuOpen'), 'click', { target: b.root.querySelector('#boardMenuOpen') });
  assert.equal(b.root.querySelector('#boardMenu #settingsLink').getAttribute('aria-disabled'), null, 'Settings stays live offline');
  const bump = bumpItem(b, 'w/T1');
  assert.equal(b.page.fire(b.root, 'click', { target: bump }).defaultPrevented, true, 'the bump is taken, not held');
  const form = b.root.querySelector('form[data-reply="w/T1"]');
  form.querySelector('textarea').value = 'While away';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/T1'), ['Bumped to top of lane', 'While away (retrying…)']);
  assert.deepEqual([b.sent.length, b.root.querySelectorAll('.toast').length], [1, 0], 'the bump had its first try, the message waits for it, and neither toasts');
  assert.equal(b.root.querySelectorAll('[data-thread="w/T1"] .retrying[data-try]').length, 1, "the bump's icon is what says it retries");
  const refresh = b.root.querySelector('#refresh');
  assert.equal(refresh.disabled, false);
  b.page.fire(refresh, 'click');
  assert.equal(retries, 1);
  B.loadBoard = load;
  down = false;
  B.linkUp();
  await b.settle();
  assert.deepEqual(sentNoIds(b).slice(1).map(([k]) => k), ['card-bump', 'item-message'], 'in the order tapped');
  assert.deepEqual(outboxStates(b), []);
  b.view.unmount();
});

// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
test('a message sent while the link reconnects goes at once, whatever the link says', async () => {
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] } });
  await b.settle();
  const { B } = b.view;
  B.linkDown();
  B.loadBoard = () => new Promise(() => {});
  b.page.fire(b.root.querySelector('#refresh'), 'click');
  assert.equal(B.state.link, 'reconnecting');
  const form = b.root.querySelector('form[data-reply="w/T1"]');
  form.querySelector('textarea').value = 'Mid reconnect';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual(outboxStates(b), []);
  assert.deepEqual(sentNoIds(b).map(([k]) => k), ['item-message']);
  b.view.unmount();
});

test("a send that gets no answer at all marks the board out of reach and reads retrying, and the link coming back sends it at once; one with no answer reads sending until 15 s are up", async () => {
  const unreachable = () => Promise.reject(Object.assign(new TypeError('Failed to fetch'), { unreachable: true }));
  let send = unreachable;
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: (...args) => send(...args) });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const reply = async (text) => { form().querySelector('textarea').value = text; b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('button[data-intent="reply"]') }); await b.settle(); };
  await reply('First');
  await reply('Second');
  assert.equal(b.view.B.state.link, 'offline');
  assert.deepEqual([threadLines(b, 'w/T1'), b.sent.length], [['First (retrying…)', 'Second (retrying…)'], 1], 'the second waits for the first');

  send = (kind, data, server) => ({ id: 'e1', board: structuredClone(server.board) });
  b.view.B.linkUp();
  await b.settle();
  assert.deepEqual([outboxStates(b), b.sent.slice(1).map(([, d]) => d.text)], [[], ['First', 'Second']]);

  send = () => new Promise(() => {});
  await reply('Third');
  const third = () => threadLines(b, 'w/T1').at(-1);
  b.page.runTimers(14_999);
  await b.settle();
  assert.equal(third(), 'Third (sending…)');
  b.page.runTimers(15_000);
  await b.settle();
  assert.equal(third(), 'Third (retrying…)');
  assert.ok(b.root.querySelector('[data-thread="w/T1"] button[data-try]') && b.root.querySelector('[data-thread="w/T1"] button[data-unsend]'));
  b.view.unmount();
});

test("the board's Settings view, mounted then unmounted, leaves no listener, interval, timer or watch behind, and stops retrying a load", async () => {
  const page = fakePage(memoryStorage().localStorage);
  let fetches = 0;
  page.win.fetch = () => { fetches++; return Promise.reject(new Error('offline')); };
  const loaded = page.left();
  const views = page.win.AppViews;
  assert.deepEqual(Object.keys(views).sort(), ['frame', 'hub', 'settings']);
  const view = { kind: 'settings', route: 'board-a' };
  assert.equal(typeof views.settings.markup(view), 'string');
  const v = views.settings.create(new page.El(), 'https://mac.ts.net/board-a', { view, reload() {} });
  v.mount();
  v.B.toast('Saved');
  await new Promise((r) => setImmediate(r));
  const mounted = page.left();
  assert.ok(mounted.timeouts > loaded.timeouts, JSON.stringify(mounted));
  v.unmount();
  assert.deepEqual(page.left(), loaded);
  const sent = fetches;
  v.mount();
  await new Promise((r) => setImmediate(r));
  v.unmount();
  await new Promise((r) => setImmediate(r));
  assert.ok(fetches > sent);
  assert.deepEqual(page.left(), loaded);
});

// One Board Settings page on a fake board: /api/settings answers what is saved, and a POST is kept in posts and merged
// into it, or answers s.refuse while that holds an error. Other URLs answer from routes by their ending. The board's
// rules events answer s.rules, each read counted in s.rulesReads; ctx goes to the view.
// dom: a mini-dom.mjs root that parses what the view draws, for a test that reads inside it.
// overrides and defaults are the board's Auto overrides and the hub's Board defaults, off unless given, which the
// server's settings answer carries, its settings taking the override else the default.
const AUTO_KEYS = ['auto_merge', 'auto_close', 'auto_start', 'pull_issues', 'linear_mirror'];
// → a function giving every refusal showing on page: a note under its control, or a toast where the page has no DOM
function refusalsOn(page, Element = null) {
  const toasts = [];
  page.win.BoardToasts.create = () => ({ toast: (text) => toasts.push(text), destroy() {} });
  if (Element) Element.prototype.getBoundingClientRect = () => ({ top: 10, bottom: 30, left: 0, right: 40, width: 40, height: 20 });
  return () => [...(Element ? page.win.document.body.querySelectorAll('.change-refused') : [])].map((note) => note.textContent).concat(toasts.splice(0));
}
// How a control shows a change on its way: null for none, else whether its last try failed.
const changing = (el) => (el.classList.contains('changing') ? (el.classList.contains('retrying') ? 'retrying' : 'saving') : null);

function settingsPage({ settings = {}, overrides = {}, defaults = {}, board = {}, routes = {}, ctx = {}, dom = false, drafts = draftServer() } = {}) {
  const page = fakePage(memoryStorage().localStorage);
  serveDrafts(page.win, drafts);
  const Element = dom && miniDom(page.Target, page.win.document).Element;
  const root = dom ? page.win.document.body.appendChild(new Element('div')) : new page.El();
  const s = { page, root, posts: [], confirms: [], confirmAnswer: true, chosen: [], chooseAnswer: 'now', refuse: '', saved: { ...settings }, overrides: { ...overrides },
    defaults: Object.fromEntries(AUTO_KEYS.map((k) => [k, k === 'pull_issues' ? defaults[k] ?? 'off' : defaults[k] === true])), rules: [], rulesReads: 0,
    descriptionPosts: [], description: { description: 'Sells shoes', source: 'new-board', at: '2026-11-12T12:00:00' }, refusals: refusalsOn(page, Element) };
  const site = page.win.ClaudeSite.site;
  page.win.ClaudeSite.site = (r) => ({ ...site(r), events: async (opts) => { if (opts?.kind !== 'rules') return []; s.rulesReads++; return structuredClone(s.rules); } });
  page.win.BoardDialogs.confirm = async (text) => { s.confirms.push(text); return s.confirmAnswer; };
  page.win.BoardDialogs.choose = async (...args) => { s.chosen.push(args); return s.chooseAnswer; };
  page.win.fetch = async (url, opts = {}) => {
    let body = url.endsWith('/api/board') ? board : Object.entries({ '/api/scripts': { repo: [], repo_text: {}, scripts: [], off: [], back_on: [], to_repo: {}, shared: [] }, ...routes }).find(([end]) => url.endsWith(end))?.[1] ?? {};
    if (url.endsWith('/api/description')) {
      if (opts.method === 'POST') {
        s.descriptionPosts.push(JSON.parse(opts.body));
        if (s.refuse) return { ok: false, status: 400, text: async () => JSON.stringify({ error: s.refuse }), json: async () => ({ error: s.refuse }) };
        s.description = { description: JSON.parse(opts.body).description, source: 'settings', at: '2026-11-16T12:00:00' };
      }
      body = s.description;
    }
    if (url.endsWith('/api/settings')) {
      if (opts.method === 'POST') {
        s.posts.push(JSON.parse(opts.body));
        if (s.refuse) return { ok: false, status: 400, text: async () => JSON.stringify({ error: s.refuse }), json: async () => ({ error: s.refuse }) };
        for (const [k, v] of Object.entries(JSON.parse(opts.body))) {
          // The board keeps Pull in issues' since mark, which reads back as no setting.
          if (k === 'pull_issues_since') continue;
          if (!AUTO_KEYS.includes(k)) s.saved = { ...s.saved, [k]: v };
          else if (v === null) delete s.overrides[k];
          else s.overrides[k] = v;
        }
      }
      body = { settings: { ...s.saved, ...Object.fromEntries(AUTO_KEYS.map((k) => [k, k in s.overrides ? s.overrides[k] : s.defaults[k]])) }, overrides: { ...s.overrides }, defaults: s.defaults };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  if (dom) root.innerHTML = page.win.AppViews.settings.markup({}, {});
  s.view = page.win.AppViews.settings.create(s.root, '/orch', ctx);
  s.mount = async () => { s.view.mount(); await tick(); return s; };
  s.set = async (el, value, field = 'value') => { el[field] = value; page.fire(el, 'change'); await tick(); };
  return s;
}

// docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md
test("Board Settings reads Claude's replies to a rules change when it opens and on each of its board's change signals, never on a timer", async () => {
  let signalled = null;
  const s = await settingsPage({ ctx: { signal: (fn) => { signalled = fn; return () => { signalled = null; }; } } }).mount();
  const replies = () => s.root.querySelector('#rulesReplies').innerHTML;
  assert.equal(s.rulesReads, 1);
  assert.equal(s.page.left().watches, 0, 'no events watch');
  s.rules = [{ id: 'r1', kind: 'rules', reply: null }];
  signalled();
  await tick();
  assert.deepEqual([s.rulesReads, /Waiting for Claude/.test(replies())], [2, true]);
  for (const ms of [5000, 10000, 15000, 30000, 60000]) s.page.runIntervals(ms);
  s.page.runTimers();
  await tick();
  assert.equal(s.rulesReads, 2, 'no timer reads the replies');
  s.rules = [{ id: 'r1', kind: 'rules', reply: { html: '<p>Noted.</p>' } }];
  signalled();
  await tick();
  assert.match(replies(), /Noted\./);
  s.view.unmount();
  assert.equal(signalled, null, 'closing lets go of the signal');
});

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
test("Board Settings' collapsed Overrides group counts the board's overrides in its head and draws each Auto setting Hub default (its value), On, Off, saving a tap at once, Hub default as null", async () => {
  const s = await settingsPage({ dom: true, overrides: { auto_merge: true }, defaults: { auto_close: true } }).mount();
  const $ = (sel) => s.root.querySelector(sel);
  const row = (key) => s.root.querySelectorAll(`[data-override="${key}"]`).map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
  const tap = async (key, value) => { s.page.fire($('#overrideRows'), 'click', { target: $(`[data-override="${key}"][value="${value}"]`) }); await tick(); await tick(); };
  assert.equal($('#overrides').tagName, 'DETAILS');
  assert.equal($('#overrides').open, false, 'collapsed');
  assert.equal($('#overrides summary').textContent, 'Overrides · 1');
  assert.deepEqual(s.root.querySelectorAll('#overrideRows .model-label').map((l) => l.textContent), ['Pull in issues', 'Mirror Linear issues', 'Auto merge', 'Close', 'Auto start']);
  // docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md: the Autonomous switches come last,
  // under their own head, which sits right above Auto merge.
  const head = $('#overrideRows h2');
  assert.equal(head.textContent, 'Autonomous');
  assert.equal(head.nextSibling.textContent, 'What this board does without your tap. Only you change these.');
  assert.equal(head.nextSibling.nextSibling, $('[data-override-row="auto_merge"]'));
  assert.deepEqual(row('auto_close'), [['Hub default (On)', 'true'], ['Off', 'false'], ['On', 'false']]);
  assert.deepEqual(row('auto_merge'), [['Hub default (Off)', 'false'], ['Off', 'false'], ['On', 'true']]);
  assert.match(s.root.querySelector('[data-override-row="auto_close"]').textContent, /marks a task Done without your tap/);

  await tap('auto_close', 'off');
  assert.deepEqual(s.posts.at(-1), { auto_close: false });
  assert.deepEqual(row('auto_close'), [['Hub default (On)', 'false'], ['Off', 'true'], ['On', 'false']]);
  assert.deepEqual([$('#overrides summary').textContent, $('#auto_closeStatus').textContent], ['Overrides · 2', 'Saved. Only your Done closes a task.']);
  await tap('auto_merge', 'default');
  await tap('auto_close', 'default');
  assert.deepEqual(s.posts.slice(-2), [{ auto_merge: null }, { auto_close: null }]);
  assert.deepEqual([$('#overrides summary').textContent, row('auto_merge')[0]], ['Overrides · none', ['Hub default (Off)', 'true']]);
  const posted = s.posts.length;
  await tap('auto_close', 'default');
  assert.equal(s.posts.length, posted, 'the pressed choice sends nothing');
  assert.deepEqual(s.confirms, [], 'only turning Auto-merge on asks');

  // Turning Auto-merge on asks first; No sends nothing.
  s.confirmAnswer = false;
  await tap('auto_merge', 'on');
  assert.deepEqual([s.confirms.length, s.posts.length, row('auto_merge')[0][1]], [1, posted, 'true']);
  s.confirmAnswer = true;
  await tap('auto_merge', 'on');
  assert.deepEqual([s.posts.at(-1), $('#auto_mergeStatus').textContent], [{ auto_merge: true }, 'Saved. Each verified task merges into the base branch by itself.']);
  s.refuse = 'Cannot save';
  await tap('auto_close', 'on');
  assert.deepEqual([row('auto_close')[0][1], s.refusals()], ['true', ['Not saved: Cannot save']]);
  s.view.unmount();
});

// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
test("Board Settings' Pull in issues takes Hub default, Off, Assigned only or All; turning it on from Off counts the backlog and asks all or only new", async () => {
  const s = settingsPage({ dom: true, routes: { 'api/issue-backlog?mode=all': { backlog: { count: 4, more: true } }, 'api/issue-backlog?mode=assigned': { backlog: { count: 1, more: false } } } });
  await s.mount();
  const $ = (sel) => s.root.querySelector(sel);
  const row = () => s.root.querySelectorAll('[data-override="pull_issues"]').map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
  const tap = async (value) => { s.page.fire($('#overrideRows'), 'click', { target: $(`[data-override="pull_issues"][value="${value}"]`) }); for (let i = 0; i < 4; i++) await tick(); };
  assert.deepEqual(row(), [['Hub default (Off)', 'true'], ['Off', 'false'], ['Assigned only', 'false'], ['All', 'false']]);
  s.chooseAnswer = null;
  await tap('all');
  assert.deepEqual([s.posts.length, JSON.parse(JSON.stringify(s.chosen.map(([title, , choices]) => [title, choices.map((c) => c.value)])))], [0, [['Pull in 4+ open issues?', ['all', 'now']]]], 'Cancel saves nothing');
  s.chooseAnswer = 'now';
  await tap('all');
  assert.deepEqual([s.posts.at(-1), row()[3][1], $('#pull_issuesStatus').textContent], [{ pull_issues: 'all', pull_issues_since: 'now' }, 'true', 'Saved. Each open issue no task names comes in as a task to discuss.']);
  await tap('assigned');
  assert.deepEqual([s.posts.at(-1), s.chosen.length], [{ pull_issues: 'assigned' }, 2], 'already on, it asks nothing');
  await tap('off');
  s.chooseAnswer = 'all';
  await tap('assigned');
  assert.deepEqual([s.posts.at(-1), s.chosen.at(-1)[0]], [{ pull_issues: 'assigned', pull_issues_since: null }, 'Pull in 1 open issue?']);
  s.view.unmount();
});

// docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md
test("Board Settings' Mirror Linear issues shows only while the board's tickets are in Linear, and saves its override at once", async () => {
  const hidden = async (settings) => {
    const s = await settingsPage({ settings, dom: true }).mount();
    const out = s.root.querySelector('[data-override-row="linear_mirror"]').hidden;
    s.view.unmount();
    return out;
  };
  assert.deepEqual([await hidden({}), await hidden({ tickets: { source: 'github' } })], [true, true], 'no ticket source, or GitHub issues: no row');
  const s = await settingsPage({ settings: { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'P' } }, dom: true }).mount();
  const $ = (sel) => s.root.querySelector(sel);
  assert.equal($('[data-override-row="linear_mirror"]').hidden, false);
  assert.deepEqual(s.root.querySelectorAll('[data-override="linear_mirror"]').map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Hub default (Off)', 'true'], ['Off', 'false'], ['On', 'false']]);
  s.page.fire($('#overrideRows'), 'click', { target: $('[data-override="linear_mirror"][value="on"]') });
  for (let i = 0; i < 4; i++) await tick();
  assert.deepEqual([s.posts.at(-1), s.confirms, $('#linear_mirrorStatus').textContent], [{ linear_mirror: true }, [], 'Saved. Mirrors each task’s conversation between Linear and kickflip.']);
  s.view.unmount();
});

test("Board Settings' Mirror Linear issues names your issues only while Pull in issues is Assigned, and says what Off does", async () => {
  const s = await settingsPage({ settings: { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'P' } }, overrides: { pull_issues: 'assigned', linear_mirror: true }, dom: true }).mount();
  const $ = (sel) => s.root.querySelector(sel);
  const sub = () => $('[data-override-sub="linear_mirror"]').textContent;
  const tap = async (key, value) => {
    s.page.fire($('#overrideRows'), 'click', { target: $(`[data-override="${key}"][value="${value}"]`) });
    for (let i = 0; i < 4; i++) await tick();
  };
  assert.equal(sub(), 'Mirrors each task’s conversation between Linear and kickflip, on issues assigned to you.');
  await tap('linear_mirror', 'off');
  assert.equal($('#linear_mirrorStatus').textContent, 'Saved. Responds on Linear only to comments that say kickflip or !kf.');
  await tap('linear_mirror', 'on');
  assert.equal($('#linear_mirrorStatus').textContent, 'Saved. Mirrors each task’s conversation between Linear and kickflip, on issues assigned to you.');
  await tap('pull_issues', 'all');
  assert.equal(sub(), 'Mirrors each task’s conversation between Linear and kickflip.');
  s.view.unmount();
});

// docs/adr/2026-11-19-1000-the-orchestrator-always-works-as-high.md
test('Board Settings has no Tool use row', async () => {
  const s = await settingsPage({ settings: {}, dom: true }).mount();
  assert.doesNotMatch(s.root.innerHTML, /Tool use|toolUse|data-tool-use/);
  s.view.unmount();
});

// docs/adr/2026-11-16-2000-board-settings-edits-the-boards-description.md
test("Board Settings' Description textarea shows the saved text and how it was set, saves on blur and says how, stays empty when emptied, and sends nothing for an unchanged one", async () => {
  const s = settingsPage({ dom: true });
  await s.mount();
  const box = s.root.querySelector('#boardDescription');
  const source = () => s.root.querySelector('#boardDescriptionSource').textContent;
  const status = () => s.root.querySelector('#boardDescriptionStatus').textContent;
  const blur = async () => { s.page.fire(box, 'blur'); await tick(); };
  assert.deepEqual([box.value, box.disabled, source()], ['Sells shoes', false, 'Set at New board · 11/12']);
  await blur();
  assert.deepEqual(s.descriptionPosts, []);
  // A window or tab switch says blur with the box still the focused one.
  box.focus();
  box.value = 'Sells sh';
  s.page.fire(box, 'blur');
  await tick();
  assert.deepEqual([box.value, s.descriptionPosts], ['Sells sh', []]);
  box.value = '';
  box.blur();
  await blur();
  const needs = 'A board needs a description · still using the saved one.';
  assert.deepEqual([box.value, status(), s.descriptionPosts], ['', needs, []]);
  s.page.fire(box, 'input');
  assert.equal(status(), '');
  // The answer to a save still out leaves a box emptied since alone.
  const fetched = s.page.win.fetch;
  let release;
  s.page.win.fetch = async (url, opts) => {
    if (opts?.method === 'POST') await new Promise((resolve) => { release = resolve; });
    return fetched(url, opts);
  };
  box.value = 'Sells boots';
  await blur();
  box.value = '';
  await blur();
  release();
  await tick();
  assert.deepEqual([box.value, status()], ['', needs]);
  s.page.win.fetch = fetched;
  s.page.fire(box, 'input');
  box.value = ' Sells shoes and socks ';
  await blur();
  assert.deepEqual(s.descriptionPosts, [{ description: 'Sells boots' }, { description: 'Sells shoes and socks' }]);
  assert.deepEqual([box.value, source(), status()], ['Sells shoes and socks', 'Edited here · 11/16', 'Saved. The hub routes by it from the next request.']);
  s.refuse = 'A description is at most 240 characters';
  box.value = 'Too long';
  await blur();
  assert.deepEqual([box.value, s.refusals()], ['Sells shoes and socks', ['Not saved: A description is at most 240 characters']]);
  s.view.unmount();
});

// docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md
test("Board Settings has no Builders or Orchestrators: those are Hub settings' alone, and the page asks the hub for no board model", async () => {
  const s = settingsPage({ dom: true });
  const asked = [];
  const base = s.page.win.fetch;
  s.page.win.fetch = async (url, opts = {}) => { asked.push(url); return base(url, opts); };
  await s.mount();
  for (const id of ['boardModels', 'buildersModel', 'orchestratorsModel', 'orchestratorRestart']) assert.equal(s.root.querySelector(`#${id}`), null, id);
  assert.doesNotMatch(s.root.innerHTML, /Builders|Orchestrators|Restart the session now/);
  assert.deepEqual(asked.filter((url) => url.includes('board-model')), []);
  s.view.unmount();
});

// docs/adr/2026-11-05-1823-board-settings-picks-which-build-script-a-board-runs.md
test("Board Settings' Build target lists the repo's build scripts with a default, names the script it runs and saves a pick at once", async () => {
  const s = await settingsPage({ settings: { build_target: 'gone' }, board: { kind: 'web' }, routes: { '/api/build-targets': { targets: ['ios', 'web'] } } }).mount();
  const select = s.root.querySelector('#buildTarget'), sub = s.root.querySelector('#buildTargetSub'), status = s.root.querySelector('#buildTargetStatus');
  const options = () => [...select.innerHTML.matchAll(/<option value="([^"]*)"( selected)?/g)].map((m) => m[1] + (m[2] ? '*' : ''));
  assert.equal(select.disabled, false);
  assert.deepEqual(options(), ['', 'ios', 'web', 'gone*'], 'a saved script no longer on main stays listed, picked');
  assert.match(sub.innerHTML, /\.kickflip\/build-gone\b/);
  await s.set(select, 'ios');
  assert.deepEqual(s.posts.at(-1), { build_target: 'ios' });
  assert.match(sub.innerHTML, /\.kickflip\/build-ios\b/);
  assert.match(status.textContent, /\.kickflip\/build-ios\b/);
  assert.deepEqual(options(), ['', 'ios*', 'web']);
  await s.set(select, '');
  assert.deepEqual(s.posts.at(-1), { build_target: null });
  assert.match(sub.innerHTML, /\.kickflip\/build\b(?!-)/);
  s.refuse = 'Cannot save';
  await s.set(select, 'web');
  assert.deepEqual([select.value, s.refusals()], ['', ['Not saved: Cannot save']]);
  s.view.unmount();
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// A Board Settings page whose server keeps the scripts view: GET and POST api/scripts, a save or a Delete.
// off, back_on and to_repo are the view's (board/script-homes.mjs): use_kickflip and to_repo POSTs change off and to_repo.
// A tap on the Discard or Undo of the edit form id in Board Settings, by pointer, then letGo(): its Undo's time running out.
async function editTap(s, act, id) {
  s.page.fire(s.root, 'click', { target: s.root.querySelector(`[data-edit-${act}="${id}"]`) });
  s.page.win.document.activeElement = null;
  await tick();
}
async function letGo(s) { s.page.advance(3100); s.page.runTimers(100); await tick(); }

function scriptsPage({ repo = [], kickflip = {}, off = [], back_on = [], to_repo = {}, shared = [], drafts = draftServer() } = {}) {
  const s = settingsPage({ dom: true, drafts, board: { reviewers: [] } });
  s.scripts ={ ...kickflip };
  s.off = [...off];
  s.toRepo = { ...to_repo };
  s.backOn = [...back_on];
  s.scriptPosts = [];
  s.reads = { targets: 0, permissions: 0 };
  const view = () => ({ repo, repo_text: Object.fromEntries(repo.map((name) => [name, `#!/bin/sh\necho repo ${name}\n`])), scripts: [...new Set(['build', ...Object.keys(s.scripts).filter((n) => n !== 'release').sort(), ...('release' in s.scripts ? ['release'] : []), 'test'])].map((name) => ({ name, text: s.scripts[name] ?? '' })),
    saved_at: Object.fromEntries(Object.keys(s.scripts).map((name) => [name, new Date(NOW).toISOString()])), off: s.off, back_on: s.backOn.splice(0), to_repo: s.toRepo, shared });
  const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 400, text: async () => JSON.stringify(body), json: async () => body });
  const base = s.page.win.fetch;
  s.page.win.fetch = async (url, opts = {}) => {
    if (url.endsWith('/api/build-targets')) { s.reads.targets++; return answer({ targets: [...new Set([...repo, ...Object.keys(s.scripts)])].filter((n) => n.startsWith('build-')).map((n) => n.slice(6)).sort() }); }
    if (url.endsWith('/api/permissions')) { s.reads.permissions++; return answer({ permissions: [] }); }
    if (!url.endsWith('/api/scripts')) return base(url, opts);
    if (opts.method !== 'POST') return answer(view());
    const body = JSON.parse(opts.body);
    s.scriptPosts.push(body);
    if (s.refuse) return answer({ error: s.refuse }, false);
    if (typeof body.use_kickflip === 'boolean') s.off = body.use_kickflip ? s.off.filter((n) => n !== body.name) : [...s.off, body.name];
    else if (body.to_repo) s.toRepo = { ...s.toRepo, [body.name]: { key: 'audit/T-9', title: `chore(kickflip): ${body.name} script into the repo for Audit` } };
    else if (body.delete) { delete s.scripts[body.name]; s.off = s.off.filter((n) => n !== body.name); } else s.scripts[body.name] = body.text;
    return answer(view());
  };
  s.$ = (sel) => s.root.querySelector(sel);
  s.boxes = () => s.root.querySelectorAll('#scriptsList textarea').map((t) => [t.id, t.value]);
  s.listed = () => s.root.querySelectorAll('[data-script-row]').map((r) => r.dataset.scriptRow);
  s.tap = async (sel) => { const el = s.$(sel); s.page.fire(el.closest('#scriptsList') ?? el.closest('#scriptRows') ?? el.closest('#scriptsPage') ?? el, 'click', { target: el }); await tick(); await tick(); };
  s.home = (name) => s.$(`[data-script-home="${name}"]`).innerHTML;
  s.save = async (name) => { s.page.fire(s.$('#scriptsList'), 'click', { target: s.$(`[data-script-save="${name}"]`) }); await tick(); await tick(); };
  s.remove = async (name) => { s.page.fire(s.$('#scriptsList'), 'click', { target: s.$(`[data-script-delete="${name}"]`) }); await tick(); await tick(); };
  s.type = (name, text) => { const box = s.$(`#script-${name}`); box.value = text; s.page.fire(s.$('#scriptsList'), 'input', { target: box }); };
  s.own = (name) => s.$(`[data-script-own="${name}"]`);
  s.tick = async (name) => { const box = s.own(name); box.checked = !box.checked; s.page.fire(s.$('#scriptsList'), 'change', { target: box }); await tick(); await tick(); };
  s.note = (name) => s.$(`[data-script-note="${name}"]`).textContent;
  s.slot = (name) => s.$(`[data-script-slot="${name}"]`).textContent;
  s.edit = async (act, name) => editTap(s, act, `form:script:${name}`);
  s.toRepoTap = async (name) => { s.page.fire(s.$('#scriptsList'), 'click', { target: s.$(`[data-script-to-repo="${name}"]`) }); await tick(); await tick(); };
  return s;
}

// docs/adr/2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md
test("Board Settings' Scripts: Use kickflip's copy is ticked on each kickflip box, disabled with no repo copy, turns kickflip's off, and Add to repo files its task and links it", async () => {
  const s = await scriptsPage({ repo: ['build', 'build-ios', 'test'], kickflip: { build: '#!/bin/sh\necho mine\n', 'build-ios': '#!/bin/sh\necho ios\n', 'build-mac': '#!/bin/sh\necho mac\n', 'build-web': '#!/bin/sh\necho web\n', release: '#!/bin/sh\necho ship\n' },
    off: ['build-ios'], back_on: ['release'], to_repo: { 'build-web': { key: 'audit/T-4', title: 'chore(kickflip): build-web script into the repo for Audit' } } }).mount();
  await tick();
  const names = ['build', 'build-ios', 'build-mac', 'build-web', 'release', 'test'];
  assert.deepEqual(names.map(s.home), [
    'Runs kickflip’s copy, over the repo’s <code>.kickflip/build</code>.',
    'Runs the repo’s <code>.kickflip/build-ios</code>.',
    'Runs kickflip’s copy. The repo has none.',
    'Runs kickflip’s copy. The repo has none.',
    'Runs kickflip’s copy. The repo has none.',
    'Runs the repo’s <code>.kickflip/test</code>, read only here.',
  ]);
  assert.match(s.$('#scriptsNames').textContent, /Turned back on: Release$/, 'the row says it, as the read that answers it is the only one that does');
  assert.deepEqual(names.map((n) => s.$(`[data-script-repo="${n}"]`)?.textContent ?? null), [null, '#!/bin/sh\necho repo build-ios\n', null, null, null, '#!/bin/sh\necho repo test\n'], 'the repo’s text shows for each script that runs from the repo');
  assert.equal(s.$('#script-build-ios').value, '#!/bin/sh\necho ios\n', 'kickflip’s copy, off, stays in its own box');
  assert.deepEqual(names.map((n) => s.own(n) && [s.own(n).checked, s.own(n).disabled]), [[true, false], [false, false], [true, true], [true, true], [true, true], null], 'the checkbox: ticked unless off, disabled with no repo copy, none on a repo-only box');
  assert.match(s.$('[for="own-build"]').textContent, /Use kickflip’s copy/);
  assert.deepEqual(names.map((n) => [Boolean(s.$(`[data-script-delete="${n}"]`)), Boolean(s.$(`[data-script-to-repo="${n}"]`))]),
    [[true, false], [true, false], [false, true], [false, false], [false, true], [false, false]], 'Delete with a repo copy; Add to repo without, until its task is filed');
  assert.match(s.$('[data-script-to-repo="build-mac"]').closest('.script-box').innerHTML, /On until the repo has <code>\.kickflip\/build-mac<\/code>\./);
  assert.equal(s.$('#script-build-webStatus').innerHTML, 'Filed <a href="#selectedCard=audit%2FT-4">chore(kickflip): build-web script into the repo for Audit</a>');
  assert.equal(s.$('#script-releaseStatus').innerHTML, 'Turned back on: main no longer has <code>.kickflip/release</code>.');
  assert.match(s.$('#buildTargetSub').innerHTML, /kickflip’s <code>build<\/code>/);

  const reads = { ...s.reads };
  await s.tick('build');
  assert.deepEqual(s.scriptPosts.at(-1), { name: 'build', use_kickflip: false });
  assert.deepEqual([s.own('build').checked, s.home('build')], [false, 'Runs the repo’s <code>.kickflip/build</code>.']);
  assert.match(s.$('#buildTargetSub').innerHTML, /<code>\.kickflip\/build<\/code> from each task’s branch/, 'Build target names the copy that runs');
  assert.deepEqual([s.reads.targets > reads.targets, s.reads.permissions > reads.permissions], [true, true], 'the targets and Run release script follow');
  assert.equal(s.$('#script-releaseStatus').innerHTML, '', 'the turned back on line shows once');
  s.type('build', '#!/bin/sh\necho edited\n');
  await s.save('build');
  assert.deepEqual([s.own('build').checked, s.$('#script-buildStatus').textContent], [false, 'Saved. kickflip’s copy is off, so the repo’s .kickflip/build still runs.'], 'Save keeps the checkbox as it is');
  await s.remove('build-ios');
  assert.equal(s.$('#script-build-iosStatus').textContent, 'Deleted. The repo’s .kickflip/build-ios runs, as it did.');
  await s.tick('build');
  assert.deepEqual([s.scriptPosts.at(-1), s.own('build').checked], [{ name: 'build', use_kickflip: true }, true]);

  await s.toRepoTap('build-mac');
  assert.deepEqual(s.scriptPosts.at(-1), { name: 'build-mac', to_repo: true });
  assert.deepEqual([Boolean(s.$('[data-script-to-repo="build-mac"]')), s.$('#script-build-macStatus').innerHTML],
    [false, 'Filed <a href="#selectedCard=audit%2FT-9">chore(kickflip): build-mac script into the repo for Audit</a>']);
  s.refuse = 'chore(kickflip): release script into the repo for Audit is already filed';
  await s.toRepoTap('release');
  assert.deepEqual([Boolean(s.$('[data-script-to-repo="release"]')), s.refusals()], [true, [`Not saved: ${s.refuse}`]]);
  s.view.unmount();
});

test("Board Settings' Scripts names each script's home, kickflip's copy over the repo's, offers Delete only on a copy the repo has its own of, and a Delete runs the repo's again", async () => {
  const s = await scriptsPage({ repo: ['build-web', 'release', 'test'], kickflip: { build: '#!/bin/sh\necho kickflip\n', release: '#!/bin/sh\necho mine\n' } }).mount();
  await tick();
  assert.deepEqual(s.listed(), ['build', 'build-web', 'release', 'test'], "the repo's build targets are listed too");
  assert.deepEqual(['build', 'build-web', 'release', 'test'].map(s.home), [
    'Runs kickflip’s copy. The repo has none.',
    'Runs the repo’s <code>.kickflip/build-web</code>, read only here.',
    'Runs kickflip’s copy, over the repo’s <code>.kickflip/release</code>.',
    'Runs the repo’s <code>.kickflip/test</code>, read only here.',
  ]);
  assert.deepEqual(['build', 'build-web', 'release', 'test'].map((n) => Boolean(s.$(`[data-script-delete="${n}"]`))), [false, false, true, false]);
  assert.match(s.$('#buildTargetSub').innerHTML, /kickflip’s <code>build<\/code>/, 'Build target names the home that runs');
  assert.equal(s.$('#scriptsSource'), null, 'no Repo | Kickflip switch');
  const reads = { ...s.reads };
  await s.remove('release');
  assert.deepEqual(s.scriptPosts.at(-1), { name: 'release', delete: true });
  assert.deepEqual([s.home('release'), s.$('[data-script-repo="release"]').textContent, s.$('#script-releaseStatus').textContent, Boolean(s.$('[data-script-delete="release"]'))],
    ['Runs the repo’s <code>.kickflip/release</code>, read only here.', '#!/bin/sh\necho repo release\n', 'Deleted. The repo’s .kickflip/release runs again.', false]);
  assert.deepEqual([s.reads.targets > reads.targets, s.reads.permissions > reads.permissions], [true, true], 'the targets and Run release script follow the scripts');
  s.view.unmount();

  const none = await scriptsPage().mount();
  await tick();
  assert.equal(none.home('test'), 'None yet, in the repo or here.');
  assert.match(none.$('#buildTargetSub').innerHTML, /<code>\.kickflip\/build<\/code> from each task’s branch/);
  assert.deepEqual(none.boxes().map(([id]) => id), ['script-build', 'script-test'], 'no release script, no word of one');
  assert.doesNotMatch(none.$('#scriptsList').innerHTML + none.$('#scriptRows').innerHTML + none.$('#scriptsNames').innerHTML, /release/i);
  assert.equal(none.$('#scriptsNames').textContent, 'Build, Test2 missing', 'the row names the scripts and counts the missing');
  assert.equal(none.$('[data-script-facts="test"]').textContent, 'Missing');
  none.view.unmount();

  const repoOnly = await scriptsPage({ repo: ['release'] }).mount();
  await tick();
  assert.deepEqual(repoOnly.listed(), ['build', 'release', 'test'], "the repo's release script is listed");
  repoOnly.view.unmount();
});

// [Boards on one repo share the scripts kickflip holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md)
test('a script kickflip holds names the other boards on the repo that a save or a delete changes it on, and one read only here names none', async () => {
  const held = { 'build-web': '#!/bin/sh\necho web\n' };
  const s = await scriptsPage({ repo: ['build'], kickflip: held, shared: ['Shop', 'Billing'] }).mount();
  await tick();
  assert.equal(s.home('build-web'), 'Runs kickflip’s copy. The repo has none. Shared with Shop and Billing: a save or a delete here changes it there too.');
  assert.doesNotMatch(s.home('build'), /Shared/);
  await s.tap('[data-script-copy="build"]');
  assert.match(s.home('build'), /A save here overrides it\. Shared with Shop and Billing: a save or a delete here changes it there too\.$/);
  s.view.unmount();
  const alone = await scriptsPage({ kickflip: held }).mount();
  await tick();
  assert.equal(alone.home('build-web'), 'Runs kickflip’s copy. The repo has none.');
  alone.view.unmount();
});

// [Board Settings opens the scripts on a page of their own](../docs/adr/2026-12-24-1210-board-settings-opens-the-scripts-on-a-page-of-their-own.md)
test("a script that runs from the repo has no box until Make a copy for kickflip, which starts from the repo's text, and Discard takes it back", async () => {
  const s = await scriptsPage({ repo: ['build', 'test'] }).mount();
  await tick();
  assert.deepEqual([s.boxes(), s.$('[data-script-repo="build"]').textContent], [[], '#!/bin/sh\necho repo build\n']);
  await s.tap('[data-script-copy="build"]');
  assert.deepEqual(s.boxes(), [['script-build', '#!/bin/sh\necho repo build\n']]);
  assert.deepEqual([s.home('build'), s.$('[data-script-save="build"]').disabled, s.$('[data-script-facts="build"]').textContent, s.$('#scriptsList').hasAttribute('data-dirty')],
    ['Runs the repo’s <code>.kickflip/build</code>. A save here overrides it.', false, 'Runs the repo’sNot saved', false]);
  assert.equal(s.note('build'), 'Not saved. Builds and landings run the repo’s .kickflip/build until Save.');
  await s.edit('discard', 'build');
  assert.deepEqual([s.boxes(), s.slot('build'), s.note('build'), s.scriptPosts], [[], 'Undo', 'Discarded. The repo’s is back; Undo brings your edit back.', []]);
  await letGo(s);
  assert.deepEqual([s.slot('build'), s.note('build')], ['Make a copy for kickflip', '']);
  await s.tap('[data-script-copy="build"]');
  await s.save('build');
  assert.deepEqual([s.scriptPosts, s.home('build')], [[{ name: 'build', text: '#!/bin/sh\necho repo build\n' }], 'Runs kickflip’s copy, over the repo’s <code>.kickflip/build</code>.']);
  s.view.unmount();
});

test("Board Settings' Scripts code box shows each kickflip script, Save sends an edit and marks it saved, a refusal keeps the edit, and Add build target opens a new box", async () => {
  const s = await scriptsPage({ kickflip: { 'build-web': '#!/bin/sh\necho web\n', release: '#!/bin/sh\necho ship\n' } }).mount();
  await tick();
  assert.deepEqual(s.boxes(), [['script-build', ''], ['script-build-web', '#!/bin/sh\necho web\n'], ['script-release', '#!/bin/sh\necho ship\n'], ['script-test', '']]);
  const save = (name) => s.$(`[data-script-save="${name}"]`);
  assert.equal(save('build').disabled, true, 'nothing to save yet');
  s.type('build', '#!/bin/sh\necho build\n');
  assert.deepEqual([save('build').disabled, s.slot('build')], [false, 'Discard']);
  const reads = { ...s.reads };
  await s.save('build');
  assert.deepEqual(s.scriptPosts.at(-1), { name: 'build', text: '#!/bin/sh\necho build\n' });
  assert.deepEqual([save('build').disabled, s.slot('build'), s.$('#script-buildStatus').textContent],
    [true, '', 'Saved. Main rebuilds with it; each task takes it from its next build.']);
  assert.deepEqual([s.reads.targets > reads.targets, s.reads.permissions > reads.permissions], [true, true]);

  s.type('release', '  ');
  assert.deepEqual([save('release').disabled, s.slot('release')], [true, 'Discard'], 'an emptied box has nothing to save, and Discard brings the script back');
  s.refuse = 'another save of this script is under way';
  s.type('release', 'echo two\n');
  await s.save('release');
  assert.deepEqual([s.$('#script-release').value, s.refusals(), save('release').disabled, s.slot('release')], ['echo two\n', [`Not saved: ${s.refuse}`], false, 'Discard']);
  s.type('release', 'echo three\n');
  assert.deepEqual(s.refusals(), [], 'typing on drops the reason');
  s.refuse = '';
  s.type('release', '#!/bin/sh\necho ship\n');

  s.$('#scriptTarget').value = 'a b';
  s.page.fire(s.$('#scriptAdd'), 'submit');
  await tick();
  assert.deepEqual([s.boxes().length, s.$('#scriptAddStatus').textContent], [4, 'A target is letters, digits, “.”, “_” or “-”.']);
  s.$('#scriptTarget').value = 'ios';
  s.page.fire(s.$('#scriptAdd'), 'submit');
  await tick();
  assert.deepEqual(s.boxes().map(([id]) => id), ['script-build', 'script-build-ios', 'script-build-web', 'script-release', 'script-test']);
  assert.deepEqual([s.$('#scriptTarget').value, s.$('#scriptAddStatus').textContent], ['', '']);
  s.type('build-ios', '#!/bin/sh\necho ios\n');
  await s.save('build-ios');
  assert.deepEqual(s.scriptPosts.at(-1), { name: 'build-ios', text: '#!/bin/sh\necho ios\n' });
  assert.equal(s.$('#script-build-iosStatus').textContent, 'Saved. Pick it under Build target, in Board settings, to run it.');
  assert.equal(s.note('build-ios'), '');
  s.type('test', '#!/bin/sh\nnpm test\n');
  await s.save('test');
  assert.equal(s.$('#script-testStatus').textContent, 'Saved. The next merge runs it.');
  s.view.unmount();
});

// [Board Settings keeps unsaved edits as drafts, with Discard beside Save](../docs/adr/2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md)
const SCRIPT = { build: 'one\n', test: 'npm test\n' };
const DRAFT = 'form:script:build';
test('a script typed and not saved is there on the next open and on another device, runs nothing until Save, and Save empties it on both', async () => {
  const drafts = draftServer();
  const mac = await scriptsPage({ kickflip: SCRIPT, drafts }).mount();
  await tick();
  mac.type('build', 'two\n');
  assert.equal(mac.note('build'), 'Not saved. Builds and landings run the saved script until Save.');
  assert.match(mac.$('#scriptsNames').textContent, /1 not saved$/);
  assert.equal(mac.root.querySelector('[data-dirty]'), null, 'closing asks nothing');
  mac.view.unmount();
  await tick();
  assert.equal(drafts.kept('/orch', DRAFT).text, 'two\n');
  const phone = await scriptsPage({ kickflip: SCRIPT, drafts }).mount();
  await tick();
  assert.deepEqual(phone.boxes()[0], ['script-build', 'two\n']);
  assert.match(phone.note('build'), /^Not saved · draft from .+\. Builds and landings run the saved script until Save\.$/);
  assert.match(phone.$('#scriptsNames').textContent, /1 not saved$/);
  assert.deepEqual([phone.slot('build'), phone.slot('test'), mac.scriptPosts, phone.scriptPosts], ['Discard', '', [], []]);
  await phone.save('build');
  assert.deepEqual([phone.scriptPosts, phone.slot('build'), phone.note('build'), drafts.kept('/orch', DRAFT)], [[{ name: 'build', text: 'two\n' }], '', '', {}]);
  phone.view.unmount();
});

test('Discard puts the saved script back at once and Undo the edit, the draft going from the board once the Undo has run out, or as the page is left', async () => {
  const drafts = draftServer();
  const s = await scriptsPage({ kickflip: SCRIPT, drafts }).mount();
  await tick();
  s.type('build', 'two\n');
  s.page.runTimers(1000);
  await tick();
  await s.edit('discard', 'build');
  assert.deepEqual([s.boxes()[0][1], s.slot('build'), s.$('[data-script-save="build"]').disabled, s.note('build')], ['one\n', 'Undo', true, 'Discarded. The saved one is back; Undo brings your edit back.']);
  await s.edit('undo', 'build');
  assert.equal(s.slot('build'), 'Undo', 'a double tap on Discard discards');
  s.page.advance(500);
  await s.edit('undo', 'build');
  assert.deepEqual([s.boxes()[0][1], s.slot('build'), drafts.kept('/orch', DRAFT).text], ['two\n', 'Discard', 'two\n']);
  await s.edit('discard', 'build');
  s.page.win.document.activeElement = s.$('[data-edit-undo]');
  await letGo(s);
  assert.equal(s.slot('build'), 'Undo', 'keyboard focus stops its time');
  s.page.win.document.activeElement = null;
  await letGo(s);
  assert.deepEqual([s.slot('build'), s.note('build'), drafts.kept('/orch', DRAFT)], ['', '', {}]);
  s.type('build', 'three\n');
  await s.edit('discard', 'build');
  s.type('build', 'four\n');
  assert.deepEqual([s.slot('build'), s.note('build')], ['Discard', 'Not saved. Builds and landings run the saved script until Save.'], 'typing ends the Undo');
  await s.edit('discard', 'build');
  s.view.unmount();
  await tick();
  assert.deepEqual(drafts.kept('/orch', DRAFT), {}, 'leaving lets it go');
});

test('a build target added and never saved is kept as a draft, and Discard takes its box and row away', async () => {
  const drafts = draftServer();
  const mac = await scriptsPage({ kickflip: SCRIPT, drafts }).mount();
  await tick();
  mac.$('#scriptTarget').value = 'ios';
  mac.page.fire(mac.$('#scriptAdd'), 'submit');
  await tick();
  assert.deepEqual([mac.slot('build-ios'), mac.$('[data-script-save="build-ios"]').disabled, mac.note('build-ios')], ['Discard', true, 'Not saved. Builds and landings run nothing for this target until Save.']);
  mac.view.unmount();
  await tick();
  const s = await scriptsPage({ kickflip: SCRIPT, drafts }).mount();
  await tick();
  assert.deepEqual(s.listed(), ['build', 'build-ios', 'test']);
  await s.edit('discard', 'build-ios');
  assert.deepEqual([s.listed().includes('build-ios'), s.$('#script-build-ios').disabled, s.note('build-ios')], [true, true, 'Discarded. It goes; Undo brings your edit back.']);
  await letGo(s);
  assert.deepEqual([s.listed(), drafts.kept('/orch', 'form:script:build-ios')], [['build', 'test'], {}]);
  s.view.unmount();
});

test('a draft whose saved script changed since it began says so and shows it, and Save or Discard settles it', async () => {
  const drafts = draftServer();
  const open = async (kickflip) => { const s = await scriptsPage({ kickflip, drafts }).mount(); await tick(); return s; };
  const mac = await open(SCRIPT);
  mac.type('build', 'two\n');
  mac.view.unmount();
  await tick();
  const s = await open({ ...SCRIPT, build: 'theirs\n' });
  assert.match(s.note('build'), /^The saved script changed .+, after this draft began\. Save replaces it with yours; Discard takes it\.\s+See the saved scripttheirs\n$/);
  assert.equal(s.boxes()[0][1], 'two\n');
  await s.edit('discard', 'build');
  assert.equal(s.boxes()[0][1], 'theirs\n');
  s.page.advance(500);
  await s.edit('undo', 'build');
  await s.save('build');
  assert.deepEqual([s.scripts.build, s.note('build')], ['two\n', '']);
  s.type('build', 'five\n');
  assert.match(s.note('build'), /^Not saved\. /, 'the next draft begins from what was just saved');
  s.view.unmount();
});

test('words typed while a save is on its way stay a draft, Discard waiting meanwhile, and a script too long to keep says so', async () => {
  const drafts = draftServer();
  const s = await scriptsPage({ kickflip: SCRIPT, drafts }).mount();
  await tick();
  s.type('build', 'two\n');
  const saving = s.save('build');
  assert.equal(s.$('[data-edit-discard]').disabled, true);
  s.page.advance(5);
  s.type('build', 'three\n');
  await saving;
  assert.deepEqual([s.scripts.build, s.boxes()[0][1], s.note('build')], ['two\n', 'three\n', 'Not saved. Builds and landings run the saved script until Save.']);
  assert.equal(s.$('[data-edit-discard]').disabled, false);
  s.page.runTimers(1000);
  await tick();
  assert.equal(drafts.kept('/orch', DRAFT).text, 'three\n');
  s.type('build', 'x'.repeat(20_001));
  assert.match(s.note('build'), /Too long to keep as a draft: until you save it, it is in this window only\.$/);
  s.view.unmount();
});

// docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md
test('a read that fails after a save leaves Settings as it is, an edit elsewhere included, and is tried again until it answers', async () => {
  const s = await scriptsPage({ kickflip: SCRIPT }).mount();
  await tick();
  const answered = s.page.win.fetch;
  let down = false;
  s.page.win.fetch = async (url, opts = {}) => { if (down && opts.method !== 'POST') throw new TypeError('Failed to fetch'); return answered(url, opts); };
  s.type('test', 'npm run all\n');
  s.type('build', 'two\n');
  down = true;
  const reads = { ...s.reads };
  await s.save('build');
  for (let i = 0; i < 12; i++) { s.page.advance(5000); s.page.runTimers(5000); await tick(); }
  assert.deepEqual([s.$('.copy-note'), s.$('.down-landing'), Boolean(s.$('.settings-body').inert), s.root.classList.contains('down')], [null, null, false, false]);
  assert.equal(s.$('#script-test').value, 'npm run all\n');
  assert.deepEqual(s.reads, reads);
  down = false;
  for (let i = 0; i < 4; i++) { s.page.runTimers(5000); await tick(); }
  assert.ok(s.reads.targets > reads.targets && s.reads.permissions > reads.permissions, 'both are read once the board answers');
  assert.equal(s.$('#script-test').value, 'npm run all\n');
  s.view.unmount();
});

test('Settings closed and opened again while a save is on its way shows it land, with an edit in another script left as it is', async () => {
  const s = scriptsPage({ kickflip: SCRIPT });
  const win = /** @type {any} */ (s.page.win);
  // The rules editor's boxes need more of a page than this one.
  win.RulesEditor = { mount: () => ({ set() {}, close() {} }) };
  await s.mount();
  await tick();
  s.type('build', 'two\n');
  const answered = win.fetch;
  let land = () => {};
  const held = new Promise((resolve) => { land = () => resolve(undefined); });
  win.fetch =async (url, opts = {}) => { if (url.endsWith('/api/scripts') && opts.method === 'POST') await held; return answered(url, opts); };
  await s.save('build');
  s.view.unmount();
  s.root.innerHTML = win.AppViews.settings.markup({}, {});
  s.view = win.AppViews.settings.create(s.root, '/orch', {});
  await s.mount();
  await tick();
  s.type('test', 'npm run all\n');
  assert.deepEqual([s.slot('build'), s.$('[data-edit-discard="form:script:build"]').disabled, s.boxes()[0][1]], ['Discard', true, 'two\n']);
  land();
  for (let i = 0; i < 4; i++) await tick();
  assert.deepEqual([s.slot('build'), s.note('build'), s.boxes()], ['', '', [['script-build', 'two\n'], ['script-test', 'npm run all\n']]]);
  s.view.unmount();
});

test("a schedule's edit is a draft: another open shows it, Cancel is Discard once it changed, and Save sends the field that did", async () => {
  const drafts = draftServer();
  const schedules = [{ id: 'news', text: 'Sum up the news', cadence: 'every 4h', due_at: '2026-11-21T14:00:00Z' }, { id: 'digest', text: 'Weekly digest', cadence: 'at 09:00 mon', due_at: '2026-11-23T09:00:00Z' }];
  const posts = [];
  const open = async () => {
    const s = settingsPage({ dom: true, drafts, routes: { 'api/schedules': { schedules } } });
    const win = /** @type {any} */ (s.page.win);
    const base = win.fetch;
    win.fetch = async (url, opts = {}) => {
      if (url.endsWith('/api/schedules') && opts.method === 'POST') { const { id, ...set } = JSON.parse(opts.body); posts.push({ id, ...set }); Object.assign(schedules.find((x) => x.id === id), set); }
      return base(url, opts);
    };
    await s.mount();
    await tick();
    return Object.assign(s, {
      row: (id) => s.root.querySelector(`[data-schedule="${id}"]`),
      tap: async (id, act) => { s.page.fire(s.root.querySelector('#schedules'), 'click', { target: s.row(id).querySelector(`[data-act="${act}"]`) }); await tick(); await tick(); },
      typeIn: (id, field, value) => { const box = s.row(id).querySelector(`.schedule-${field}`); box.value = value; s.page.fire(s.root.querySelector('#schedules'), 'input', { target: box }); },
    });
  };
  const slot = (s, id) => s.row(id).querySelector('[data-edit-slot]').textContent;
  const mac = await open();
  await mac.tap('news', 'edit');
  assert.deepEqual([slot(mac, 'news'), mac.row('news').querySelector('[data-act="save"]').disabled], ['Cancel', true]);
  mac.typeIn('news', 'text', 'Sum up the week');
  assert.deepEqual([slot(mac, 'news'), mac.root.querySelector('[data-dirty]')], ['Discard', null]);
  mac.view.unmount();
  await tick();
  const s = await open();
  assert.equal(s.row('news').querySelector('.schedule-text').value, 'Sum up the week');
  assert.match(s.row('news').querySelector('[data-edit-note]').textContent, /^Not saved · draft from /);
  assert.equal(s.row('digest').querySelector('.schedule-text'), null, 'one with no draft stays closed');
  await editTap(s, 'discard', 'form:schedule:news');
  assert.deepEqual([s.row('news').querySelector('.schedule-text').value, slot(s, 'news')], ['Sum up the news', 'Undo']);
  s.page.advance(500);
  await editTap(s, 'undo', 'form:schedule:news');
  await s.tap('news', 'save');
  assert.deepEqual(posts, [{ id: 'news', text: 'Sum up the week' }]);
  assert.deepEqual([s.row('news').querySelector('.rule-text').textContent, s.root.querySelector('#schedulesStatus').textContent, drafts.kept('/orch', 'form:schedule:news')], ['Sum up the week', 'Saved.', {}]);
  await s.tap('news', 'edit');
  s.typeIn('news', 'cadence', 'every 6h');
  await editTap(s, 'discard', 'form:schedule:news');
  await letGo(s);
  assert.deepEqual([s.row('news').querySelector('.schedule-cadence').value, slot(s, 'news')], ['every 4h', 'Cancel'], 'the edit stays open on what is saved');
  await s.tap('news', 'cancel');
  assert.equal(s.row('news').querySelector('.schedule-text'), null);
  s.view.unmount();
});

// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
test("Board Settings' Reviewers ticks the board's picks from the hub's list, keeps ticks as a draft until Save or Discard, and draws the server's answer", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const drafts = draftServer();
  serveDrafts(page.win, drafts);
  const root = new page.El();
  const sent = [];
  let refuse = '';
  const listed = (picked) => [{ id: 'rann', name: 'Ann', slack_user: 'U1', github: 'ann' }, { id: 'rbob', name: 'Bob', slack_user: '', github: 'bob' }].map((r) => ({ ...r, picked: picked.includes(r.id) }));
  const refusals = refusalsOn(page);
  page.win.fetch = async (url, opts = {}) => {
    let body = /** @type {any} */ (url.endsWith('/api/board') ? { reviewers: listed(['rann']) } : {});
    if (opts.method === 'POST') {
      const data = JSON.parse(opts.body);
      sent.push([url.split('/').at(-1), data]);
      body = refuse ? { error: refuse } : { id: `e${sent.length}`, board: { reviewers: listed(['rann', 'rbob'].filter((id) => data.ticks[id] ?? id === 'rann')) } };
    }
    return { ok: !body.error, status: body.error ? 400 : 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  const view = page.win.AppViews.settings.create(root, '/orch', {});
  view.mount();
  await tick();
  const list = root.querySelector('#list'), status = root.querySelector('#saveStatus'), save = root.querySelector('#save');
  const tick_ = (pick, checked) => page.fire(list, 'change', { target: { dataset: { pick }, checked } });
  const saveNow = async () => { page.fire(save, 'click'); await tick(); await tick(); };
  assert.match(list.innerHTML, /Ann<span class="muted small sub">Slack U1 · GitHub ann<\/span>[^]*data-pick="rann" checked/);
  assert.match(list.innerHTML, /Bob<span class="muted small sub">No Slack person · GitHub bob<\/span>[^]*data-pick="rbob">/);
  assert.deepEqual([save.disabled, save.hidden, root.querySelector('#manageReviewers').hidden], [true, false, false]);
  const beside = () => /Discard|Undo(?=<\/button>)/.exec(root.querySelector('#saveDiscard').innerHTML)?.[0] ?? '';
  tick_('rbob', true);
  assert.deepEqual([save.disabled, beside(), 'data-dirty' in list.attrs], [false, 'Discard', false]);
  tick_('rbob', false);
  assert.deepEqual([save.disabled, beside()], [true, ''], 'ticking back is no change');
  tick_('rbob', true);
  page.fire(root, 'click', { target: { closest: () => ({ disabled: false, dataset: { editDiscard: 'form:reviewers' } }) } });
  assert.deepEqual([save.disabled, beside(), /^Discarded\./.test(status.innerHTML)], [true, 'Undo', true]);
  tick_('rbob', true);
  tick_('rann', false);
  page.runTimers(1000);
  await tick();
  assert.deepEqual(drafts.kept('/orch', 'form:reviewers'), { rbob: true, rann: false });
  await saveNow();
  assert.deepEqual(sent.at(-1), ['reviewers', { ticks: { rann: false, rbob: true } }]);
  assert.deepEqual([status.innerHTML, beside(), drafts.kept('/orch', 'form:reviewers')], ['Saved', '', {}]);
  assert.match(list.innerHTML, /data-pick="rbob" checked/);
  assert.equal(save.disabled, true);

  refuse = "the hub's reviewers have no rbob";
  tick_('rann', true);
  await saveNow();
  assert.deepEqual(refusals(), ["Not saved: the hub's reviewers have no rbob"]);
  assert.equal(save.disabled, false, 'a refused Save keeps the ticks');
  view.unmount();
});

test("Board Settings' Reviewers with an empty hub list says so and links Hub settings, with no Save", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  page.win.fetch = async (url) => {
    const body = url.endsWith('/api/board') ? { reviewers: [] } : {};
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  const view = page.win.AppViews.settings.create(root, '/orch', {});
  view.mount();
  await tick();
  assert.match(root.querySelector('#list').innerHTML, /No reviewers on this hub yet\. Add them in Hub settings, then tick them here\.[^]*href="\/_hub\/#reviewers"/);
  assert.deepEqual([root.querySelector('#save').hidden, root.querySelector('#manageReviewers').hidden], [true, true]);
  view.unmount();
});

// docs/adr/2026-12-24-0307-only-the-hub-pauses-by-hand.md
test('Board Settings opens with Description and has no Pause', () => {
  const markup = fakePage(memoryStorage().localStorage).win.AppViews.settings.markup({}, {});
  assert.equal(/<h2>([^<]+)<\/h2>/.exec(markup.slice(markup.indexOf('settings-body')))[1], 'Description');
  assert.doesNotMatch(markup, /pause/i);
});

// hub/repo-facts.mjs repoFacts' answer for a board with no test run yet.
const FACTS = { folder: '~/dev/app', git: true, boards: ['orch'], branch: 'main', limits: { land: { minutes: 5, runs: 0 }, nightly: { minutes: 5, runs: 0 } } };

// docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md
test('Board Settings shows Merging above Overrides on every board on a Git repo, with Reviewers while it opens PRs, its choice read from prs and skip_draft; with no GitHub repo only Merge can be picked', async () => {
  const markup = fakePage(memoryStorage().localStorage).win.AppViews.settings.markup({}, {});
  assert.ok(markup.indexOf('<h2>Merging</h2>') > markup.indexOf('<h2>External tickets</h2>') && markup.indexOf('<h2>Merging</h2>') < markup.indexOf('<h2>Overrides'));
  assert.match(markup, /Every task on this board is a board task, T-1, T-2…, whatever is picked\. External tickets gives each one a Linear or GitHub issue as well\./);
  assert.deepEqual([...markup.matchAll(/data-landing="(\w+)"/g)].map((m) => m[1]), ['draft', 'ready', 'merge']);
  assert.doesNotMatch(markup, /id="prs"|id="skipDraft"/);
  const cases = [
    [{ github: 'owner/project', branch: 'main' }, { prs: true, skip_draft: false }, 'draft'],
    [{ github: 'owner/project', branch: 'main' }, { prs: true, skip_draft: true }, 'ready'],
    [{ github: 'owner/project', branch: 'main' }, { prs: false, skip_draft: true }, 'merge'],
    [{ github: 'owner/project', branch: 'main', local: true }, { prs: false }, 'merge'],
    [{ github: 'owner/project', branch: 'main', local: true }, { prs: true, skip_draft: false }, 'draft'],
    [{ github: 'owner/project', branch: 'main', local: true }, { prs: true, skip_draft: true }, 'ready'],
    [{ branch: 'main', local: true }, { prs: false }, 'merge'],
    [{ branch: 'main', remote: 'https://gitlab.com/o/r' }, { prs: false }, 'merge'],
    [{ branch: '', local: true, facts: { ...FACTS, git: false } }, { prs: false }, null],
  ];
  const subs = new Map();
  for (const [repoFields, settings, pressed] of cases) {
    const repoBody = Object.assign({ facts: FACTS, github: '' }, repoFields);
    const page = fakePage(memoryStorage().localStorage);
    const root = new page.El();
    const view = page.win.AppViews.settings.create(root, '/orch', {});
    page.win.fetch = async (url) => {
      const body = url.includes('board-repo') ? repoBody : url.endsWith('/api/settings') ? { settings, overrides: {}, defaults: {} } : {};
      return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
    };
    view.mount();
    await tick();
    const label = JSON.stringify([repoBody, settings]);
    assert.equal(root.querySelector('#landingSection').hidden, !pressed, label);
    assert.equal(root.querySelector('#reviewersSection').hidden, pressed === 'merge' || !pressed, label);
    if (pressed) {
      const buttons = ['draft', 'ready', 'merge'].map((v) => root.querySelector(`[data-landing="${v}"]`));
      assert.deepEqual(buttons.map((b) => b.getAttribute('aria-pressed')), ['draft', 'ready', 'merge'].map((v) => String(v === pressed)), label);
      assert.deepEqual(buttons.map((b) => b.disabled), repoBody.github ? [false, false, false] : [true, true, false], label);
      if (!repoBody.github) assert.match(root.querySelector('#landingSub').textContent, /Draft PR and Ready PR need the repo on GitHub\.$/);
      else subs.set(pressed, [...(subs.get(pressed) || []), root.querySelector('#landingSub').textContent]);
    }
    view.unmount();
  }
  assert.deepEqual([...subs.values()].map((said) => new Set(said).size), [1, 1, 1], 'each choice reads one way wherever it shows');
  assert.equal(new Set([...subs.values()].map((said) => said[0])).size, 3, 'and each reads differently');
});

// docs/adr/2026-11-05-0200-landing-is-one-choice-draft-pr-ready-pr-or-merge.md
test('a Landing tap saves prs and skip_draft together with no confirmation, Merge hides Reviewers, and a refusal keeps the saved choice', async () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  let refuse = false, saved = { prs: true, skip_draft: false };
  const posts = [], confirms = [], refusals = refusalsOn(page);
  page.win.BoardDialogs.confirm = async (text) => { confirms.push(text); return true; };
  page.win.fetch = async (url, opts = {}) => {
    let body = {}, status = 200;
    if (url.includes('board-repo')) body = { github: 'owner/project', branch: 'main', facts: FACTS };
    if (url.endsWith('/api/settings')) {
      if (opts.method === 'POST') {
        posts.push(JSON.parse(opts.body));
        if (refuse) { status = 400; body = { error: 'Cannot save' }; }
        else saved = { ...saved, ...JSON.parse(opts.body) };
      }
      if (status === 200) body = { settings: saved, overrides: {}, defaults: {} };
    }
    return { ok: status === 200, status, text: async () => JSON.stringify(body), json: async () => body };
  };
  const view = page.win.AppViews.settings.create(root, '/orch', {});
  view.mount();
  await tick();
  const button = (v) => root.querySelector(`[data-landing="${v}"]`);
  const pressed = () => ['draft', 'ready', 'merge'].filter((v) => button(v).getAttribute('aria-pressed') === 'true');
  const tap = async (v) => { page.fire(button(v), 'click', { target: button(v) }); await tick(); };
  assert.deepEqual([button('draft').disabled, pressed()], [false, ['draft']]);
  const said = () => root.querySelector('#landingStatus').textContent;
  const subOf = () => root.querySelector('#landingSub').textContent;
  const draftSub = subOf();
  await tap('ready');
  assert.deepEqual([confirms, posts.at(-1), pressed()], [[], { prs: true, skip_draft: true }, ['ready']]);
  const readySaid = said();
  assert.notEqual(subOf(), draftSub, 'the sub reads the new choice');
  refuse = true;
  await tap('merge');
  assert.deepEqual([posts.at(-1), pressed(), refusals()], [{ prs: false }, ['ready'], ['Not saved: Cannot save']]);
  assert.equal(root.querySelector('#reviewersSection').hidden, false);
  refuse = false;
  await tap('merge');
  assert.deepEqual([posts.at(-1), pressed()], [{ prs: false }, ['merge']]);
  assert.ok(![readySaid, ''].includes(said()), said());
  assert.deepEqual([root.querySelector('#reviewersSection').hidden, root.querySelector('#landingSection').hidden], [true, false]);
  await tap('draft');
  assert.deepEqual([posts.at(-1), pressed(), subOf()], [{ prs: true, skip_draft: false }, ['draft'], draftSub]);
  assert.equal(root.querySelector('#reviewersSection').hidden, false);
  view.unmount();
});

// Board Settings' Close board sheet open over a closure, its POSTs held until answer(), its toasts and confirms kept.
async function closeBoardSheet({ closure, agree = () => false }) {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  const s = { page, root, opened: [], posts: [], toasts: [], confirms: [], focused: [], changed: 0 };
  page.win.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      s.posts.push([url, JSON.parse(opts.body), opts.headers['content-type']]);
      return new Promise((resolve) => { s.answer = resolve; });
    }
    const body = url === '/_hub/close-board/shop' ? closure : {};
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  s.sheet = root.querySelector('#closeBoardSheet');
  s.confirm = root.querySelector('#closeBoardConfirm');
  s.confirm.closest = (sel) => (sel === '#closeBoardConfirm' ? s.confirm : null);
  s.sheet.contains = () => true;
  root.querySelector('#closeBoardTitle').focus = () => s.focused.push('title');
  page.win.BoardToasts.create = (at) => ({ toast: (text) => s.toasts.push([at === s.sheet, text]), destroy() {} });
  page.win.BoardDialogs.confirm = async (text) => { s.confirms.push(text); return agree(); };
  s.baseline = page.left();
  s.view = page.win.AppViews.settings.create(root, '/shop', { open: (url) => s.opened.push(url), sidebarChanged: () => s.changed++ });
  s.settle = () => new Promise((resolve) => setImmediate(resolve));
  s.view.mount();
  await s.settle();
  s.openSheet = async () => { page.fire(root.querySelector('#closeBoard'), 'click'); await s.settle(); };
  s.press = () => page.fire(s.sheet, 'pointerdown', { target: s.confirm, button: 0 });
  s.release = () => page.fire(page.win.document, 'pointerup', { target: s.confirm });
  s.hold = () => { s.press(); page.runTimers(page.win.BoardDialogs.HOLD_MS); };
  // The click assistive tech sends, which no pointer or key made.
  s.assistiveClick = async () => { page.fire(s.sheet, 'click', { target: s.confirm, detail: 0 }); await s.settle(); };
  return s;
}

const SHOP_CLOSURE = { title: 'The Shop', prs: [{ pr: 42, repo: 'o/r', file: 'shop', id: 'S1' }], builders: [{ label: 'Codex builder', key: 'shop/S1' }] };

test("Board Settings' Close board sheet warns about active work, takes no typed name, closes only on a full hold, and waits for the close response before opening the hub", async () => {
  const s = await closeBoardSheet({ closure: SHOP_CLOSURE });
  const markup = s.page.win.AppViews.settings.markup();
  assert.match(markup, /id="closeBoard" disabled/);
  assert.match(markup, /Stop the board’s session[\s\S]*Stop its server[\s\S]*Remove its sidebar row/);
  assert.match(markup, /Keep its folder, tasks, threads and notes/);
  assert.match(markup, /<button type="button" class="danger close-hold" id="closeBoardConfirm"><span class="hold-fill" aria-hidden="true"><\/span><span>Close board<\/span><\/button>/);
  assert.doesNotMatch(markup, /closeBoardTyped|to confirm|[Hh]old to close/, 'no typed name and no hint line');
  assert.equal(s.root.querySelector('#closeBoard').disabled, false);
  await s.openSheet();
  assert.equal(s.sheet.open, true);
  assert.deepEqual(s.focused, ['title'], 'the sheet opens on its title, so a held Enter from the row holds nothing');
  assert.match(s.root.querySelector('#closeBoardWarning').innerHTML, /PR #42[\s\S]*Codex builder[\s\S]*PRs stay open on GitHub/);
  s.press();
  s.release();
  s.page.runTimers(s.page.win.BoardDialogs.HOLD_MS);
  s.page.fire(s.sheet, 'click', { target: s.confirm, detail: 1 });
  await s.settle();
  assert.deepEqual([s.posts, s.confirms], [[], []]);
  assert.deepEqual(s.toasts, [[true, 'Hold to close']], 'the toast sits in the sheet');
  s.hold();
  s.hold();
  assert.deepEqual(s.posts, [['/_hub/close-board', { route: 'shop', name: 'The Shop' }, 'application/json']], 'a hold while it is on its way sends no second one');
  assert.deepEqual(s.opened, []);
  s.answer({ ok: false, status: 409, json: async () => ({ error: 'Session did not stop.' }) });
  await s.settle();
  assert.equal(s.root.querySelector('#closeBoardError').textContent, 'Session did not stop.');
  assert.equal(s.sheet.open, true);
  assert.equal(s.confirm.disabled, false);
  s.hold();
  s.answer({ ok: true, json: async () => ({ next: '/_hub/' }) });
  await s.settle();
  assert.deepEqual(s.opened, ['/_hub/']);
  assert.equal(s.changed, 1);
  assert.equal(s.sheet.open, false);
  s.view.unmount();
  assert.deepEqual(s.page.left(), s.baseline);
});

test('a Close board sheet shut while the button is still held closes nothing', async () => {
  const s = await closeBoardSheet({ closure: SHOP_CLOSURE });
  await s.openSheet();
  s.press();
  s.sheet.close();
  s.page.runTimers(s.page.win.BoardDialogs.HOLD_MS);
  await s.settle();
  assert.deepEqual(s.posts, []);
  s.view.unmount();
});

test("assistive tech's click on Close board asks a confirm saying the sheet's warning, and closes only once agreed", async () => {
  let agree = false;
  const s = await closeBoardSheet({ closure: SHOP_CLOSURE, agree: () => agree });
  await s.openSheet();
  await s.assistiveClick();
  assert.match(s.confirms[0], /Close The Shop\?[\s\S]*still has active work[\s\S]*PR #42 \(o\/r\) — shop\/S1[\s\S]*Codex builder — shop\/S1[\s\S]*PRs stay open on GitHub/);
  assert.deepEqual(s.posts, []);
  agree = true;
  await s.assistiveClick();
  assert.deepEqual(s.posts.map(([, body]) => body), [{ route: 'shop', name: 'The Shop' }]);
  s.view.unmount();
});

test('with no active work the Close board sheet has no warning line, and its confirm none either', async () => {
  const s = await closeBoardSheet({ closure: { title: 'The Shop', prs: [], builders: [] } });
  await s.openSheet();
  assert.equal(s.root.querySelector('#closeBoardWarning').innerHTML, '');
  await s.assistiveClick();
  assert.match(s.confirms[0], /Close The Shop\?/);
  assert.doesNotMatch(s.confirms[0], /active work|PRs/);
  s.view.unmount();
});

test('Board Settings offers Close board once its closure loads', async () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  page.win.fetch = async (url) => {
    const body = url === '/_hub/close-board/dev' ? { title: 'Dev', prs: [], builders: [] } : {};
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  const view = page.win.AppViews.settings.create(root, '/dev', {});
  view.mount();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(root.querySelector('#closeBoard').disabled, false);
  assert.equal(root.querySelector('#closeBoardReason').textContent, '');
  view.unmount();
});

// Board Settings for /shop, titled Shop, with its Rename board sheet. The hub's check answers as hub/rename-board.mjs
// renameCheck does, refusing a route rename while s.held; POSTs wait for s.answer().
async function renameBoardSheet(drafts = draftServer()) {
  const page = fakePage(memoryStorage().localStorage);
  serveDrafts(page.win, drafts);
  const root = new page.El();
  const s = { page, root, opened: [], posts: [], checks: [], changed: 0, held: '' };
  page.win.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      s.posts.push([url, JSON.parse(opts.body)]);
      return new Promise((resolve) => { s.answer = resolve; });
    }
    let body = {};
    if (url.startsWith('/_hub/rename-board/shop')) {
      const typed = new URL(url, 'https://mac.ts.net/').searchParams.get('name');
      s.checks.push(typed);
      const name = typed === null ? 'Shop' : typed.trim().replace(/\s+/g, ' ');
      const to = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const problem = !/^[A-Za-z0-9 ]+$/.test(name) ? 'A board name takes letters, digits and spaces, up to 41 characters of route.' : to === 'learn' ? '/learn is taken; pick another name.' : null;
      body = { title: 'Shop', name, to, problem, refused: !problem && to !== 'shop' && s.held ? s.held : null };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  s.sheet = root.querySelector('#renameBoardSheet');
  s.input = root.querySelector('#renameBoardName');
  s.go = root.querySelector('#renameBoardConfirm');
  s.baseline = page.left();
  s.view = page.win.AppViews.settings.create(root, '/shop', { open: (url) => s.opened.push(url), sidebarChanged: () => s.changed++ });
  s.settle = () => new Promise((resolve) => setImmediate(resolve));
  s.view.mount();
  await s.settle();
  s.open = async () => { page.fire(root.querySelector('#renameBoard'), 'click'); await s.settle(); };
  s.type = async (value) => { s.input.value = value; page.fire(s.input, 'input'); await s.settle(); };
  s.submit = () => page.fire(root.querySelector('#renameBoardForm'), 'submit');
  s.under = () => root.querySelector('#renameBoardUnder').innerHTML;
  s.restart = () => !root.querySelector('#renameBoardRestart').hidden;
  s.status = () => root.querySelector('#renameBoardStatus').textContent;
  return s;
}

test("Board Settings' Rename board sheet shows each typed name's address or problem, and the hub's refusal before the tap", async () => {
  const s = await renameBoardSheet();
  assert.match(s.page.win.AppViews.settings.markup(), /id="renameBoard"[\s\S]*Change its name and address\.[\s\S]*id="closeBoard"/, 'Rename board sits above Close board');
  await s.open();
  assert.deepEqual([s.sheet.open, s.input.value, s.checks], [true, 'Shop', [null]]);
  assert.match(s.under(), /The address stays <strong>\/shop\/<\/strong>/);
  assert.deepEqual([s.restart(), s.go.disabled], [false, true], 'today’s name renames nothing');
  await s.type('Skate Park');
  assert.match(s.under(), /New address: <strong>\/skate-park\/<\/strong>/);
  assert.deepEqual([s.restart(), s.go.disabled, s.status()], [true, false, '']);
  await s.type('SHOP');
  assert.match(s.under(), /The address stays <strong>\/shop\/<\/strong>/);
  assert.deepEqual([s.restart(), s.go.disabled], [false, false], 'a title alone');
  await s.type('Learn');
  assert.match(s.under(), /\/learn is taken; pick another name\./);
  assert.deepEqual([s.restart(), s.go.disabled], [false, true]);
  await s.type('Hub & Co!');
  assert.match(s.under(), /A board name takes letters, digits and spaces/);
  assert.equal(s.go.disabled, true);
  s.held = 'Shop can’t be renamed now: a builder is open.';
  await s.type('Skate Park');
  assert.deepEqual([s.status(), s.go.disabled], [s.held, true]);
  s.submit();
  assert.deepEqual(s.posts, [], 'nothing is queued');
  await s.type('SHOP');
  assert.deepEqual([s.status(), s.go.disabled], ['', false], 'a build never holds a title alone');
  s.view.unmount();
});

test('a typed name answered late gives way to the one typed after it', async () => {
  const s = await renameBoardSheet();
  await s.open();
  const fetch = s.page.win.fetch;
  let late;
  s.page.win.fetch = (url, opts) => new Promise((resolve) => { late = () => resolve(fetch(url, opts)); });
  await s.type('Learn');
  s.page.win.fetch = fetch;
  await s.type('Skate Park');
  late();
  await s.settle();
  assert.match(s.under(), /\/skate-park\//);
  assert.equal(s.go.disabled, false);
  s.view.unmount();
});

test('Rename sends the name and its route to the hub, shows its refusal in place, and moves the tab to the new address', async () => {
  const s = await renameBoardSheet();
  await s.open();
  await s.type(' Skate  Park ');
  s.submit();
  assert.deepEqual(s.posts, [['/_hub/rename-board', { route: 'shop', to: 'skate-park', title: 'Skate Park' }]]);
  s.submit();
  assert.equal(s.posts.length, 1, 'a second tap while it is on its way sends nothing');
  s.answer({ ok: false, status: 409, json: async () => ({ error: 'Its watcher (pid 4121) did not stop; rename refused.' }) });
  await s.settle();
  assert.deepEqual([s.status(), s.go.disabled, s.sheet.open, s.opened], ['Its watcher (pid 4121) did not stop; rename refused.', false, true, []]);
  s.submit();
  s.answer({ ok: true, json: async () => ({ route: 'skate-park', title: 'Skate Park', session: 'x', left: [] }) });
  await s.settle();
  assert.deepEqual([s.opened, s.changed, s.sheet.open], [['/skate-park/'], 1, false]);
  s.view.unmount();
  assert.deepEqual(s.page.left(), s.baseline);
});

test('a rename that left something naming the old address lists it, and Open board goes on to the new one', async () => {
  const s = await renameBoardSheet();
  await s.open();
  await s.type('Skate Park');
  s.submit();
  s.answer({ ok: true, json: async () => ({ route: 'skate-park', title: 'Skate Park', left: ['/w/t-12: fatal: not a git repository'] }) });
  await s.settle();
  assert.deepEqual([s.opened, s.root.querySelector('#renameBoardDone').hidden, s.root.querySelector('#renameBoardForm').hidden], [[], false, true]);
  assert.match(s.root.querySelector('#renameBoardLeft').innerHTML, /<li>\/w\/t-12: fatal: not a git repository<\/li>/);
  assert.match(s.root.querySelector('#renameBoardNow').innerHTML, /<strong>Skate Park<\/strong> at <strong>\/skate-park\/<\/strong>/);
  s.page.fire(s.root.querySelector('#renameBoardOpen'), 'click');
  assert.deepEqual([s.opened, s.changed, s.sheet.open], [['/skate-park/'], 1, false]);
  s.view.unmount();
});

// Hub Settings with one closed board, its POSTs answered by answer(url) → {ok, out}, and confirm by confirm(text).
async function closedBoardsSettings({ answer, confirm }) {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  Element.prototype.setSelectionRange = () => {};
  page.win.document.getElementById = () => true;
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = page.win.HubSettings.markup();
  const d = { devices: [], blocked: [], on: { on: true, sub: '', confirm: '' }, idle: { on: true, sub: '' }, rules: [], reviewers: [], nightly: { at: '02:00', summary: '2:00am', title: 'Nightly time', sub: '', hint: 'checks', jobs: [], digest: { at: '09:00', title: 'Review digest time', sub: '' } }, pause: { summary: 'Off', on: null, choices: [] }, awake: { summary: 'Off' }, linear: { title: 'Linear', sub: '', set: false }, slack: { title: 'Slack', sub: '', set: false }, reminders: { summary: '', note: '', empty: { title: '', sub: '' }, groups: [] },
    closed: [{ route: 'shop', title: 'The <Shop>', closedAt: '2026-11-01T10:00:00Z', repo: '/Users/me/shop' }] };
  const s = { posts: [], confirms: [], changed: 0, root, page, refusals: refusalsOn(page, Element) };
  page.win.BoardDialogs.confirm = async (text) => { s.confirms.push(text); return confirm(text); };
  page.win.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      s.posts.push([url, JSON.parse(opts.body)]);
      const { ok, out } = await answer(url);
      return { ok, status: ok ? 200 : 409, json: async () => out };
    }
    return { ok: true, json: async () => structuredClone(d) };
  };
  s.view = page.win.HubSettings.create(root, 'https://mac.ts.net/_hub', { view: { hash: '#closed' }, sidebarChanged: () => s.changed++ });
  s.settle = () => new Promise((resolve) => setImmediate(resolve));
  s.view.mount();
  await s.settle();
  s.open = () => page.fire(root, 'click', { target: root.querySelector('[data-closed-open="shop"]') });
  s.tap = (sel) => page.fire(root, 'click', { target: root.querySelector(sel) });
  s.sheet = root.querySelector('#closedSheet');
  return s;
}

test('Hub Settings lists closed boards; a row opens its detail sheet, whose Reopen confirms first, keeps a refused reopen on the row, then removes it after reopening', async () => {
  let refuse = true;
  let agree = false;
  const rowWords = [];
  const s = await closedBoardsSettings({ answer: async () => (await Promise.resolve(), rowWords.push(s.root.querySelector('[data-closed-open="shop"]').textContent), refuse ? { ok: false, out: { error: 'Not signed in.' } } : { ok: true, out: { route: 'shop' } }), confirm: () => agree });
  assert.match(s.root.innerHTML, /Closed boards[\s\S]*data-closed-open="shop"[\s\S]*The &lt;Shop&gt;/);
  s.open();
  assert.equal(s.sheet.open, true);
  assert.equal(s.root.querySelector('#closedTitle').textContent, 'The <Shop>');
  const sheet = s.root.querySelector('.closed-content').innerHTML;
  assert.match(sheet, /Route[\s\S]*\/shop[\s\S]*Closed[\s\S]*Repo[\s\S]*\/Users\/me\/shop[\s\S]*data-closed-reopen="shop"[\s\S]*data-closed-delete="shop"/);
  s.tap('[data-closed-reopen="shop"]');
  await s.settle();
  assert.match(s.confirms[0], /Reopen The <Shop>\?.*\/shop.*port.*the hub starts its orchestrator when something waits on it/s);
  assert.deepEqual(s.posts, [], 'a declined confirm posts nothing');
  agree = true;
  s.tap('[data-closed-reopen="shop"]');
  await s.settle();
  assert.equal(s.sheet.open, false);
  assert.deepEqual(s.refusals(), ['Not saved: Not signed in.']);
  refuse = false;
  s.open();
  s.tap('[data-closed-reopen="shop"]');
  await s.settle();
  assert.match(rowWords.at(-1), /reopening…/);
  assert.deepEqual(s.posts.at(-1), ['/_hub/reopen-board', { route: 'shop' }]);
  assert.match(s.root.innerHTML, /No closed boards/);
  assert.equal(s.changed, 1);
  s.view.unmount();
});

test("a closed board's Delete asks for its title typed exactly in a sheet saying what goes and stays, reads deleting… on its row, shows a refusal under it, and the row is gone once deleted", async () => {
  let refuse = true;
  const rowWords = [];
  const s = await closedBoardsSettings({ answer: async () => (await Promise.resolve(), rowWords.push(s.root.querySelector('[data-closed-open="shop"]')?.textContent), refuse ? { ok: false, out: { error: '/w/S1 holds uncommitted work; commit or remove it, then delete again.' } } : { ok: true, out: { route: 'shop' } }), confirm: () => true });
  const ask = s.root.querySelector('#deleteSheet');
  const typed = s.root.querySelector('#deleteTyped');
  const confirm = s.root.querySelector('#deleteConfirm');
  const form = s.root.querySelector('#deleteForm');
  const type = (name) => { typed.value = name; s.page.fire(typed, 'input'); };
  s.open();
  s.tap('[data-closed-delete="shop"]');
  assert.deepEqual([ask.open, s.sheet.open], [true, true], 'it stacks on the detail sheet');
  assert.equal(s.root.querySelector('#deleteTitle').textContent, 'Delete The <Shop> for good?');
  assert.equal(s.root.querySelector('#deleteTypeName').textContent, 'The <Shop>');
  assert.match(ask.textContent, /Goes:[\s\S]*freeing \/shop[\s\S]*site folder[\s\S]*worktrees[\s\S]*Kept:[\s\S]*GitHub[\s\S]*can’t be undone/);
  for (const name of ['', 'the <shop>', ' The <Shop>']) {
    type(name);
    assert.equal(confirm.disabled, true);
    s.page.fire(form, 'submit');
    await s.settle();
  }
  assert.deepEqual(s.posts, []);
  type('The <Shop>');
  assert.equal(confirm.disabled, false);
  s.tap('[data-delete-cancel]');
  assert.deepEqual([ask.open, s.sheet.open], [false, true]);
  s.tap('[data-closed-delete="shop"]');
  assert.deepEqual([typed.value, confirm.disabled], ['', true], 'a reopened sheet starts empty');
  type('The <Shop>');
  s.page.fire(form, 'submit');
  await s.settle();
  assert.match(rowWords[0], /deleting…/);
  assert.deepEqual([ask.open, s.sheet.open], [false, false]);
  assert.deepEqual(s.posts, [['/_hub/delete-board', { route: 'shop' }]]);
  assert.match(s.refusals()[0], /holds uncommitted work/);
  refuse = false;
  s.open();
  s.tap('[data-closed-delete="shop"]');
  type('The <Shop>');
  s.page.fire(form, 'submit');
  await s.settle();
  assert.equal(s.posts.length, 2);
  assert.deepEqual(s.confirms, []);
  assert.match(s.root.innerHTML, /No closed boards/);
  assert.equal(s.changed, 1);
  s.view.unmount();
});

// [What a close or a delete left shows in a sheet that stays until closed](../docs/adr/2026-12-31-1604-what-a-close-or-a-delete-left-shows-in-a-sheet-that-stays.md)
const LONG_REASON = "git could not remove it (error: failed to delete '/Users/me/.claude/kickflip/worktrees/shop/t-19': Directory not empty\nfatal: could not remove <the working tree>)";
const STAYED = [{ at: '~/.claude/kickflip/worktrees/shop/t-14', why: '2 changed files' }, { at: '~/.claude/kickflip/worktrees/shop/t-19', why: LONG_REASON }];
const asHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

test('a close that left something lists every entry whole in a sheet of the page’s own, and one that left nothing shows none', async () => {
  for (const kept of [[], STAYED]) {
    const s = await closeBoardSheet({ closure: SHOP_CLOSURE });
    const sheets = [];
    /** @type {any} */ (s.page.win.document).body = Object.assign(new s.page.El(), { appendChild: (el) => { sheets.push(el); return el; } });
    await s.openSheet();
    s.hold();
    s.answer({ ok: true, json: async () => ({ next: '/_hub/', kept }) });
    await s.settle();
    assert.deepEqual(s.opened, ['/_hub/']);
    assert.equal(sheets.length, kept.length ? 1 : 0);
    s.view.unmount();
    if (!kept.length) continue;
    const [sheet] = sheets;
    // It is the page's, so it outlives the view, and it stays.
    assert.deepEqual([sheet.open, sheet.getAttribute('data-stays')], [true, '']);
    assert.match(sheet.innerHTML, /The Shop is closed[\s\S]*2 things stayed on this Mac/);
    for (const { at, why } of kept) assert.ok(sheet.innerHTML.includes(asHtml(at)) && sheet.innerHTML.includes(asHtml(why)), at);
    assert.match(sheet.innerHTML, /They stay as they are while the board is closed\. To go on with the work, reopen the board from Hub settings, Closed boards\./);
  }
});

test('a delete that left a folder names it with its reason, and one that left nothing shows no sheet', async () => {
  for (const kept of [[], [STAYED[1]]]) {
    const s = await closedBoardsSettings({ answer: async () => ({ ok: true, out: { route: 'shop', kept } }), confirm: () => true });
    s.open();
    s.tap('[data-closed-delete="shop"]');
    s.root.querySelector('#deleteTyped').value = 'The <Shop>';
    s.page.fire(s.root.querySelector('#deleteForm'), 'submit');
    await s.settle();
    const sheet = /** @type {any} */ (s.page.win.document).body.querySelector('.left-sheet');
    assert.equal(Boolean(sheet), kept.length > 0);
    s.view.unmount();
    if (!sheet) continue;
    assert.equal(sheet.querySelector('#leftTitle').textContent, 'The <Shop> is deleted');
    assert.match(sheet.textContent, /1 folder stayed on this Mac[\s\S]*The hub won’t try again\. Remove this folder on the Mac when you like\./);
    assert.deepEqual([sheet.querySelector('.title').textContent, sheet.querySelector('.sub').textContent], [kept[0].at, kept[0].why]);
  }
});

test('a reopen that saved what the close kept says which branch holds it', async () => {
  const s = await closedBoardsSettings({ answer: async () => ({ ok: true, out: { route: 'shop', saved: 'kickflip/kept/shop/0a1b2c3d-4e5f6071' } }), confirm: () => true });
  s.open();
  s.tap('[data-closed-reopen="shop"]');
  await s.settle();
  assert.match(s.root.querySelector('.hs-flash').textContent, /Board reopened\..*saved on the branch kickflip\/kept\/shop\/0a1b2c3d-4e5f6071\./);
  s.view.unmount();
});

// docs/adr/2026-12-19-1200-the-hub-page-lists-no-boards-or-pages.md
test("a copy of the Hub page's data saved while the page listed its sites paints without them", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  const site = (route, title) => ({ route, title, icon: '', href: `/${route}/`, tone: 'ok', word: 'up · listening · every link passes', lines: [], remembered: [{ session: 's1', rules: ['WebSearch'] }] });
  const hub = { hub: { tone: 'ok', word: 'healthy', detail: '2 of 2 sites up' }, capacity: { tasksInProgress: 5 }, priority: { builders: buildersPriorityView(false), testSuites: testSuitesPriorityView(false) }, boardDefaults: { runs: runsViews({ claudeModel: 'auto', agentModel: 'auto', orchestratorModel: 'opus', thinking: DEFAULT_THINKING }), auto: autoViews({}), autonomous: [] }, integrations: [], awake: { on: false, unsupported: null }, update: { latest: null, auto: true, clone: false }, sites: '2 sites', host: 'mac',
    groups: [{ label: 'Boards', sites: [site('shop', 'The <Shop>')] }, { label: 'Pages', sites: [site('learn', 'Learn')] }], pause: { state: 'normal', machine: { state: 'normal', reason: null } } };
  const settings = { devices: [], blocked: [], on: { on: true, sub: '', confirm: '' }, idle: { on: true, sub: '' }, rules: [], reviewers: [], nightly: { at: '02:00', summary: '2:00am', title: 'Nightly time', sub: '', hint: 'checks', jobs: [], digest: { at: '09:00', title: 'Review digest time', sub: '' } }, pause: { summary: 'Off', on: null, choices: [] }, awake: { summary: 'Off' }, linear: { title: 'Linear', sub: '', set: false }, slack: { title: 'Slack', sub: '', set: false }, reminders: { summary: '', note: '', empty: { title: '', sub: '' }, groups: [] }, closed: [] };
  page.win.fetch = async (url) => ({ ok: true, headers: { get: () => null }, json: async () => structuredClone(url === '/_hub/api/hub' ? hub : settings) });
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = page.win.AppViews.hub.markup();
  const view = page.win.AppViews.hub.create(root, 'https://mac.ts.net/_hub', { view: { kind: 'hub' }, sidebarChanged() {} });
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  view.mount();
  await settle();
  const painted = root.querySelector('.hub-status');
  assert.match(painted.textContent, /healthy/);
  assert.equal(painted.querySelector('section.new-strip'), null, 'no New box while nothing is in it');
  assert.doesNotMatch(painted.textContent, /The <Shop>|Learn|every link passes|Always allow/);
  assert.equal(painted.querySelectorAll('.label').some((el) => ['Boards', 'Pages'].includes(el.textContent)), false);
  view.unmount();
});

// A row of Hub settings' Overnight work, as the hub answers it.
const overnightJob = (on) => ({ id: 'triage', title: 'Triage', icon: 'moon', sub: '', on, last: { tone: 'never', text: 'Never run' } });

// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
test("a Hub page form shows its change at once and pulses until the hub has it: Codex share's tapped segment, the Pause stepper's number, which steps on meanwhile, and Hub Settings' toggle", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  Element.prototype.setSelectionRange = () => {};
  page.win.document.getElementById = () => true;
  page.win.FormData = class { constructor(form) { return form.querySelectorAll('input[name]').filter((i) => !i.disabled && (i.getAttribute('type') !== 'checkbox' || i.checked)).map((i) => [i.getAttribute('name'), i.value]); } };
  const choices = (on) => ['half', 'auto', 'off'].map((value) => ({ value, label: value, on: value === on }));
  const hub = { hub: { tone: 'ok', word: 'healthy', detail: '' }, capacity: { tasksInProgress: 5 }, priority: { builders: buildersPriorityView(false), testSuites: testSuitesPriorityView(false) }, boardDefaults: { runs: runsViews({ claudeModel: 'auto', agentModel: 'auto', orchestratorModel: 'opus', thinking: DEFAULT_THINKING }), auto: autoViews({}), autonomous: [] }, integrations: [], awake: { on: false, unsupported: null }, update: { latest: null, auto: true, clone: false }, sites: '0 sites', host: 'mac', groups: [],
    usage: {}, codex: { usable: true, share: 'auto', description: '', choices: choices('auto') }, claude: { builder: 'Opus', builders: { name: 'builders', label: 'Builders', description: '', choices: choices('auto') }, orchestrators: { name: 'orchestrators', label: 'Orchestrators', description: '', choices: choices('auto') } },
    pause: { state: 'normal', pause_at: 90, window: 'five_hour', used: 10, resets_at: new Date(NOW).toISOString(), machine: { state: 'normal', reason: null } } };
  const settings = { devices: [], blocked: [], on: { on: true, sub: '', confirm: '' }, idle: { on: true, sub: '' }, rules: [], reviewers: [], nightly: { at: '02:00', summary: '2:00am', title: 'Nightly time', sub: '', hint: 'checks', jobs: [overnightJob(false)], digest: { at: '09:00', title: 'Review digest time', sub: '' } }, pause: { summary: 'Off', on: null, choices: [] }, awake: { summary: 'Off', choices: [] }, linear: { title: 'Linear', sub: '', set: false }, slack: { title: 'Slack', sub: '', set: false }, reminders: { summary: '', note: '', empty: { title: '', sub: '' }, groups: [] }, closed: [] };
  const posts = [];
  let answer;
  page.win.fetch = (url, opts = {}) => {
    if (opts.method === 'POST') { posts.push([url, String(opts.body)]); return new Promise((resolve) => { answer = resolve; }); }
    const body = url === '/_hub/api/hub' ? hub : settings;
    return Promise.resolve({ ok: true, headers: { get: () => null }, json: async () => structuredClone(body) });
  };
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = page.win.AppViews.hub.markup();
  const view = page.win.AppViews.hub.create(root, 'https://mac.ts.net/_hub', { view: { kind: 'hub', hash: '#nightly' }, sidebarChanged() {} });
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  view.mount();
  await settle();
  const looks = (form) => form.querySelectorAll('button').map((b) => [b.getAttribute('aria-pressed'), b.disabled, changing(b)]);
  // The Hub page and its settings each wire their own forms, the settings over their own section.
  const submit = (form, submitter) => {
    if (submitter) submitter.name = submitter.getAttribute('name');
    page.fire(form.closest('.hub-settings') || root, 'submit', { target: form, submitter });
  };
  const ok = async () => { answer({ ok: true, json: async () => structuredClone(hub) }); await settle(); };

  const codex = () => root.querySelector('form[action="/_hub/settings/codex"]');
  submit(codex(), codex().querySelector('button[value="half"]'));
  assert.deepEqual(looks(codex()), [['true', false, 'saving'], ['false', false, null], ['false', false, null]]);
  assert.deepEqual(posts.at(-1), ['/_hub/settings/codex', 'value=half']);
  hub.codex.choices = choices('half');
  await ok();
  assert.deepEqual(looks(codex()), [['true', false, null], ['false', false, null], ['false', false, null]]);

  const step = () => root.querySelector('form[action="/_hub/settings/pause-at"]');
  const number = () => [step().querySelector('.ub-box').value, changing(step().querySelector('.ub-box'))];
  submit(step(), step().querySelector('button[value="95"]'));
  assert.deepEqual(number(), ['95%', 'saving']);
  submit(step(), step().querySelectorAll('button')[1]);
  assert.deepEqual([number(), posts.slice(-2).map(([, body]) => body)], [['Off', 'saving'], ['value=95', 'value=100']], 'a second step takes the first one’s place');
  hub.pause.pause_at = 100;
  await ok();
  assert.deepEqual(number(), ['Off', null]);

  const job = root.querySelector('.settings-modal input[type="checkbox"][data-submit]');
  job.checked = true;
  submit(job.closest('form'), null);
  assert.deepEqual([job.checked, job.disabled, changing(job)], [true, false, 'saving']);
  assert.deepEqual(posts.at(-1), ['/_hub/settings/overnight', 'job=triage&value=on']);
  answer({ ok: true, json: async () => structuredClone({ ...settings, nightly: { ...settings.nightly, jobs: [overnightJob(true)] } }) });
  await settle();
  const after = root.querySelector('.settings-modal input[type="checkbox"][data-submit]');
  assert.deepEqual([after.hasAttribute('checked'), changing(after)], [true, null]);
  view.unmount();
});

// A hub answering /_hub/api/hub and /_hub/api/settings from one state, each answer stamped as it starts reading, as
// hub/hub.mjs does, with its stream's hub signal to every page open on it. A load is answered at once, or waits in loads
// while held; a save waits in saves for the test to take(), refuse(error) or lose() it.
function stampedHub() {
  const choices = (on) => ['half', 'auto', 'off'].map((value) => ({ value, label: value, on: value === on }));
  const state = { awake: false, auto: true, overnight: false };
  /** @type {any} */
  const hub = { state, stamp: 1000, held: false, streaming: true, loads: [], saves: [], asked: [], signals: new Set() };
  const answers = {
    '/_hub/api/hub': () => ({ hub: { tone: 'ok', word: 'healthy', detail: '' }, capacity: { tasksInProgress: state.tasksInProgress ?? 5, resumeUpTo: state.resumeUpTo ?? 150 }, priority: { builders: buildersPriorityView(false), testSuites: testSuitesPriorityView(false) }, boardDefaults: { runs: runsViews({ claudeModel: 'auto', agentModel: 'auto', orchestratorModel: 'opus', thinking: DEFAULT_THINKING }), auto: autoViews({}), autonomous: [] }, integrations: [], awake: { on: state.awake, unsupported: null }, update: { latest: null, auto: state.auto, clone: false }, sites: '0 sites', host: 'mac', groups: [],
      usage: {}, codex: { usable: true, share: 'auto', description: '', choices: choices('auto') }, claude: { builder: 'Opus', builders: { name: 'builders', label: 'Builders', description: '', choices: choices('auto') }, orchestrators: { name: 'orchestrators', label: 'Orchestrators', description: '', choices: choices('auto') } },
      routed: state.routed, pause: { state: 'normal', pause_at: state.pauseAt ?? 90, window: 'five_hour', used: 10, resets_at: new Date(NOW).toISOString(), machine: { state: 'normal', reason: null } } }),
    '/_hub/api/settings': () => ({ devices: [], blocked: [], on: { on: true, sub: '', confirm: '' }, rules: [], reviewers: [], nightly: { at: '02:00', summary: '2:00am', title: 'Nightly time', sub: '', hint: 'checks', jobs: [overnightJob(state.overnight)], digest: { at: '09:00', title: 'Review digest time', sub: '' } }, pause: { summary: 'Off', on: null, choices: [] }, linear: { title: 'Linear', sub: '', set: false }, slack: { title: 'Slack', sub: '', set: false }, reminders: { summary: '', note: '', empty: { title: '', sub: '' }, groups: [] }, closed: [] }),
  };
  const read = (url) => ({ stamp: ++hub.stamp, ...answers[url]() });
  const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => structuredClone(body) });
  const of = (action) => (action.endsWith('/overnight') ? '/_hub/api/settings' : '/_hub/api/hub');
  hub.read = read;
  hub.fetch = (url, opts = {}) => {
    if (opts.method === 'POST') {
      return new Promise((resolve, reject) => hub.saves.push({ url, body: String(opts.body),
        take(change) { Object.assign(state, change); resolve(reply(200, read(of(url)))); },
        refuse: (error) => resolve(reply(409, { error })), lose: () => reject(new TypeError('Failed to fetch')) }));
    }
    if (!answers[url]) return Promise.resolve(reply(404, {}));
    hub.asked.push(url);
    const body = read(url);
    return hub.held ? new Promise((resolve) => hub.loads.push({ url, release: () => resolve(reply(200, body)) })) : Promise.resolve(reply(200, body));
  };
  hub.signal = () => { for (const fn of hub.signals) fn(); };
  return hub;
}
const hubSettle = async () => { for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)); };
// One device's browser on hub: open() → the hub page as the shell opens it, its saved copies kept between opens.
function hubDevice(hub) {
  const page = /** @type {any} */ (fakePage(memoryStorage().localStorage));
  const { Element } = miniDom(page.Target, page.win.document);
  Element.prototype.setSelectionRange = () => {};
  page.win.document.getElementById = () => true;
  page.win.FormData = class { constructor(form) { return form.querySelectorAll('input[name]').filter((i) => !i.disabled && (i.getAttribute('type') !== 'checkbox' || i.checked)).map((i) => [i.getAttribute('name'), i.value]); } };
  page.win.indexedDB = memoryIndexedDB();
  page.win.fetch = hub.fetch;
  const refusals = refusalsOn(page, Element);
  async function open(hash) {
    const root = page.win.document.body.appendChild(new Element('div'));
    root.innerHTML = page.win.AppViews.hub.markup();
    const subscribe = (fn) => { hub.signals.add(fn); return () => hub.signals.delete(fn); };
    const view = page.win.AppViews.hub.create(root, 'https://mac.ts.net/_hub', { view: { kind: 'hub', hash }, sidebarChanged() {}, signal: subscribe, streaming: () => hub.streaming });
    view.mount();
    await hubSettle();
    const box = (sel) => root.querySelector(sel);
    return { root, view,
      leave() { view.unmount(); root.remove(); },
      on: (sel) => box(sel).hasAttribute('checked'),
      // What the switch shows, and how its change is doing.
      shows: (sel) => [Boolean(box(sel).checked), changing(box(sel))] };
  }
  return { page, open, refusals, copy: (url) => page.win.indexedDB.pages.get(url)?.body.data };
}
// The hub page with a number's box under the owner's thumb, Pause work at's unless setting names another: tap() focuses
// it, type() replaces what it holds, leave() goes elsewhere and press() sends a key, as a browser would. drawn() is the
// box's number with − and +'s values.
async function numberBox(setting = 'pause-at') {
  const hub = stampedHub();
  const device = hubDevice(hub);
  const at = await device.open();
  const { page } = device;
  const find = (sel) => at.root.querySelector(sel);
  const main = find('.hub-status');
  const box = () => find(`form[action="/_hub/settings/${setting}"] .ub-box`);
  const Element = at.root.constructor;
  Element.prototype.setSelectionRange = function setSelectionRange(start, end) { this.selected = this.value.slice(start, end); };
  // Which miniDom lacks: the page's forms hear the submit with its submitter.
  Element.prototype.requestSubmit = function requestSubmit(submitter) {
    submitter.name = submitter.getAttribute('name');
    page.fire(at.root, 'submit', { target: this, submitter });
  };
  const fire = (type, ev = {}) => page.fire(main, type, { target: box(), ...ev });
  const leave = () => { box().blur(); fire('focusout'); };
  return { hub, page, at, box, leave, refusals: device.refusals,
    tap() { box().focus(); fire('focusin'); fire('click'); },
    type(text) { box().value = text; fire('input'); },
    press(key) { const e = fire('keydown', { key }); if (!box().focused) fire('focusout'); return e.defaultPrevented; },
    step(n) { const form = box().closest('form'); form.requestSubmit(form.querySelectorAll('button')[n]); },
    drawn: () => [box().value, ...[...box().closest('form').querySelectorAll('button')].slice(0, 2).map((b) => b.getAttribute('value'))],
    sent: () => hub.saves.map((s) => s.body),
    sub: () => find('.ub-sub').textContent,
    async took(change) { hub.saves.at(-1).take(change); await hubSettle(); } };
}

// [Every number on the hub page can be typed, and the pause line goes down to 1](../docs/adr/2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md)
test('a number typed in Pause work at is saved on Enter or on leaving the box, and − and + step on from it to the next five', async () => {
  const p = await numberBox();
  assert.deepEqual([p.drawn(), p.sub()], [['90%', '85', '95'], '10% buffer']);
  p.tap();
  assert.equal(p.box().selected, '90', 'a tap selects the number');
  p.type('97');
  assert.equal(p.press('Enter'), true, 'Enter submits no button of the form');
  await hubSettle();
  assert.deepEqual([p.sent(), p.drawn(), changing(p.box()), p.sub()], [['value=97'], ['97%', '95', '100'], 'saving', '10% buffer']);
  await p.took({ pauseAt: 97 });
  p.page.runTimers(0);
  assert.deepEqual([p.drawn(), changing(p.box()), p.sub()], [['97%', '95', '100'], null, '3% buffer']);
  p.step(0);
  await hubSettle();
  assert.equal(p.sent().at(-1), 'value=95');
  await p.took({ pauseAt: 95 });
  // Leaving saves too, and 100 reads Off once it has.
  p.tap();
  p.type('100%');
  p.leave();
  await hubSettle();
  assert.deepEqual([p.sent().at(-1), p.box().value], ['value=100', 'Off']);
  await p.took({ pauseAt: 100 });
  p.tap();
  assert.deepEqual([p.box().value, p.box().selected], ['100', '100']);
  p.leave();
  await hubSettle();
  assert.deepEqual([p.box().value, p.sent().length], ['Off', 3], 'nothing typed, nothing sent');
  p.at.leave();
});

// Each typed box, with what is drawn before anything is typed, numbers between its steps and ones out of its range.
const NUMBER_BOXES = [
  { title: 'Pause work at', setting: 'pause-at', state: 'pauseAt', drawn: ['90%', '85', '95'], between: [['93', '93%', '90', '95'], ['1', '1%', '1', '5'], ['49%', '49%', '45', '50']], bad: ['0', '101', '92.5', '50k'], range: '1 to 100' },
  { title: 'Maximum tasks in progress', setting: 'tasks-in-progress', state: 'tasksInProgress', drawn: ['5', '4', '6'], between: [['42', '42', '41', '43'], ['99', '99', '98', '99'], ['1', '1', '1', '2']], bad: ['0', '100', '2.5', '5k', '5%'], range: '1 to 99' },
  { title: 'Resume agents up to', setting: 'resume-up-to', state: 'resumeUpTo', drawn: ['150k', '125', '175'], between: [['160', '160k', '150', '175'], ['263k', '263k', '250', '275'], ['499 K', '499k', '475', '500']], bad: ['49', '501', '150.5', '150%', 'kk'], range: '50 to 500' },
];

for (const { title, setting, state, drawn, between, bad, range } of NUMBER_BOXES) {
  test(`${title} takes a number typed between its steps, and − and + step on from it`, async () => {
    const p = await numberBox(setting);
    assert.deepEqual(p.drawn(), drawn);
    for (const [typed, shows, fewer, more] of between) {
      const n = Number.parseInt(typed, 10);
      p.tap();
      p.type(typed);
      p.press('Enter');
      await hubSettle();
      assert.deepEqual([p.sent().at(-1), p.drawn()], [`value=${n}`, [shows, fewer, more]], typed);
      await p.took({ [state]: n });
      p.page.runTimers(0);
      assert.deepEqual([p.drawn(), changing(p.box())], [[shows, fewer, more], null], typed);
    }
    p.at.leave();
  });

  test(`${title}: Esc and an entry that is no whole number from ${range} save nothing and bring the saved number back, the bad one saying why`, async () => {
    const p = await numberBox(setting);
    p.tap();
    p.type('60');
    p.press('Escape');
    await hubSettle();
    assert.deepEqual([p.sent(), p.drawn(), p.refusals()], [[], drawn, []]);
    for (const entry of [...bad, '', 'ninety', '-60']) {
      p.tap();
      p.type(entry);
      assert.deepEqual(p.refusals(), [], 'typing again drops the reason');
      p.leave();
      await hubSettle();
      assert.deepEqual([p.sent(), p.drawn(), p.refusals()], [[], drawn, [`Not saved: type a whole number from ${range}`]], JSON.stringify(entry));
    }
    const row = p.box().closest('.ub-row');
    assert.equal(row.nextSibling.getAttribute('class'), 'change-refused', 'under the row, never inside it');
    p.at.leave();
  });
}

test('switching away from the window posts no half-typed number', async () => {
  const p = await numberBox();
  p.tap();
  p.type('8');
  // A browser says focusout as a window or tab is left, with the box still the focused one.
  p.page.fire(p.at.root.querySelector('.hub-status'), 'focusout', { target: p.box() });
  await hubSettle();
  assert.deepEqual([p.sent(), p.box().value], [[], '8']);
  p.type('80');
  p.leave();
  await hubSettle();
  assert.deepEqual(p.sent(), ['value=80']);
  p.at.leave();
});

// [Every number on the hub page can be typed, and the pause line goes down to 1](../docs/adr/2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md)
for (const [action, saved] of [['/_hub/settings/nightly', '02:00'], ['/_hub/settings/digest', '09:00']]) {
  test(`the time at ${action} cleared and left stays empty and says what it needs, over a redraw too, until one is typed or Hub settings closes`, async () => {
    const hub = stampedHub();
    const device = hubDevice(hub);
    const at = await device.open('#nightly');
    const { page } = device;
    const Element = at.root.constructor;
    Element.prototype.checkValidity = () => true;
    Element.prototype.requestSubmit = function requestSubmit() { page.fire(this.closest('.hub-settings'), 'submit', { target: this }); };
    const box = () => at.root.querySelector(`form[action="${action}"] input[type="time"]`);
    const words = () => at.root.querySelector(`form[action="${action}"]`).textContent;
    const needs = 'Needs a time · still using the saved one.';
    const leave = () => { const target = box(); target.form = target.closest('form'); page.fire(target.closest('.hub-settings'), 'focusout', { target }); page.runTimers(0); };
    const sent = () => hub.saves.filter((s) => s.url.endsWith(action)).map((s) => s.body);
    // A job's switch, saved and answered, draws the rows again.
    const redraw = async () => {
      const job = at.root.querySelector('.settings-modal input[type="checkbox"][data-submit]');
      job.checked = !job.checked;
      page.fire(job.closest('.hub-settings'), 'submit', { target: job.closest('form') });
      await hubSettle();
      hub.saves.at(-1).take({ overnight: job.checked });
      await hubSettle();
    };
    assert.equal(box().value, saved);

    box().focus();
    box().value = '';
    // A window switch leaves the box the focused one, and a redraw leaves the box being typed in.
    const typed = box();
    leave();
    await redraw();
    assert.deepEqual([box() === typed, words().includes(needs)], [true, false]);

    box().blur();
    leave();
    assert.deepEqual([box().value, words().includes(needs), sent()], ['', true, []]);
    await redraw();
    assert.deepEqual([box().value, words().includes(needs)], ['', true]);

    box().focus();
    box().value = '03:30';
    box().blur();
    leave();
    await hubSettle();
    assert.deepEqual([sent(), words().includes(needs)], [['at=03%3A30'], false]);

    box().focus();
    box().value = '';
    box().blur();
    leave();
    const tap = (sel) => { const target = at.root.querySelector(sel); page.fire(target.closest('.hub-settings'), 'click', { target }); };
    tap('[data-settings-dismiss]');
    tap('[data-settings-open="nightly"]');
    await hubSettle();
    // Reopened, it shows the time last saved.
    assert.deepEqual([box().value, words().includes(needs)], ['03:30', false]);
    at.leave();
  });
}

test('the page never redraws the number while it is being typed, and redraws once the owner has left and their tap has landed', async () => {
  const p = await numberBox();
  const { hub, page, at } = p;
  const elsewhere = async (pauseAt) => { hub.state.pauseAt = pauseAt; hub.signal(); await hubSettle(); };
  p.tap();
  p.type('7');
  const typed = p.box();
  await elsewhere(80);
  assert.deepEqual([p.box() === typed, p.box().value], [true, '7']);
  // Left by pressing on something else: the redraw waits for the press to end, so the click still finds what it aimed at.
  page.fire(page.win.document, 'pointerdown', { target: at.root });
  p.type('90');
  p.leave();
  page.runTimers(0);
  assert.equal(p.box() === typed, true);
  page.fire(page.win.document, 'pointerup', { target: at.root, pointerId: 1 });
  page.runTimers(0);
  assert.deepEqual([p.box() === typed, p.drawn(), p.sub(), p.sent()], [false, ['80%', '75', '85'], '20% buffer', []], 'unchanged, so the newer one shows and nothing is sent');
  // A number typed over an older one is still saved.
  p.tap();
  p.type('75');
  await elsewhere(60);
  p.leave();
  page.runTimers(0);
  await hubSettle();
  assert.deepEqual([p.sent(), p.drawn()], [['value=75'], ['75%', '70', '80']]);
  at.leave();
});

// Each way a hub setting saves: a switch in the hub page's forms, the footer's auto update, and Hub settings' own forms.
const HUB_SAVES = [
  { name: 'Keep awake', url: '/_hub/api/hub', box: 'form[action="/_hub/settings/keep-awake"] input[type="checkbox"]', key: 'awake', to: true },
  { name: 'auto update', url: '/_hub/api/hub', box: '[data-auto-update]', key: 'auto', to: false },
  { name: 'Overnight triage', url: '/_hub/api/settings', hash: '#nightly', box: '.settings-modal input[type="checkbox"][data-submit][name="value"]', key: 'overnight', to: true },
];
// The owner's tap on setting's switch: the browser flips it, then the page's own handler saves it.
function flip({ page }, at, setting) {
  const el = at.root.querySelector(setting.box);
  el.checked = setting.to;
  if (el.closest('form')) page.fire(el.closest('.hub-settings') || at.root, 'submit', { target: el.closest('form'), submitter: null });
  else page.fire(at.root.querySelector('.hub-foot'), 'change', { target: el });
}

for (const setting of HUB_SAVES) {
  test(`${setting.name} on the hub page pulses until the hub's answer is drawn and in the copy, so it holds on return before the live answer is in`, async () => {
    const hub = stampedHub();
    const device = hubDevice(hub);
    const at = await device.open(setting.hash);
    assert.equal(at.on(setting.box), !setting.to);
    flip(device, at, setting);
    await hubSettle();
    assert.deepEqual(at.shows(setting.box), [setting.to, 'saving']);
    hub.saves[0].take({ [setting.key]: setting.to });
    const saved = hub.stamp;
    await hubSettle();
    assert.deepEqual([at.on(setting.box), ...at.shows(setting.box)], [setting.to, setting.to, null]);
    assert.equal(device.copy(setting.url).stamp, saved, 'the copy is the save’s own answer');
    at.leave();

    hub.held = true;
    const back = await device.open(setting.hash);
    assert.equal(back.on(setting.box), setting.to, 'the return draws the new value while the live answer is out');
    back.leave();
  });

  test(`${setting.name} on the hub page: an answer read before the tap and landing during or after the save never brings the old value back`, async () => {
    for (const landing of ['during', 'after', 'gone']) {
      const hub = stampedHub();
      const device = hubDevice(hub);
      const at = await device.open(setting.hash);
      hub.held = true;
      // The modal's own busy rule holds a signal, so the load is the page's ↻.
      device.page.fire(at.root.querySelector('#refresh'), 'click', { target: at.root.querySelector('#refresh') });
      flip(device, at, setting);
      const old = () => hub.loads.filter((l) => l.url === setting.url).forEach((l) => l.release());
      assert.ok(hub.loads.some((l) => l.url === setting.url));
      if (landing === 'during') { old(); await hubSettle(); assert.deepEqual(at.shows(setting.box), [setting.to, 'saving'], 'a load landing meanwhile keeps the new value'); }
      if (landing === 'gone') at.leave();
      hub.saves[0].take({ [setting.key]: setting.to });
      await hubSettle();
      old();
      await hubSettle();
      if (landing !== 'gone') assert.equal(at.on(setting.box), setting.to, landing);
      hub.loads.length = 0;
      const back = await device.open(setting.hash);
      assert.equal(back.on(setting.box), setting.to, `${landing}: the copy`);
      back.leave();
      if (landing !== 'gone') at.leave();
    }
  });

  test(`${setting.name} on the hub page goes back to its old value with the reason beside it when the hub refuses`, async () => {
    const hub = stampedHub();
    const device = hubDevice(hub);
    const at = await device.open(setting.hash);
    flip(device, at, setting);
    await hubSettle();
    hub.saves[0].refuse('Keep the Mac on AC power.');
    await hubSettle();
    assert.deepEqual([at.on(setting.box), ...at.shows(setting.box)], [!setting.to, !setting.to, null]);
    assert.deepEqual(device.refusals(), ['Not saved: Keep the Mac on AC power.']);
    at.leave();
  });

  test(`${setting.name} on the hub page keeps its new value, red, while the hub can't be reached, and goes again by itself, the page left or not`, async () => {
    for (const leaves of [false, true]) {
      const hub = stampedHub();
      const device = hubDevice(hub);
      let at = await device.open(setting.hash);
      flip(device, at, setting);
      await hubSettle();
      for (const n of [0, 1]) {
        hub.saves[n].lose();
        await hubSettle();
        assert.deepEqual([...at.shows(setting.box), device.refusals()], [setting.to, 'retrying', []]);
        if (leaves && n === 1) at.leave();
        while (hub.saves.length < n + 2) { device.page.advance(1000); device.page.runTimers(1000); await hubSettle(); }
      }
      hub.saves[2].take({ [setting.key]: setting.to });
      await hubSettle();
      if (leaves) at = await device.open(setting.hash);
      assert.deepEqual([at.on(setting.box), ...at.shows(setting.box), hub.saves.length], [setting.to, setting.to, null, 3]);
      at.leave();
    }
  });
}

test("another device's later change wins over a save, whichever answer lands first, on the page and in its copy", async () => {
  const [setting] = HUB_SAVES;
  for (const laterFirst of [true, false]) {
    const hub = stampedHub();
    const device = hubDevice(hub);
    const at = await device.open();
    flip(device, at, setting);
    await hubSettle();
    // The hub takes this save, then the other device's, and answers a load with that later state.
    const saved = hub.saves[0];
    const mine = { ...hub.state };
    hub.held = true;
    device.page.fire(at.root.querySelector('#refresh'), 'click', { target: at.root.querySelector('#refresh') });
    await hubSettle();
    const later = hub.loads.find((l) => l.url === '/_hub/api/hub');
    // The load above was read after both writes: its stamp is higher, and Keep awake is off again in it.
    assert.equal(mine.awake, false);
    const high = hub.stamp;
    const take = () => { hub.stamp = high - 10; saved.take({ awake: true }); hub.stamp = high; };
    if (laterFirst) { later.release(); await hubSettle(); assert.deepEqual(at.shows(setting.box), [true, 'saving'], 'the pulse rests on the save’s own answer'); take(); } else { take(); await hubSettle(); later.release(); }
    await hubSettle();
    assert.equal(at.on(setting.box), false, `later first: ${laterFirst}`);
    assert.equal(device.copy('/_hub/api/hub').awake.on, false);
    at.leave();
  }
});

test("two hub pages open on one hub: a change on one shows on the other from the hub's signal alone, and a signal during a save leaves the new value", async () => {
  const [awake, auto] = HUB_SAVES;
  const hub = stampedHub();
  const devices = [hubDevice(hub), hubDevice(hub)];
  const [mine, other] = [await devices[0].open(), await devices[1].open()];
  hub.asked.length = 0;
  flip(devices[0], mine, awake);
  hub.saves[0].take({ awake: true });
  await hubSettle();
  assert.equal(other.on(awake.box), false);
  hub.signal();
  await hubSettle();
  assert.equal(other.on(awake.box), true);

  flip(devices[0], mine, auto);
  await hubSettle();
  hub.signal();
  await hubSettle();
  assert.deepEqual([mine.shows(auto.box), other.shows(auto.box)], [[false, 'saving'], [true, null]]);
  hub.saves[1].take({ auto: false });
  await hubSettle();
  assert.deepEqual(mine.shows(auto.box), [false, null]);
  mine.leave();
  other.leave();
  assert.equal(hub.signals.size, 0);
});

test('the hub page reads on the signal while the stream is up and on the down-check while it is down', async () => {
  const hub = stampedHub();
  const device = hubDevice(hub);
  const at = await device.open();
  hub.asked.length = 0;
  for (let i = 0; i < 4; i++) device.page.runIntervals(15000);
  await hubSettle();
  assert.deepEqual(hub.asked, [], 'no timer of its own');
  hub.streaming = false;
  device.page.runIntervals(15000);
  await hubSettle();
  assert.deepEqual([...hub.asked].sort(), ['/_hub/api/hub', '/_hub/api/settings']);
  at.leave();
});

test("the hub page and Hub Settings, Overnight work among them, mounted then unmounted, load their data from the hub's API and leave no listener or interval behind", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const urls = [];
  page.win.fetch = (url) => { urls.push(url); return Promise.reject(new Error('offline')); };
  const loaded = page.left();
  for (const [kind, view] of [['hub', { hash: '#rules' }], ['hub', { hash: '#nightly' }]]) {
    const views = page.win.AppViews;
    assert.match(views[kind].markup({ kind, ...view }), /<main class="has-top">/, kind);
    const v = views[kind].create(new page.El(), 'https://mac.ts.net/_hub', { view: { kind, ...view }, reload() {}, sidebarChanged() {} });
    v.mount();
    v.B.toast('Saved');
    await new Promise((r) => setImmediate(r));
    const mounted = page.left();
    assert.ok(mounted.listeners > loaded.listeners && mounted.intervals > loaded.intervals, `${kind} ${JSON.stringify(mounted)}`);
    v.unmount();
    assert.deepEqual(page.left(), loaded, kind);
    v.mount();
    v.unmount();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(page.left(), loaded, kind);
  }
  assert.deepEqual([...new Set(urls)], ['/_hub/api/settings', '/_hub/api/hub', '/_hub/devices']);
});

test("a framed page hands each load's URL and title to the shell, hides the shell's header when it draws its own, whose logo toggles the sidebar, sends taps on links to other views and its back arrow to the shell, keeps its own navigations, and leaves nothing behind", () => {
  const page = fakePage(memoryStorage().localStorage);
  const loads = [];
  const opened = [];
  const view = { kind: 'frame', route: 'learn', url: '/learn/' };
  const markup = page.win.AppViews.frame.markup(view, { siteTitle: 'Course' });
  assert.match(markup, /<h1>Course<\/h1>/);
  assert.doesNotMatch(markup, /alone/i, 'the header has no link to the page by itself');
  assert.match(markup, /<iframe class="frame-page" src="\/learn\/"/);
  const root = new page.El();
  let toggles = 0;
  const v = page.win.AppViews.frame.create(root, 'https://mac.ts.net/learn', { view, siteTitle: 'Course', boards: () => new Set(['board-a']),
    open: (href) => opened.push(href), toggleSidebar: () => toggles++, loaded: (url, title) => loads.push([url, title]) });
  const loaded = page.left();
  v.mount();

  const frame = root.querySelector('iframe.frame-page');
  assert.equal(frame.getAttribute('data-loading'), '', 'unseen until its page loads');
  const land = (url, { title = '', header = false } = {}) => {
    const u = new URL(url);
    const doc = Object.assign(new page.Target(), { title, head: new page.El(), documentElement: new page.El(), getElementById: () => null,
      querySelector: (sel) => (header && sel === 'body > header.top' ? {} : null) });
    frame.contentWindow = Object.assign(new page.Target(), { document: doc, location: { href: u.href, pathname: u.pathname, search: u.search, hash: u.hash } });
    doc.defaultView = frame.contentWindow;
    page.fire(frame, 'load');
    return doc;
  };
  const tap = (doc, href, { cls = '', target = '' } = {}) => {
    let prevented = false;
    let stopped = false;
    const a = { href, target, hasAttribute: () => false, classList: { contains: (c) => c === cls }, closest: (sel) => (cls === 'back' && sel === 'header.top' ? {} : null) };
    const logo = cls === 'hub';
    const closest = (sel) => (sel === 'body > header.top a.hub' ? (logo ? a : null) : sel === 'header.top a.back' ? (cls === 'back' ? a : null) : a);
    const ev = { button: 0, target: { closest }, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } };
    page.fire(doc.defaultView, 'click', ev);
    if (!stopped) page.fire(doc, 'click', ev);
    return prevented;
  };

  const lesson = land('https://mac.ts.net/learn/lesson-1.html', { title: 'Lesson 1' });
  assert.equal(frame.getAttribute('data-loading'), null);
  assert.deepEqual(loads.at(-1), ['/learn/lesson-1.html', 'Lesson 1']);
  assert.equal(root.querySelector(':scope > .top h1').textContent, 'Lesson 1');
  assert.equal(root.classList.contains('own-header'), false);
  assert.equal(tap(lesson, 'https://mac.ts.net/learn/lesson-2.html'), false);
  assert.equal(tap(lesson, 'https://mac.ts.net/learn/lesson-1.html#part-2'), false);
  assert.equal(tap(lesson, 'https://mac.ts.net/learn/notes.pdf'), false);
  assert.equal(tap(lesson, 'https://mac.ts.net/board-a/#selectedCard=w%2FA1'), true);
  assert.equal(tap(lesson, 'https://mac.ts.net/_hub/settings'), true);
  assert.equal(tap(lesson, 'https://mac.ts.net/learn/lesson-2.html', { target: '_top' }), true);
  assert.deepEqual(opened, ['https://mac.ts.net/board-a/#selectedCard=w%2FA1', 'https://mac.ts.net/_hub/settings', 'https://mac.ts.net/learn/lesson-2.html']);

  assert.equal(tap(lesson, 'https://mac.ts.net/board-a/prototype-x.html?q=q1'), true, "a board's card page goes to the shell, which opens it in the board's sheet");
  assert.equal(tap(lesson, 'https://mac.ts.net/board-a/shots-gallery.html'), false, 'any other board page stays in the frame');
  const own = land('https://mac.ts.net/learn/', { title: 'Course', header: true });
  assert.deepEqual([root.classList.contains('own-header'), tap(own, 'https://mac.ts.net/_hub/', { cls: 'hub' }), toggles, opened.length], [true, true, 1, 4]);
  assert.equal(tap(own, 'https://mac.ts.net/_hub/', { cls: 'back' }), true);
  assert.deepEqual(opened.slice(3), ['https://mac.ts.net/board-a/prototype-x.html?q=q1', 'https://mac.ts.net/_hub/']);

  v.unmount();
  assert.deepEqual(page.left(), loaded);
});

// Event-loop turns until done() holds. A fake page's fetch and IndexedDB answer in promise jobs and event-loop turns, never
// on a clock, so a chain that hasn't finished within DRAIN_TURNS turns never will, however busy the host is.
const DRAIN_TURNS = 1000;
async function drain(done, what) {
  for (let turn = 0; !done(); turn++) {
    assert.ok(turn < DRAIN_TURNS, `${what}: not done after ${DRAIN_TURNS} event-loop turns`);
    await new Promise(setImmediate);
  }
}

// docs/adr/2026-11-05-1819-the-board-syncs-by-change-number.md
test("a board view keeps the board and its change number in IndexedDB, and the next mount paints that copy live and asks only for the changes since", async () => {
  const { storage, localStorage } = memoryStorage([['boardSnapshot:https://mac.ts.net/old/', 'x'], ['boardSnapshots', '[]']]);
  const page = fakePage(localStorage);
  const idb = memoryIndexedDB();
  page.win.indexedDB = idb;
  const site = 'https://mac.ts.net/board-a';
  const asked = [];
  const board = { title: 'A', version: 1762400000005, generatedAt: '2026-10-29T10:00:00.000Z', items: [{ key: 'w/A', lane: 'todo', title: 'Kept', changed: 1762400000005 }], files: [], needs: [], answers: [], owner: [], ownerTopics: [] };
  page.win.fetch = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => board }; };
  const left = page.win.BoardView.create(new page.El(), site);
  left.mount();
  await drain(() => left.B.state.board?.version === board.version, 'the first load lands');
  assert.deepEqual(asked.filter((u) => u.includes('/api/board')), [`${site}/api/board?first=1`]);
  left.unmount();
  await drain(() => idb.rows.size === 1, 'the copy saved');
  assert.equal([...idb.rows.values()][0].board.version, board.version);
  assert.deepEqual(JSON.parse(storage.get('site:board-a:copyVersion')), { shape: '1', version: board.version }, "app.html's boot asks since this number");
  assert.equal([...storage.keys()].some((k) => k.startsWith('boardSnapshot')), false, "the last visit's old copies in localStorage go");

  asked.length = 0;
  page.win.fetch = async (url) => { asked.push(url); return new Promise(() => {}); };
  const root = new page.El();
  const back = page.win.BoardView.create(root, site);
  back.mount();
  await drain(() => root.dataset.board === 'fresh', 'the copy paints live, not dimmed');
  assert.equal(root.classList.contains('loading'), false, 'the copy lifts the loading screen before the catch-up answers');
  assert.equal(back.B.state.board.items[0].title, 'Kept');
  assert.deepEqual(asked.filter((u) => u.includes('/api/board')), [`${site}/api/board?since=${board.version}`]);
  back.unmount();

  // docs/adr/2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md
  const win = /** @type {any} */ (page.win);
  win.document.documentElement.dataset.build = 'build-2';
  asked.length = 0;
  const updated = /** @type {any} */ (new page.El());
  const after = win.BoardView.create(updated, site);
  after.mount();
  await drain(() => updated.dataset.board === 'fresh', 'the copy paints');
  assert.deepEqual([updated.dataset.board, asked.filter((u) => u.includes('/api/board'))], ['fresh', [`${site}/api/board?since=${board.version}`]], 'an app update that keeps the shape keeps the copy');
  after.unmount();

  win.document.documentElement.dataset.shape = '2';
  asked.length = 0;
  const other = /** @type {any} */ (new page.El());
  const reshaped = win.BoardView.create(other, site);
  reshaped.mount();
  await drain(() => asked.some((u) => u.includes('/api/board')), 'the load asked');
  assert.deepEqual([other.dataset.board, asked.filter((u) => u.includes('/api/board'))], [undefined, [`${site}/api/board?first=1`]], 'a copy saved under another shape is no copy');
  reshaped.unmount();
});

// docs/adr/2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md
test("a saved copy the board can't draw is dropped and the whole board loads", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const win = /** @type {any} */ (page.win);
  win.indexedDB = memoryIndexedDB();
  const site = 'https://mac.ts.net/board-a';
  const board = { title: 'A', version: 9, generatedAt: '2026-10-29T10:00:00.000Z', items: [{ key: 'w/A', lane: 'todo', title: 'Kept', changed: 9 }], files: [], needs: [], answers: [], owner: [], ownerTopics: [] };
  const undrawable = { ...board, version: 7, items: [{ ...board.items[0], prs: 'not a list' }] };
  await win.BoardUI.saveBoard(`${site}/`, win.BoardUI.copyOf(undrawable, win.BoardUI.keptMaps(), { shape: '1', savedAt: '2026-10-29T09:00:00.000Z' }), null);
  const asked = [];
  win.fetch = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => board }; };
  const root = /** @type {any} */ (new page.El());
  const view = win.BoardView.create(root, site);
  view.mount();
  await drain(() => view.B.state.board?.version === 9, 'the whole board lands');
  assert.deepEqual(asked.filter((u) => u.includes('/api/board')), [`${site}/api/board?first=1`]);
  assert.equal(root.dataset.board, 'fresh');
  view.unmount();
});

// docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md
test("with no copy to show, a board out of reach shows the landing for its state, retries every 5 s while it can come back, and the board takes its place once it answers", async () => {
  const page = fakePage(memoryStorage().localStorage);
  page.win.indexedDB = memoryIndexedDB();
  const board = { title: 'A', version: 7, generatedAt: '2026-10-29T10:00:00.000Z', items: [{ key: 'w/A', lane: 'todo', title: 'Kept', changed: 7 }], files: [], needs: [], answers: [], owner: [], ownerTopics: [] };
  let answer = { ok: false, status: 502, headers: new Headers({ 'x-kickflip-down': 'stopped' }), json: async () => { throw new Error('html'); } };
  const asked = [];
  page.win.fetch = async (url) => { asked.push(url); return answer; };
  const root = new page.El();
  const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a');
  view.mount();
  const landing = root.querySelector('#downLanding');
  await drain(() => root.classList.contains('down'), 'the landing shows');
  assert.equal(landing.hidden, false);
  assert.match(landing.innerHTML, /data-down="stopped"/);
  assert.match(landing.innerHTML, /Board stopped/);
  assert.deepEqual([root.classList.contains('down'), root.classList.contains('offline'), root.dataset.board], [true, true, undefined]);
  assert.equal(root.classList.contains('loading'), false, 'the landing replaces the loading screen');

  answer = { ok: false, status: 404, headers: new Headers({ 'x-kickflip-down': 'removed' }), json: async () => ({}) };
  page.runIntervals(5000);
  await drain(() => /This board is gone/.test(landing.innerHTML), 'the retry reads the new state');
  const sent = asked.length;
  page.runIntervals(5000);
  assert.equal(asked.length, sent, 'nothing brings a removed board back by itself');

  answer = { ok: true, status: 200, json: async () => board };
  await view.B.loadBoard();
  assert.deepEqual([landing.hidden, root.classList.contains('down'), root.classList.contains('offline'), root.dataset.board], [true, false, false, 'fresh']);
  view.unmount();
});

// docs/adr/2026-11-17-0017-one-loading-screen-until-the-board-first-paints.md
// A board view on mini-dom whose /api/board answers only as each test says; threads and notes answer empty at once.
function loadingBoard({ width = 390, board: answerBoard }) {
  const page = fakePage(memoryStorage().localStorage);
  page.win.innerWidth = width;
  page.win.indexedDB = memoryIndexedDB();
  const { Element } = miniDom(page.Target, page.win.document);
  const asked = [];
  page.win.fetch = (url, opts = {}) => {
    if (url.includes('/api/notes')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ notes: {} }) });
    if (!url.includes('/api/board')) return Promise.resolve({ ok: true, status: 200, json: async () => [], text: async () => '[]' });
    asked.push(url);
    return answerBoard(opts);
  };
  const root = page.win.document.body.appendChild(new Element('div'));
  root.className = 'view-board';
  root.innerHTML = page.win.BoardView.markup({ title: 'Hub Orchestrator' });
  const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a');
  view.mount();
  return { page, root, view, asked, slow: () => root.querySelector('#boardLoading .board-loading-slow') };
}

test("a board with no saved copy opens on one loading screen over the lanes and the pane, with its name; from 5 s a line says the host is slow; the first paint lifts it with both panes drawn", async () => {
  const board = { ...boardOf([workCard('T1')]), title: 'Hub Orchestrator', version: 3 };
  let answer = null;
  const b = loadingBoard({ width: 1200, board: () => new Promise((resolve) => { answer = () => resolve({ ok: true, status: 200, json: async () => structuredClone(board) }); }) });
  await drain(() => answer, 'the board load asked');
  assert.equal(b.root.classList.contains('loading'), true);
  assert.match(b.root.querySelector('#boardLoading').textContent, /Hub Orchestrator/, "the screen names the board");
  b.page.runTimers(4999);
  assert.equal(b.slow().hidden, true, 'no slow line before 5 s');
  b.page.runTimers(5000);
  assert.equal(b.slow().hidden, false, 'the slow line from 5 s');
  answer();
  await drain(() => !b.root.classList.contains('loading'), 'the first paint lifts the screen');
  assert.match(b.root.querySelector('#lanes').textContent, /Work T1/, 'the lanes painted under it');
  assert.notEqual(b.root.querySelector('#boardPane .pane-landing'), null, 'the pane painted under it');
  b.view.unmount();
});

// docs/adr/2026-12-03-2330-the-loading-screen-holds-500-ms-then-fades-in.md
test('the loading screen shows only for a load still waiting after 500 ms; one that paints sooner never shows it', async () => {
  const board = { ...boardOf([workCard('T1')]), title: 'Hub Orchestrator', version: 3 };
  for (const slow of [false, true]) {
    let answer = null;
    const b = loadingBoard({ board: () => new Promise((resolve) => { answer = () => resolve({ ok: true, status: 200, json: async () => structuredClone(board) }); }) });
    const shown = () => b.root.classList.contains('loading-shown');
    await drain(() => answer, 'the board load asked');
    b.page.runTimers(499);
    assert.deepEqual([b.root.classList.contains('loading'), shown()], [true, false], 'held back, the lanes still covered');
    if (slow) {
      b.page.runTimers(500);
      assert.equal(shown(), true, 'shown once 500 ms pass');
    }
    answer();
    await drain(() => !b.root.classList.contains('loading'), 'the first paint lifts the screen');
    b.page.runTimers(500);
    assert.equal(shown(), slow, slow ? 'it had shown' : 'the paint cancels the hold');
    b.view.unmount();
  }
});

test("with no saved copy, a load that times out or that nothing answers keeps the loading screen and retries every 5 s; only the hub saying the board is down swaps in the landing", async () => {
  let answer = 'hang';
  const b = loadingBoard({ board: (opts) => {
    if (answer === 'hang') return new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    if (answer === 'none') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(answer);
  } });
  const landing = b.root.querySelector('#downLanding');
  await drain(() => b.asked.length === 1, 'the load asked');
  b.page.runTimers(20000);
  await drain(() => b.view.B.state.down, 'the load times out');
  assert.deepEqual([b.root.classList.contains('loading'), b.root.classList.contains('down'), landing.hidden], [true, false, true], 'a timeout keeps the loading screen');

  answer = 'none';
  b.page.runIntervals(5000);
  await drain(() => b.asked.length === 2, 'it retries');
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  assert.deepEqual([b.root.classList.contains('loading'), b.root.classList.contains('down'), landing.hidden], [true, false, true], 'an unanswered load keeps it');

  answer = { ok: false, status: 502, headers: new Headers({ 'x-kickflip-down': 'stopped' }), json: async () => { throw new Error('html'); } };
  b.page.runIntervals(5000);
  await drain(() => b.root.classList.contains('down'), 'the landing shows');
  assert.deepEqual([b.root.classList.contains('loading'), landing.hidden], [false, false]);
  assert.match(landing.innerHTML, /data-down="stopped"/);
  b.view.unmount();
});

// docs/adr/2026-11-12-0400-a-board-that-throws-while-drawing-shows-a-landing-with-the-error.md
test('a board that throws while drawing shows the landing with the error and an online header, reports it to the console, and the next clean draw clears it', async () => {
  const page = fakePage(memoryStorage().localStorage);
  page.win.indexedDB = memoryIndexedDB();
  const good = { title: 'A', version: 7, generatedAt: '2026-10-29T10:00:00.000Z', items: [{ key: 'w/A', lane: 'todo', title: 'Kept', changed: 7 }], files: [], needs: [], answers: [], owner: [], ownerTopics: [] };
  const bad = { ...good, version: 8, generatedAt: '2026-10-29T10:01:00.000Z', items: [{ ...good.items[0], prs: 'not a list' }] };
  let answer = bad;
  page.win.fetch = async () => ({ ok: true, status: 200, json: async () => answer });
  let reloads = 0;
  page.win.location.reload = () => { reloads++; };
  const logged = [];
  page.win.console = { error: (...args) => logged.push(args), log() {}, warn() {} };
  const root = new page.El();
  const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a');
  try {
    view.mount();
    const landing = root.querySelector('#downLanding');
    await drain(() => root.classList.contains('down'), 'the landing shows');
    assert.equal(landing.hidden, false);
    assert.match(landing.innerHTML, /data-down="draw"/);
    assert.match(landing.innerHTML, /This board couldn&#39;t draw|This board couldn’t draw|This board couldn't draw/);
    assert.match(landing.innerHTML, /The board loaded, but it threw while drawing\. Your data is fine\./);
    assert.match(landing.innerHTML, /TypeError/);
    assert.doesNotMatch(landing.innerHTML, /Reported/);
    assert.deepEqual([view.B.state.link, root.classList.contains('offline')], ['online', false], 'the header stays online');
    assert.equal(root.classList.contains('loading'), false, 'the landing replaces the loading screen');
    assert.equal(logged.length > 0, true, 'console.error got the throw');
    assert.match(landing.innerHTML, /<button type="button" data-draw="reload">Reload<\/button> <button type="button" data-draw="copy">Copy error<\/button>/);
    page.fire(root, 'click', { target: { closest: (sel) => (sel.includes('data-draw') ? { dataset: { draw: 'reload' } } : null) } });
    assert.equal(reloads, 1);

    answer = { ...good, version: 9, generatedAt: '2026-10-29T10:02:00.000Z' };
    await view.B.loadBoard();
    assert.deepEqual([landing.hidden, root.classList.contains('down')], [true, false], 'a clean draw clears the landing');
  } finally {
    view.unmount();
  }
});

test("out of reach with nothing on screen, the board paints the copy another build saved and asks for the whole board once it answers; a copy whose paint throws leaves the loading screen", async () => {
  const site = 'https://mac.ts.net/board-a';
  const board = { title: 'A', version: 7, generatedAt: '2026-10-29T10:00:00.000Z', items: [{ key: 'w/A', lane: 'todo', title: 'Kept', changed: 7 }], files: [], needs: [], answers: [], owner: [], ownerTopics: [] };
  for (const saved of [board, { ...board, items: [{ key: 'w/A', lane: 'todo', title: 'Kept', changed: 7, prs: 'not a list' }] }]) {
    const page = fakePage(memoryStorage().localStorage);
    const idb = memoryIndexedDB();
    page.win.indexedDB = idb;
    page.win.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const root = new page.El();
    const view = page.win.BoardView.create(root, site);
    view.mount();
    await drain(() => view.B.state.down, 'the load reads as unanswered');
    view.unmount();
    const { BoardUI } = /** @type {any} */ (page.win);
    await BoardUI.saveBoard(`${site}/`, BoardUI.copyOf(saved, BoardUI.keptMaps(), { shape: '0', savedAt: board.generatedAt }), null);

    const asked = [];
    page.win.fetch = async (url) => { asked.push(url); throw new TypeError('Failed to fetch'); };
    const again = new page.El();
    const back = page.win.BoardView.create(again, site);
    back.mount();
    await drain(() => asked.length > 0 && (again.dataset.board === 'fresh' || back.B.state.down), 'the old copy paints or the load reads as unanswered');
    await new Promise((r) => setImmediate(r));
    if (saved === board) {
      assert.deepEqual([again.dataset.board, back.B.state.link, again.classList.contains('down')], ['fresh', 'offline', false], 'the older copy paints, out of reach');
      asked.length = 0;
      await back.B.loadBoard();
      assert.deepEqual(asked, [`${site}/api/board?first=1`], 'the next load asks for the whole board');
    } else {
      assert.deepEqual([again.dataset.board, again.classList.contains('down'), again.classList.contains('loading')], [undefined, false, true],
        'a paint that throws leaves the loading screen, as nothing answered');
    }
    back.unmount();
  }
});

// docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md
test("out of reach, the sheet shows a task's notes the board's copy lacks as their last answer here under its copy line, Source included, or with none the landing for why, and the live answer takes its place", async () => {
  const b = boardOnDom({ board: boardOf([workCard('A1')]), threads: {} });
  const idb = memoryIndexedDB();
  b.page.win.indexedDB = idb;
  await b.settle();
  const online = b.page.win.fetch;
  const answer = { key: 'w/Z9', ref: 'INT-9', title: 'Nine', markdown: '# Plan\n\nKeep the strip.' };
  let down = false;
  b.page.win.fetch = async (url, opts) => {
    if (!new URL(url, 'https://mac.ts.net/').pathname.endsWith('/api/notes')) return online(url, opts);
    if (down) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  const sheet = b.root.querySelector('#readerSheet');
  const text = () => sheet.querySelector('.reader-body').textContent;
  const tap = (target) => b.page.fire(sheet, 'click', { target, button: 0 });
  const close = () => { tap(sheet.querySelector('[data-reader="close"]')); b.page.runTimers(); };

  b.view.B.focusNotes('w/Z9');
  await drain(() => idb.pages?.size === 1, 'the answer saved');
  assert.match(text(), /Keep the strip/);
  assert.equal(sheet.querySelector('.copy-note'), null, 'a live answer has no copy line');
  close();

  down = true;
  b.view.B.focusNotes('w/Z9');
  await drain(() => /Keep the strip/.test(text()), 'the copy shows');
  assert.equal(sheet.querySelector('.copy-note').textContent, 'Copy of the notes as of just now. Read only.');
  assert.equal(sheet.querySelector('.reader-ref').textContent, 'INT-9 notes');
  tap(sheet.querySelector('[data-reader="source"]'));
  assert.deepEqual([sheet.querySelector('.reader-raw').textContent, Boolean(sheet.querySelector('.copy-note'))], [answer.markdown, true], 'Source keeps the copy line');
  tap(sheet.querySelector('[data-reader="source"]'));
  down = false;
  answer.markdown = '# Plan\n\nDrop the strip.';
  b.page.runTimers(500);
  await drain(() => /Drop the strip/.test(text()), 'the live answer takes its place');
  assert.equal(sheet.querySelector('.copy-note'), null);
  close();

  down = true;
  b.view.B.focusNotes('w/Z8');
  await drain(() => sheet.querySelector('.down-landing'), 'the landing shows');
  assert.match(text(), /Board offline/);
  b.view.unmount();
});

// [One table says what a device keeps](../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
test("a sync deletes the copies of notes once opened whose task has left the board, but for the ones the sheet still shows, and a load that fails deletes nothing", async () => {
  const v1 = { ...boardOf([workCard('A1')]), version: 'v1' };
  /** @type {any} */
  const b = boardOnDom({ board: v1, threads: {} });
  const idb = memoryIndexedDB();
  b.page.win.indexedDB = idb;
  await b.settle();
  const online = b.page.win.fetch;
  let down = false;
  b.page.win.fetch = async (url, opts) => {
    const u = new URL(url, 'https://mac.ts.net/');
    if (down) throw new TypeError('Failed to fetch');
    if (!u.pathname.endsWith('/api/notes')) return online(url, opts);
    return { ok: true, status: 200, text: async () => JSON.stringify({ key: 'w/Z9', ref: 'INT-9', title: 'Nine', markdown: '# Plan' }) };
  };
  const { pageCopy } = b.page.win.BoardUI;
  const url = (key, route = 'board-a') => `https://mac.ts.net/${route}/api/notes?item=${encodeURIComponent(key)}`;
  const others = [url('w/A1'), url('w/Z7', 'other'), 'https://mac.ts.net/board-a/api/settings', '/_hub/api/hub'];
  for (const u of [...others, url('w/Z7')]) await pageCopy.save(u, { markdown: '# Kept' });
  b.view.B.focusNotes('w/Z9');
  await drain(() => idb.pages.has(url('w/Z9')), 'the opened notes are saved');

  down = true;
  await b.change({});
  assert.equal(idb.pages.size, 6, 'out of reach, every copy stays');
  down = false;
  await b.change({ board: { ...v1, version: 'v2', generatedAt: '2026-10-30T10:00:01.000Z' } });
  assert.deepEqual([...idb.pages.keys()].sort(), [...others, url('w/Z9')].sort(), "the task off the board loses its copy; the open sheet's, the board's own task's, another board's and the settings' stay");

  b.page.fire(b.root.querySelector('#readerSheet'), 'click', { target: b.root.querySelector('#readerSheet [data-reader="close"]'), button: 0 });
  b.page.runTimers();
  await b.change({});
  assert.deepEqual([...idb.pages.keys()].sort(), [...others].sort(), 'closed, its copy goes with the next sync, though the board did not change');
  b.view.unmount();
});

test("out of reach, Board Settings shows each part's last answer here under its copy line, takes changes, and takes the live answers in place once the board is back", async () => {
  const page = /** @type {any} */ (fakePage(memoryStorage().localStorage));
  const idb = memoryIndexedDB();
  page.win.indexedDB = idb;
  page.win.document.getElementById = () => new page.El();
  page.win.fetch = async (url) => { const body = url.endsWith('/api/board') ? { kind: 'web', reviewers: [] } : url.endsWith('/api/settings') ? { settings: { auto_close: true }, overrides: { auto_close: true }, defaults: {} } : url.endsWith('/api/build-targets') ? { targets: [] } : url.endsWith('/api/permissions') ? { permissions: [] } : url.endsWith('/api/schedules') ? { schedules: [] } : url.endsWith('/api/scripts') ? { scripts: [], repo: [], repo_text: {}, off: [], back_on: [], to_repo: {}, shared: [], saved_at: {} } : {}; return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body }; };
  const live = page.win.AppViews.settings.create(new page.El(), '/orch', {});
  live.mount();
  await drain(() => idb.pages?.has('https://mac.ts.net/orch/api/settings'), 'the answers saved');
  live.unmount();

  const answers = page.win.fetch;
  page.win.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
  const root = new page.El();
  const notes = [];
  root.querySelector('.settings-body').insertAdjacentHTML = (where, html) => notes.push(html);
  let reloads = 0;
  const view = page.win.AppViews.settings.create(root, '/orch', { reload: () => { reloads++; } });
  view.mount();
  const count = root.querySelector('#overridesCount');
  await drain(() => count.textContent === ' · 1', 'the copy fills the Overrides head');
  await drain(() => notes.length, 'the copy line shows');
  assert.ok(!root.querySelector('.settings-body').inert);
  assert.deepEqual(notes.map((h) => h.replace(/<[^>]+>/g, '')), ['Copy of Settings as of just now. What you change is sent once the board is back.']);
  page.win.fetch = async (url) => { const r = await answers(url); const body = url.endsWith('/api/settings') ? { settings: {}, overrides: {}, defaults: {} } : await r.json(); return { ...r, text: async () => JSON.stringify(body), json: async () => body }; };
  for (let i = 0; i < 20 && count.textContent !== ' · none'; i++) { page.runTimers(5000); await new Promise((r) => setImmediate(r)); }
  assert.equal(count.textContent, ' · none', 'the live answer draws in place');
  assert.equal(reloads, 0);
  view.unmount();
});

// docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md
test("a whole board carries no threads, so once it has drawn one answer brings the open cards' and the next the Done cards', and the saved copy keeps them all; the next mount opens any card from the copy with no request", async () => {
  const { localStorage } = memoryStorage();
  const page = fakePage(localStorage);
  page.win.indexedDB = memoryIndexedDB();
  const site = 'https://mac.ts.net/board-a';
  const lanes = ['review', 'progress', 'todo', 'todo', 'done', 'done'];
  const items = lanes.map((lane, n) => ({ key: `w/${n}`, id: String(n), ref: String(n), kind: 'work', lane, title: `Card ${n}`, deps: [], manualSteps: [], othersAt: [] }));
  const board = { title: 'A', version: 1762400000005, generatedAt: '2026-10-29T10:00:00.000Z', items, files: [], needs: [], answers: [], owner: [], ownerTopics: [] };
  const threadOf = (key) => [{ ts: '2026-10-29T09:00:00.000Z', who: 'claude', text: `Thread of ${key}` }];
  const threads = Object.fromEntries(items.map((i) => [i.key, threadOf(i.key)]));
  const asked = [];
  /** @type {any} */
  const leftRoot = new page.El();
  page.win.fetch = async (url) => {
    const u = new URL(url);
    asked.push([u.pathname.slice('/board-a/'.length) + u.search, leftRoot.dataset.board]);
    const body = u.pathname.endsWith('/api/sync') ? syncOf(board, u.searchParams.get('cards'), threads) : board;
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  const left = page.win.BoardView.create(leftRoot, site);
  left.mount();
  await left.B.synced;
  assert.deepEqual(asked.filter(([u]) => !u.startsWith('api/drafts')), [['api/board?first=1', undefined], ['api/sync?cards=open', 'fresh'], ['api/sync?cards=done', 'fresh']], 'the board is on screen before the rest is asked for');
  assert.ok(items.every((i) => left.B.state.threadCache.has(i.key)));
  left.unmount();
  // A browser holds the next view's read until this write ends; the stand-in IndexedDB doesn't.
  await drain(() => page.win.indexedDB.rows?.size === 1, 'the copy saved');

  asked.length = 0;
  page.win.fetch = async (url) => { asked.push(url); return new Promise(() => {}); };
  const { Element } = miniDom(page.Target, page.win.document);
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = page.win.BoardView.markup({ title: 'A' });
  const back = page.win.BoardView.create(root, site);
  back.mount();
  await drain(() => root.dataset.board === 'fresh', 'the copy paints');
  const card = root.querySelector('details.item[data-key="w/5"]');
  card.open = true;
  page.fire(root, 'toggle', { target: card });
  await drain(() => root.querySelector('[data-thread="w/5"]')?.dataset.sig, 'the Done card opens');
  assert.match(root.querySelector('[data-thread="w/5"]').dataset.sig, /Thread of w\/5/, 'its thread draws from the copy');
  assert.deepEqual(asked.filter((u) => !u.includes('/api/board')), [], 'opening the card asked for nothing');
  back.unmount();
});

// docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
test("a page closed before the Done cards' answer came saves what it still owes, and its next visit asks for that alone, though the board hasn't changed", async () => {
  /** @type {any} */
  const page = fakePage(memoryStorage().localStorage);
  const idb = memoryIndexedDB();
  page.win.indexedDB = idb;
  const site = 'https://mac.ts.net/board-a';
  const board = { ...boardOf([workCard('A1'), workCard('D1', { lane: 'done' })]), version: 7 };
  const saved = () => idb.rows.get(`${site}/`);
  let asked = [];
  let doneComes = false;
  page.win.fetch = async (url, opts) => {
    const u = new URL(url);
    if (!u.pathname.endsWith('/api/drafts')) asked.push(u.pathname.slice('/board-a/'.length) + u.search);
    if (u.search === '?cards=done' && !doneComes) return new Promise(() => {});
    if (opts?.headers?.['if-none-match']) return { ok: false, status: 304 };
    const body = u.pathname.endsWith('/api/sync') ? syncOf(board, u.searchParams.get('cards'), {}, { 'w/A1': '# Open', 'w/D1': '# Done' })
      : u.searchParams.has('since') ? { since: 7, version: 7, generatedAt: board.generatedAt, set: {}, unset: [], lists: {} } : board;
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  const left = page.win.BoardView.create(new page.El(), site);
  left.mount();
  await drain(() => asked.includes('api/sync?cards=done'), "the open cards' answer came");
  left.unmount();
  await left.B.synced;
  await drain(() => left.B.store.get('copyVersion', null), 'the copy saved');
  assert.deepEqual([saved().owes, Object.keys(saved().threads), saved().notes], [['done'], ['w/A1'], { 'w/A1': '# Open' }]);

  asked = [];
  doneComes = true;
  const back = page.win.BoardView.create(new page.El(), site);
  back.mount();
  await back.B.synced;
  assert.deepEqual(asked, ['api/board?since=7', 'api/sync?cards=done']);
  back.unmount();
  await drain(() => saved().owes.length === 0, 'the copy owes nothing');
  assert.deepEqual(saved().notes, { 'w/A1': '# Open', 'w/D1': '# Done' });
});

// [The saved copy waits for the page's own check](../docs/adr/2026-12-26-1345-the-saved-copy-waits-for-the-pages-own-check.md)
const SAVED_SITE = 'https://mac.ts.net/board-a';
// A board view that has made and saved its first copy, on a server whose board moves on by one patch at each change().
// → {page, view, idb, storage, change(), settle(), saved()}
async function savedBoard() {
  const { storage, localStorage } = memoryStorage();
  /** @type {any} */
  const page = fakePage(localStorage);
  const idb = memoryIndexedDB();
  page.win.indexedDB = idb;
  // The page's check also recounts the document's lanes (app-header.js).
  page.win.document.querySelectorAll = () => [];
  const board = { ...boardOf([workCard('A1')]), version: 1 };
  let version = 1;
  page.win.fetch = async (url, opts) => {
    const u = new URL(url);
    const since = u.searchParams.get('since');
    if (opts?.headers?.['if-none-match'] === `"${version}"`) return { ok: false, status: 304 };
    const body = u.pathname.endsWith('/api/sync') ? syncOf(board, u.searchParams.get('cards'))
      : since ? { since: Number(since), version, generatedAt: board.generatedAt, set: {}, unset: [], lists: {} } : board;
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  let signalled;
  const open = () => {
    const view = page.win.BoardView.create(new page.El(), SAVED_SITE, { signal: (fn) => { signalled = fn; return () => {}; } });
    view.mount();
    return view;
  };
  const view = open();
  const settle = async () => { for (let i = 0; i < 25; i++) await new Promise(setImmediate); };
  await view.B.synced;
  assert.equal(idb.boardPuts, 0, 'a first load saves a second later');
  page.runTimers(1000);
  await settle();
  const saved = () => idb.rows.get(`${SAVED_SITE}/`);
  assert.deepEqual([idb.boardPuts, saved().board.version, saved().owes, Object.keys(saved().threads)], [1, 1, [], ['w/A1']], 'a first load saves whole after a second, with no check of the page’s');
  return { page, view, idb, storage, open, settle, saved,
    async change() { version++; signalled(); await settle(); } };
}

test("a board already saved takes all that changed in 15 seconds in one save, at the page's check, and none for a quiet 15 seconds", async () => {
  const b = await savedBoard();
  for (let i = 0; i < 3; i++) await b.change();
  b.page.runTimers(1000);
  await b.settle();
  assert.equal(b.idb.boardPuts, 1, 'no save before the check');
  const first = b.idb.written.length;
  b.page.runIntervals(15000);
  await b.settle();
  assert.deepEqual([b.idb.boardPuts, b.saved().board.version], [2, 4]);
  assert.deepEqual(b.idb.written.slice(first).filter((k) => /#(items|threads|notes)\//.test(k)), [], 'no card, thread or note the changes left alone');
  assert.deepEqual(JSON.parse(b.storage.get('site:board-a:copyVersion')), { shape: '1', version: 4 });
  b.page.runIntervals(15000);
  await b.settle();
  assert.equal(b.idb.boardPuts, 2, 'nothing changed, so nothing is saved');
  b.view.unmount();

  // Opened again, the page paints its copy and its catch-up answers that nothing came since.
  const again = b.open();
  await again.B.synced;
  b.page.runTimers(1000);
  b.page.runIntervals(15000);
  again.unmount();
  await b.settle();
  assert.equal(b.idb.boardPuts, 2, 'a catch-up with nothing in it is nothing to save');
});

test("going to the background, closing or leaving the board saves at once what changed since the last save, and nothing when nothing did", async () => {
  const ways = {
    hidden: (b) => { b.page.win.document.hidden = true; b.page.fire(b.page.win.document, 'visibilitychange'); },
    // `window` as the page's scripts name it, which the vm gives as its global, not page.win.
    pagehide: (b) => b.page.fire(vm.runInContext('window', b.page.win), 'pagehide'),
    unmount: (b) => b.view.unmount(),
  };
  for (const [name, leave] of Object.entries(ways)) {
    const quiet = await savedBoard();
    leave(quiet);
    await quiet.settle();
    assert.equal(quiet.idb.boardPuts, 1, `${name} with nothing owed saves nothing`);
    quiet.view.unmount();

    const b = await savedBoard();
    await b.change();
    leave(b);
    await b.settle();
    assert.deepEqual([b.idb.boardPuts, b.saved().board.version], [2, 2], `${name} saves what is owed`);
    b.view.unmount();
  }
});

test("a tab whose copy is older than the stored one leaves it, and copyVersion with it", async () => {
  const b = await savedBoard();
  const newer = { ...b.saved(), board: { ...b.saved().board, version: 9 } };
  const put = (copy) => b.page.win.BoardUI.saveBoard(`${SAVED_SITE}/`, copy, null);
  await put(newer);
  b.storage.set('site:board-a:copyVersion', JSON.stringify({ shape: '1', version: 9 }));
  await b.change();
  b.page.runIntervals(15000);
  await b.settle();
  assert.equal(b.saved().board.version, 9);
  assert.equal(JSON.parse(b.storage.get('site:board-a:copyVersion')).version, 9);

  // A copy of another shape is no copy to this page, whatever its number.
  await put({ ...newer, shape: '0' });
  await b.change();
  b.page.runIntervals(15000);
  await b.settle();
  assert.deepEqual([b.saved().shape, b.saved().board.version], ['1', 3]);
  b.view.unmount();
});

test("an answer asked before a whole board landed is dropped and asked again, and one that crosses a patch keeps the patch's thread and notes", async () => {
  const said = (text) => ({ ts: '2026-10-30T09:01:00.000Z', who: 'claude', text });
  const v1 = { ...boardOf([workCard('A1')]), version: 'v1' };
  /** @type {any} */
  const b = boardOnDom({ board: v1, threads: { 'w/A1': [said('Old')] }, notes: { 'w/A1': '# Old' } });
  const fetchAll = b.page.win.fetch;
  // Each sync answer as the server had it when asked, held until it is let go.
  const held = [];
  const run = (notes) => ({ notes, told: [], logs: 0, live: true });
  const withRuns = (answer, runs) => ({ ...answer, json: async () => ({ ...await answer.json(), runs: { 'w/A1': runs } }) });
  b.page.win.fetch = async (url, opts) => {
    const answer = await fetchAll(url, opts);
    if (String(url).includes('since=v1')) return withRuns(answer, { r1: run('New') });
    if (!String(url).includes('/api/sync')) return answer;
    await new Promise((resolve) => held.push(resolve));
    return String(url).includes('cards=done') ? answer : withRuns(answer, { r1: run('Old'), r2: run('Other') });
  };
  const { state } = b.view.B;
  await drain(() => held.length === 1, 'the open answer is asked for');
  b.view.B.fillBoard({ whole: true });
  held[0]();
  await drain(() => held.length === 2, 'it is asked for again');
  assert.equal(state.threadCache.has('w/A1'), false, 'the first answer was dropped');

  b.server.held = { v1 };
  b.server.heldThreads = { v1: { 'w/A1': [said('Old')] } };
  b.server.heldNotes = { v1: { 'w/A1': '# Old' } };
  await b.change({ board: { ...v1, generatedAt: '2026-10-30T10:00:01.000Z', version: 'v2' }, threads: { 'w/A1': [said('New')] }, notes: { 'w/A1': '# New' } });
  held[1]();
  await drain(() => held.length === 3, "the Done cards' answer is asked for next");
  held[2]();
  await b.view.B.synced;
  assert.deepEqual([state.threadCache.get('w/A1').map((m) => m.text), state.notesCache.get('w/A1'), [...state.owes]], [['New'], '# New', []]);
  const runs = Object.entries(state.kept.runs.get('w/A1'));
  assert.deepEqual(runs.map(([id, { notes }]) => [id, notes]), [['r1', 'New'], ['r2', 'Other']], 'a patch brings only the runs that changed, over the answer’s');
  b.view.unmount();
});

test("a question opened before its context and options came shows it is loading, with nothing to send, and draws whole once they are here", async () => {
  const q = rowQuestion('q1', 'item:w/A1', { context: 'The page has room.', suggested: { option: 'A', reason: 'It fits' } });
  const whole = { ...boardOf([workCard('A1', { questions: { topic: 'item:w/A1', open: 1, answered: 0 } })]), owner: [q], ownerTopics: [{ id: 'item:w/A1', card: 'w/A1', questions: ['q1'], open: 1, resolved: 0 }] };
  /** @type {any} */
  const b = boardOnDom({ board: firstBoard(whole), threads: { 'w/A1': [] } });
  b.server.board = whole;
  const fetchAll = b.page.win.fetch;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  b.page.win.fetch = async (url, opts) => {
    if (String(url).includes('/api/sync')) await held;
    return fetchAll(url, opts);
  };
  await b.settle();
  assert.equal(b.view.B.openQuestionsSheet('q1'), true);
  const card = () => b.root.querySelector('#questionsSheet section.q');
  assert.match(card().textContent, /Question q1\?\s*Loading…/);
  assert.equal(b.root.querySelector('#questionsSheet #send').disabled, true, 'its suggested pick waits too');
  release();
  await b.view.B.synced;
  assert.match(card().textContent, /The page has room\./);
  assert.equal(card().querySelectorAll('input[type="radio"]').length, 2);
  assert.equal(b.root.querySelector('#questionsSheet #send').disabled, false);
  b.view.unmount();
});

test("a patch carries the lines added to a card's thread since the page's number: the open card draws them with the board, a closed card opens with them, and nothing asks for a thread", async () => {
  const v1 = { ...boardOf([workCard('A1', { lane: 'progress' }), workCard('A2')]), version: 'v1' };
  const v2 = { ...v1, generatedAt: '2026-10-30T10:00:01.000Z', version: 'v2' };
  const said = (n, text) => ({ ts: `2026-10-30T09:0${n}:00.000Z`, who: 'claude', text });
  const before = { 'w/A1': [said(1, 'One')], 'w/A2': [said(1, 'Uno')] };
  const b = boardOnDom({ open: ['w/A1'], board: v1, threads: before });
  b.server.held = { v1 };
  b.server.heldThreads = { v1: before };
  await drain(() => b.view.B.state.threadCache.size === 2, 'the whole board loads both threads');
  const threadGets = () => b.gets.filter((p) => p.endsWith('/api/thread')).length;
  const loaded = threadGets();
  const shown = (key) => b.root.querySelector(`[data-thread="${key}"] .msgs`).textContent;
  await b.change({ board: v2, threads: { 'w/A1': [said(1, 'One'), said(2, 'Two')], 'w/A2': [said(1, 'Uno'), said(2, 'Dos')] } });
  assert.deepEqual([b.patched, b.view.B.state.board.version], [['v1'], 'v2']);
  assert.match(shown('w/A1'), /One[\s\S]*Two/);
  const card = b.root.querySelector('details.item[data-key="w/A2"]');
  card.open = true;
  b.page.fire(b.root, 'toggle', { target: card });
  await b.settle();
  assert.match(shown('w/A2'), /Uno[\s\S]*Dos/);
  assert.equal(threadGets(), loaded, 'no thread was fetched after the first load');
  b.view.unmount();
});

// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md: only a whole board's load fetches the open threads beside it.
test("an open card's thread that answers before its whole board waits for that board to land, so a Created ticket line and the ticket badge draw together", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const site ='https://mac.ts.net/board-a';
  const item = (ticket) => ({ key: 'hub/T-2', id: 'T-2', ref: ticket || 'T-2', ticket: ticket ? { id: ticket } : null, lane: 'todo', title: 'Two', kind: 'work' });
  const boardOf = (version, ticket) => ({ title: 'A', version, generatedAt: `2026-11-12T23:3${version}:00.000Z`, items: [item(ticket)], files: [], needs: [], answers: [], owner: [], ownerTopics: [] });
  const made = [{ ts: '2026-11-12T23:34:09.229Z', who: 'claude', kind: 'hub', line: 'ticket-made', mark: 'Created ticket', words: 'Created ticket', card: 'hub/T-2', text: 'Created ticket #631', link: '#selectedCard=hub%2FT-2' }];
  const answer = (body) => ({ ok: true, status: 200, json: async () => body });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let threadAnswered = false;
  page.win.fetch = async (url) => {
    if (url.includes('/api/thread')) { threadAnswered = true; return answer(made); }
    await held;
    return answer(boardOf(2, '#631'));
  };
  const view = page.win.BoardView.create(new page.El(), site);
  view.B.state.openItems.add('hub/T-2');
  view.mount();
  const loading = drain(() => view.B.state.board?.version === 2, 'the board lands');
  await drain(() => threadAnswered, 'the thread answered');
  await new Promise((resolve) => setImmediate(resolve));
  assert.notDeepEqual(view.B.state.threadCache.get('hub/T-2'), made, 'the line waits for its board');
  release();
  await loading;
  assert.deepEqual([view.B.state.board.items[0].ref, view.B.state.threadCache.get('hub/T-2')], ['#631', made]);
  view.unmount();
});

test("where IndexedDB refuses or is missing, the board view loads the whole board and paints nothing until it lands", async () => {
  for (const indexedDB of [memoryIndexedDB({ broken: true }), undefined]) {
    const page = fakePage(memoryStorage().localStorage);
    if (indexedDB) page.win.indexedDB = indexedDB;
    const asked = [];
    page.win.fetch = async (url) => { asked.push(url); return new Promise(() => {}); };
    const root = new page.El();
    const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a');
    view.mount();
    await drain(() => asked.length > 0, 'the load asked');
    assert.deepEqual([root.dataset.board, asked.filter((u) => u.includes('/api/board'))], [undefined, ['https://mac.ts.net/board-a/api/board?first=1']]);
    view.unmount();
  }
});

test("two boards' stores never share a key: the old shared keys move to the first board opened, a New task draft among them, and a card's old draft keeps its key", () => {
  const { storage, localStorage } = memoryStorage([['draft:ask', JSON.stringify('old draft')], ['lanes', JSON.stringify({ done: true })], ['draft:w/A1', JSON.stringify('a reply')]]);
  const page = fakePage(localStorage);
  const open = (route) => {
    const root = new page.El();
    const view = page.win.BoardView.create(root, `https://mac.ts.net/${route}`);
    view.mount();
    return { root, view, store: view.B.store };
  };
  const a = open('board-a');
  const b = open('board-b');
  assert.deepEqual([a.store.get('draft:ask'), JSON.parse(JSON.stringify(a.store.get('lanes')))], ['old draft', { done: true }]);
  assert.deepEqual([b.store.get('draft:ask', null), b.store.get('lanes', null)], [null, null]);

  for (const { view, store } of [a, b]) { store.set('lanes', {}); view.unmount(); }

  const keys = [...storage.keys()].filter((k) => k !== 'draft:w/A1');
  const of = (route) => keys.filter((k) => k.startsWith(`site:${route}:`));
  assert.deepEqual(keys.filter((k) => !of('board-a').includes(k) && !of('board-b').includes(k)), []);
  assert.deepEqual([of('board-a').length > 0, of('board-b').length > 0], [true, true]);
  assert.deepEqual([a.store.get('draft:w/A1'), b.store.get('draft:w/A1')], ['a reply', 'a reply']);
});

test("the page header's logo toggles the sidebar at every width: from 900px it collapses and restores the rail, which this device remembers, and the rail's own logo hides it; narrower, it opens and closes the drawer; it shows no count, and its label says what waits on the other sites", () => {
  const { storage, localStorage } = memoryStorage();
  const handlers = [];
  const classes = (set = new Set()) => ({ set, add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on = !set.has(c)) => { if (on) set.add(c); else set.delete(c); return on; } });
  const el = () => ({ classList: classes(), attrs: {}, kids: [], innerHTML: '', scrollTop: 0, addEventListener() {}, querySelectorAll: () => [],
    setAttribute(k, v) { this.attrs[k] = v; }, querySelector(sel) { return this.kids.find((k) => k.className === sel.slice(1)) || null; },
    append(k) { this.kids.push(k); }, closest: () => null });
  const aside = Object.assign(el(), { style: { setProperty() {} } });
  const list = { classList: classes(), scrollTop: 0, scrollHeight: 1200 };
  const update = { innerHTML: '', replaceWith() {} };
  aside.querySelector = (sel) => sel === '.sb-scroll' ? list : sel === '.sb-update' ? update : null;
  const scrim = el();
  const logo = el();
  const html = el();
  const wide = { matches: true, addEventListener() {} };
  const win = { localStorage, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, addEventListener() {}, navigator: { userAgent: 'Mac' }, URL,
    matchMedia: (q) => (q === '(min-width: 900px)' ? wide : { matches: false }),
    fetch: () => new Promise(() => {}),
    document: { documentElement: html, hidden: false, getElementById: (id) => ({ sidebar: aside, sidebarScrim: scrim })[id] || null,
      querySelectorAll: (sel) => (sel === '.top a.hub' ? [logo] : []), createElement: () => Object.assign(el(), { className: '', textContent: '' }),
      addEventListener: (type, fn) => handlers.push({ type, fn }) } };
  win.window = win;
  vm.createContext(win);
  for (const file of ['ui-progress-bar.js', 'ui-icon-text.js', 'ui-page-header.js', 'ui-sidebar.js', 'popup.js', 'sidebar.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), win);
  win.BoardUI.changes = { of: () => null, watch() {} };
  const data = { sites: [{ route: 'a', title: 'A', board: true, count: 1 }, { route: 'b', title: 'B', board: true, count: 2 }, { route: 'learn', title: 'Learn', board: false, count: 0 }] };
  const sidebar = win.Sidebar.mount({ here: 'a', data, poll: false });
  assert.equal(list.scrollTop, 0);
  const tap = (target) => { for (const h of handlers.filter((x) => x.type === 'click')) h.fn({ target: { closest: (sel) => (sel === target ? (sel === '.top a.hub' ? logo : {}) : null) }, preventDefault() {} }); };
  const state = () => ({ collapsed: html.classList.contains('sb-collapsed'), stored: storage.get('hub:sidebarCollapsed') ?? null, drawer: aside.classList.contains('open') });

  assert.deepEqual(state(), { collapsed: false, stored: null, drawer: false });
  assert.equal(logo.kids.length, 0);
  assert.equal(logo.attrs['aria-label'], 'Boards, idle, 2 action needed on other boards');
  sidebar.setUpdate('ready');
  assert.equal(logo.attrs['aria-label'], 'Boards, idle, new version ready, 2 action needed on other boards');
  sidebar.setUpdate(null);
  assert.equal(logo.attrs['aria-label'], 'Boards, idle, 2 action needed on other boards');
  // The row names the hub's version once it differs from the one the page booted on, and says New version while it is the same.
  sidebar.setData({ ...data, version: '0.5.0' });
  sidebar.setUpdate('ready');
  assert.match(update.innerHTML, /sb-title">New version</);
  sidebar.setData({ ...data, version: '0.5.1' });
  assert.match(update.innerHTML, /sb-title">v0\.5\.1</);
  sidebar.setUpdate(null);
  tap('[data-sidebar-close]');
  assert.deepEqual(state(), { collapsed: true, stored: '1', drawer: false });
  tap('.top a.hub');
  assert.deepEqual(state(), { collapsed: false, stored: '0', drawer: false });
  handlers.find((h) => h.type === 'sidebar-collapse').fn();
  assert.deepEqual(state(), { collapsed: true, stored: '1', drawer: false }, "a drag past the rail's minimum, let go, collapses it as the logo does");
  wide.matches = false;
  list.scrollTop = 150;
  tap('.top a.hub');
  assert.deepEqual(state(), { collapsed: true, stored: '1', drawer: true });
  assert.equal(list.scrollTop, 0);
  list.scrollTop = 420;
  sidebar.setData(data);
  assert.equal(list.scrollTop, 420);
  tap('.top a.hub');
  assert.deepEqual(state(), { collapsed: true, stored: '1', drawer: false });
  tap('.top a.hub');
  tap('[data-sidebar-close]');
  assert.deepEqual(state(), { collapsed: true, stored: '1', drawer: false });

  html.classList.set.clear();
  win.Sidebar.mount({ here: 'a', data, poll: false });
  assert.equal(html.classList.contains('sb-collapsed'), true);
});

// boot: runs app.html's head script, which asks for the stream and the first board, before the shell's scripts, then
// boot() as what happens while those load.
const BOOT_SCRIPT = /<script>\n([\s\S]*?)<\/script>/.exec(fs.readFileSync(new URL('./public/app.html', import.meta.url), 'utf8'))[1];
/** @param {string} path @param {any} [options] */
async function shellPage(path, { fetch, sidebarData = { sites: [{ route: 'shop', title: 'The Shop', board: true, icon: '' }, { route: 'other', title: 'Other', board: true, icon: '' }] },
  EventSource, reload, storage = memoryStorage(), realBoards = false, width = 390, indexedDB = null, boot = null } = {}) {
  const page = fakePage(storage.localStorage);
  const { win } = page;
  if (indexedDB) win.indexedDB = indexedDB;
  // One media query object per query, so a test can fire the shell's own 'change' after moving innerWidth.
  win.innerWidth = width;
  const media = new Map();
  win.matchMedia = (query) => {
    if (!media.has(query)) media.set(query, Object.defineProperty(new page.Target(), 'matches', { get: () => query === '(min-width: 900px)' && win.innerWidth >= 900 }));
    return media.get(query);
  };
  const resize = (w) => { win.innerWidth = w; page.fire(win.matchMedia('(min-width: 900px)'), 'change'); };
  const doc = win.document;
  if (fetch) win.fetch = fetch;
  if (EventSource) win.EventSource = EventSource;
  const { Element } = miniDom(page.Target, doc);
  doc.head = new Element('head');
  Object.defineProperty(Element.prototype, 'className', { get() { return this.getAttribute('class') || ''; }, set(value) { this.setAttribute('class', value); } });
  Object.defineProperty(Element.prototype, 'href', { get() { return new URL(this.getAttribute('href'), win.location.href).href; } });
  doc.body.innerHTML = '<aside id="sidebar" class="sidebar"></aside><div id="sidebarScrim"></div><script id="sidebarData" type="application/json"></script>';
  doc.getElementById = (id) => doc.body.querySelector(`#${id}`);
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  doc.getElementById('sidebarData').textContent = JSON.stringify(sidebarData);
  const scrim = doc.getElementById('sidebarScrim');
  scrim.after = (root) => doc.body.insertBefore(root, scrim.nextSibling);
  // The browser's history, the last entry the one shown. As in a browser, a push and a hash set on the location each add one.
  const entries = [{ href: `https://mac.ts.net${path}`, state: null }];
  const locate = (url) => {
    const to = new URL(url, win.location.href);
    const { hash } = to;
    Object.defineProperty(to, 'hash', { get: () => hash, set(next) { history.pushState(null,'', `#${next.replace(/^#/, '')}`); page.fire(win, 'hashchange'); } });
    win.location = to;
    if (reload) win.location.reload = reload;
  };
  /** @type {any} */
  const history = {
    get length() { return entries.length; },
    get state() { return entries.at(-1).state; },
    replaceState(state, _, url) { locate(url || win.location.href); entries[entries.length - 1] = { href: win.location.href, state }; },
    pushState(state, _, url) { entries.push(entries.at(-1)); this.replaceState(state, '', url); },
  };
  win.history = history;
  locate(entries[0].href);
  win.scrollTo = () => {};
  win.addEventListener = win.addEventListener.bind(win);
  win.removeEventListener = win.removeEventListener.bind(win);
  win.HashChangeEvent = class { constructor(type) { this.type = type; } };
  win.dispatchEvent = (e) => page.fire(win, e.type, e);
  win.top = win;
  if (boot) { vm.runInContext(BOOT_SCRIPT, win); await boot(page); }
  // The page's recorder needs a real browser (jank.test.mjs); jank holds the events the next beat takes.
  const jank = [];
  win.Jank = { start() {}, take: () => jank.splice(0), giveBack: (list) => jank.unshift(...list) };
  vm.runInContext(fs.readFileSync(new URL('./public/shell.js', import.meta.url), 'utf8'), win);
  let boardUnmounts = 0;
  if (!realBoards) win.BoardView.create = () => ({ B: { state: {} }, mount() {}, unmount() { boardUnmounts++; } });
  await win.AppShell.start();
  const tap = (a) => page.fire(doc, 'click', { target: a, button: 0 });
  return { page, win, doc, jank, tap, resize, selected: () => doc.querySelectorAll('.sb-row[aria-current="page"]').map((a) => a.getAttribute('href')),
    entries: () => entries, boardUnmounts: () => boardUnmounts };
}

// docs/adr/2026-12-30-1900-the-app-makes-no-browser-history.md
test('no move in the app adds a history entry: a board, the Hub page, a framed page, its back arrow, a card\'s link, a row of a list and a refused move each leave the one entry at the URL shown, where a reload lands', async () => {
  const board = boardOf([workCard('A1'), workCard('A2')]);
  board.orchestratorWaits = [{ key: 'w/A2', ref: 'A2', title: 'Work A2', kind: 'calls', since: new Date(NOW - 60000).toISOString(), tone: 'red' }];
  // The Hub page's own answers never come: only its place in the history counts here.
  const fetch = (url) => (String(url).startsWith('/_hub/') ? new Promise(() => {})
    : Promise.resolve({ ok: true, status: 200, json: async () => structuredClone(new URL(url, 'https://mac.ts.net/').pathname.endsWith('/api/board') ? board : []) }));
  /** @type {any} */
  const s = await shellPage('/shop/', { fetch, realBoards: true });
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  const link = (href, cls) => {
    const a = s.doc.createElement('a');
    a.setAttribute('href', href);
    if (cls) a.setAttribute('class', cls);
    return s.doc.body.appendChild(a);
  };
  const follow = async (href, cls) => { s.tap(link(href, cls)); await settle(); };
  const at = () => [s.win.history.length, s.win.location.href.replace('https://mac.ts.net', '')];
  const open = (key) => Boolean(s.doc.querySelector(`.view-board details.item[data-key="${key}"]`)?.hasAttribute('open'));

  s.tap(s.doc.querySelector('.sb-row[href="/other/"]'));
  await settle();
  assert.deepEqual(at(), [1, '/other/'], 'another board');
  await follow('/_hub/');
  assert.deepEqual(at(), [1, '/_hub/'], 'the Hub page');
  await follow('/learn/lesson.html?from=push');
  assert.deepEqual([at(), Boolean(s.doc.querySelector('.view-frame'))], [[1, '/learn/lesson.html'], true], 'a framed page, whose URL drops the mark of a push');
  await follow('/shop/', 'back');
  assert.deepEqual([at(), Boolean(s.doc.querySelector('.view-board'))], [[1, '/shop/'], true], 'a back arrow follows its link');

  const root = s.doc.querySelector('.view-board');
  await follow('#selectedCard=w%2FA1');
  assert.deepEqual([at(), s.doc.querySelector('.view-board') === root, open('w/A1')], [[1, '/shop/#selectedCard=w%2FA1'], true, true], "a card's link on its own board");
  const waits = root.querySelector('#waitsSheet');
  s.page.fire(root.querySelector('#boardMenu'), 'click', { target: Object.assign(s.doc.createElement('button'), { closest: (sel) => (sel.includes('data-waits') ? {} : null) }) });
  s.page.fire(waits, 'click', { target: waits.querySelector('[data-wait-open="w/A2"]') });
  await settle();
  assert.deepEqual([at(), open('w/A2')], [[1, '/shop/#selectedCard=w%2FA2'], true], 'a row of the Waits list');

  s.win.BoardDialogs.confirm = async () => false;
  root.appendChild(s.doc.createElement('form')).setAttribute('data-dirty', '');
  await follow('/other/');
  assert.deepEqual([at(), s.doc.querySelector('.view-board') === root], [[1, '/shop/#selectedCard=w%2FA2'], true], 'a move the owner refuses, to keep an unsaved edit');

  /** @type {any} */
  const reloaded = await shellPage(at()[1], { fetch, realBoards: true });
  await settle();
  assert.deepEqual([reloaded.win.location.pathname + reloaded.win.location.hash, reloaded.doc.querySelector('details.item[data-key="w/A2"]').hasAttribute('open')], ['/shop/#selectedCard=w%2FA2', true]);
});

test("under a board's open Settings, a link to a card opens the card and leaves Settings open, with no history entry", async () => {
  const fetch = async (url) => ({ ok: true, status: 200, json: async () => structuredClone(new URL(url, 'https://mac.ts.net/').pathname.endsWith('/api/board') ? boardOf([workCard('A1')]) : []) });
  /** @type {any} */
  const s = await shellPage('/shop/settings.html', { fetch, realBoards: true });
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  const a = s.doc.createElement('a');
  a.setAttribute('href', '#selectedCard=w%2FA1');
  s.doc.querySelector('.view-settings').appendChild(a);
  s.tap(a);
  await settle();
  assert.deepEqual([s.entries().length, s.win.location.pathname, s.doc.querySelector('#boardSettingsModal').open, s.doc.querySelector('details.item[data-key="w/A1"]').hasAttribute('open')],
    [1, '/shop/settings.html', true, true]);
});

test("the browser's scroll restore stays on, and is off only for the reload an update triggers, until that page is left", async () => {
  const { win, doc, page } = await shellPage('/shop/');
  assert.notEqual(win.history.scrollRestoration, 'manual');
  win.AppShell.codeSeen('boot');
  win.AppShell.codeSeen('new');
  page.fire(doc.getElementById('sidebar'), 'click', { target: doc.querySelector('[data-app-reload]') });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(win.history.scrollRestoration, 'manual');
  page.fire(win, 'pagehide');
  assert.equal(win.history.scrollRestoration, 'auto');
});

test('a tap, key or scroll tells the hub the owner is here: at once while away, which drops the moon on this page, then at most once a minute', async () => {
  const beats = [];
  let statusPaints = 0;
  const sites = [{ route: 'shop', title: 'The Shop', board: true, icon: '' }];
  const { page, win } = await shellPage('/shop/', {
    sidebarData: { sites, away: true },
    fetch: (url, opts) => { if (url === '/_hub/presence') { beats.push(opts.method); return Promise.resolve({ ok: true }); } return new Promise(() => {}); },
  });
  win.BoardView.create = () => ({ B: { state: {}, renderStatus: () => statusPaints++ }, mount() {}, unmount() {} });
  win.AppShell.open('/other/'); win.AppShell.open('/shop/');
  const painted = statusPaints;
  page.fire(win, 'pointerdown');
  assert.deepEqual(beats, ['POST']);
  assert.equal(statusPaints, painted + 1);
  for (const type of ['keydown', 'scroll', 'pointerdown']) page.fire(win, type);
  assert.deepEqual(beats, ['POST']);
});

// [The page records its jumps, slow taps and freezes](../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md)
test("a beat carries the page's jank, and one that fails leaves it for the next", async () => {
  const bodies = [];
  const answers = [() => Promise.reject(new Error('offline')), () => Promise.resolve({ ok: true })];
  const { page, win, jank } = await shellPage('/shop/', {
    fetch: (url, opts) => { if (url !== '/_hub/presence') return new Promise(() => {}); bodies.push(JSON.parse(opts.body)); return answers.shift()(); },
  });
  jank.push({ kind: 'jump' });
  page.fire(win, 'pointerdown');
  await new Promise((resolve) => setImmediate(resolve));
  page.fire(win, 'pointerdown');
  assert.deepEqual(bodies, [{ route: 'shop', jank: [{ kind: 'jump' }] }, { route: 'shop', jank: [{ kind: 'jump' }] }]);
  assert.equal(jank.length, 0);
});

test('while a text field is focused the page is typing, and only the + button is disabled', async () => {
  const { page, doc } = await shellPage('/shop/');
  const html = doc.documentElement;
  const field = { matches: (sel) => sel.includes('textarea') };
  page.fire(doc, 'focusin', { target: field });
  assert.equal(html.classList.contains('typing'), true);
  page.fire(doc, 'focusout', { target: field });
  assert.equal(html.classList.contains('typing'), false);
  // A radio or a button never starts it.
  page.fire(doc, 'focusin', { target: { matches: () => false } });
  assert.equal(html.classList.contains('typing'), false);
});

test('the shell uses the inline or fetched boot code, adopts the first live code for cached or unversioned data, and keeps its update row across sidebar events', async () => {
  for (const boot of ['inline', 'fetched', 'cached', 'unversioned']) {
    const storage = memoryStorage([['hub:sidebar', JSON.stringify({ code: 'stored', sites: [] })]]);
    const data = { code: 'boot', sites: [] };
    const sources = [];
    class EventSource {
      static CLOSED = 2;
      constructor() { this.readyState = 1; this.listeners = new Map(); sources.push(this); }
      addEventListener(type, fn) { this.listeners.set(type, fn); }
      close() { this.readyState = EventSource.CLOSED; }
    }
    let reloads = 0;
    const { win, doc, page } = await shellPage('/_hub/', {
      sidebarData: boot === 'inline' ? data : boot === 'unversioned' ? { sites: [] } : null,
      fetch: (url) => url === '/_hub/sidebar.json'
        ? boot === 'cached' ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, json: async () => data })
        : new Promise(() => {}),
      EventSource, storage, reload: () => reloads++,
    });
    const region = doc.querySelector('.sb-update');
    const logo = doc.querySelector('.view-hub .top a.hub');
    logo.focus();
    win.AppShell.codeSeen('');
    win.AppShell.codeSeen(null);
    const first = boot === 'inline' || boot === 'fetched' ? 'boot' : 'first live';
    sources[0].listeners.get('sidebar')({ data: JSON.stringify({ code: first, sites: [] }) });
    assert.equal(region.innerHTML, '', boot);
    win.fetch = async () => new Response(JSON.stringify({ version: 'new' }), { headers: { 'x-hub-code': 'new' } });
    let paints = 0;
    const { BoardView, HubKit } = /** @type {any} */ (win);
    const live = BoardView.page(doc.createElement('div'), '/_hub', (B) => HubKit.live(B, { answers: HubKit.answers(B, {
      url: '/_hub/api/hub', shown: () => null,
      paint(data) { assert.equal(data.version, 'new'); assert.ok(region.querySelector('[data-app-reload]')); paints++; },
    }) }));
    live.mount();
    await drain(() => paints, 'the header code check before paint');
    live.unmount();
    const button = region.querySelector('[data-app-reload]');
    assert.ok(button, boot);
    assert.equal(doc.activeElement, logo);
    assert.equal(logo.getAttribute('aria-label'), 'Boards, idle, new version ready');
    sources[0].listeners.get('sidebar')({ data: JSON.stringify({ code: 'newer', sites: [] }) });
    win.AppShell.codeSeen(first);
    assert.equal(doc.querySelector('.sb-update'), region);
    assert.equal(region.querySelector('[data-app-reload]'), button);
    assert.equal(reloads, 0);
    page.fire(doc.getElementById('sidebar'), 'click', { target: button });
    assert.deepEqual([region.querySelector('.sb-go').textContent, region.querySelector('[data-app-reload]').getAttribute('aria-busy')], ['Reload', 'true']);
    assert.ok(region.querySelector('[data-app-reload]').disabled);
    page.runTimers(0);
    assert.equal(reloads, 1);
  }
});

test("the hub stream's hub event has a shown hub page read again, and a board page asks for nothing on it", async () => {
  for (const { path, asks } of [{ path: '/_hub/', asks: ['/_hub/api/hub', '/_hub/api/settings'] }, { path: '/shop/', asks: [] }]) {
    const sources = [];
    class EventSource {
      static CLOSED = 2;
      constructor() { this.readyState = 1; this.listeners = new Map(); sources.push(this); }
      addEventListener(type, fn) { this.listeners.set(type, fn); }
      close() { this.readyState = EventSource.CLOSED; }
    }
    const asked = [];
    const { win } = /** @type {any} */ (await shellPage(path, /** @type {any} */ ({ EventSource, realBoards: true, fetch: async (url) => { asked.push(url); throw new Error('offline'); } })));
    await hubSettle();
    asked.length = 0;
    sources[0].listeners.get('hub')({ data: '{}' });
    await hubSettle();
    assert.deepEqual(asked.map((u) => new URL(u, 'https://mac.ts.net/').pathname).filter((p) => p !== '/_hub/devices').sort(), asks, path);
    if (path === '/_hub/') {
      win.AppShell.open('/shop/');
      await hubSettle();
      asked.length = 0;
      sources[0].listeners.get('hub')({ data: '{}' });
      await hubSettle();
      assert.deepEqual(asked, [], 'a hub page left reads nothing');
    }
  }
});

// The hub's stream, which the test opens, drops and sends on by hand.
class HandSource {
  static CLOSED = 2;
  constructor() { this.readyState = 0; this.fns = new Map(); }
  addEventListener(type, fn) { if (!this.fns.has(type)) this.fns.set(type, new Set()); this.fns.get(type).add(fn); }
  removeEventListener(type, fn) { this.fns.get(type)?.delete(fn); }
  emit(type, data) {
    this.readyState = type === 'error' ? 0 : 1;
    for (const fn of this.fns.get(type) || []) fn({ type, data: JSON.stringify(data) });
  }
  close() { this.readyState = HandSource.CLOSED; }
}

// A page of /shop/ or /_hub/, booted as app.html does it. asked: the stream's and the first view's reads, in order, and
// atOnce those the head script itself made. The board has one task, titled as retitle says, and /_hub/api/hub is offline.
// With hold, the reads stay unanswered until release(). before(page) runs while the shell's scripts load.
/** @param {{path?: string, hold?: boolean, before?: (page: any) => any}} [options] */
async function bootedPage({ path = '/shop/', hold = false, before = () => {} } = {}) {
  let title = 'Before';
  let version = 1;
  let release = () => {};
  const held = hold ? new Promise((resolve) => { release = () => resolve(undefined); }) : null;
  const asked = [];
  const sources = [];
  class EventSource extends HandSource { constructor(url) { super(); sources.push(this); asked.push(url); } }
  const shop = () => ({ ...boardOf([workCard('A1', { title })]), version });
  const fetch = async (url) => {
    const u = new URL(url, 'https://mac.ts.net/');
    if (u.pathname === '/_hub/api/hub') { asked.push(u.pathname); await held; throw new Error('offline'); }
    if (u.pathname !== '/shop/api/board' && u.pathname !== '/shop/api/sync') return new Promise(() => {});
    if (u.pathname === '/shop/api/board') asked.push(u.pathname);
    const body = structuredClone(u.pathname === '/shop/api/board' ? shop() : syncOf(shop(), u.searchParams.get('cards')));
    await held;
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const page = {
    asked, release, sources, stream: () => sources.at(-1),
    retitle: (to) => { title = to; version++; },
    // The hub page's answers are also read in the background beside a board (shell.js background), so each counts its own.
    reads: () => asked.filter((u) => u === (path === '/_hub/' ? '/_hub/api/hub' : '/shop/api/board')).length,
    shows: (words) => Boolean(page.shell?.doc.querySelector('.view-board #lanes')?.textContent.includes(words)),
  };
  page.shell = await shellPage(path, { fetch, EventSource, realBoards: true, boot: (dom) => {
    page.atOnce = [...asked];
    dom.runTimers(0);
    return before(page);
  } });
  return page;
}

test("the page asks for the hub's stream before the first board, and one that opens first brings no second request; after a drop it asks once more", async () => {
  for (const when of ['before the shell runs', 'with the board still out']) {
    const late = when !== 'before the shell runs';
    const page = await bootedPage({ hold: late, before: (p) => { if (!late) p.stream().emit('open'); } });
    // A browser connects the stream a task after it is made, so the board is asked for a task later.
    assert.deepEqual([page.atOnce, page.asked.slice(0, 2)], [['/_hub/stream'], ['/_hub/stream', '/shop/api/board']], when);
    if (late) { page.stream().emit('open'); page.release(); }
    await drain(() => page.shows('Before'), when);
    await hubSettle();
    assert.equal(page.reads(), 1, when);

    page.retitle('After');
    page.stream().emit('error');
    page.stream().emit('open');
    await drain(() => page.shows('After'), 'a stream that reconnects asks again');
    assert.equal(page.reads(), 2, when);
  }
});

test('a change made after the board answered and before the stream opened shows by itself, however late the shell runs', async () => {
  for (const shell of ['has run', 'is still loading']) {
    const loading = shell === 'is still loading';
    const page = await bootedPage({ before: async (p) => {
      if (!loading) return;
      await hubSettle();
      p.retitle('After');
      p.stream().emit('open');
    } });
    if (!loading) {
      await drain(() => page.shows('Before'), 'the board draws with no stream');
      page.retitle('After');
      page.stream().emit('open');
    }
    await drain(() => page.shows('After'), `the shell ${shell}: the stream opening asks once more`);
    await hubSettle();
    assert.equal(page.reads(), 2, shell);
  }
});

test('a change heard while the first board is still out is kept, and brings one more load once that one ends', async () => {
  for (const shell of ['has run', 'is still loading']) {
    const hear = (p) => {
      p.retitle('After');
      p.stream().emit('open');
      for (let i = 0; i < 3; i++) p.stream().emit('change', { route: 'shop' });
    };
    const page = await bootedPage({ hold: true, before: (p) => { if (shell === 'is still loading') hear(p); } });
    if (shell === 'has run') hear(page);
    await hubSettle();
    assert.equal(page.reads(), 1, `the shell ${shell}: none beside the one that is out`);
    page.release();
    await drain(() => page.shows('After'), `the shell ${shell}: the change shows`);
    await hubSettle();
    assert.equal(page.reads(), 2, shell);
  }
});

test('a stream that never opens leaves the page loading as before, and one that gave up is asked for again', async () => {
  const page = await bootedPage({ before: (p) => { p.stream().readyState = HandSource.CLOSED; for (const fn of p.stream().fns.get('error')) fn({ type: 'error' }); } });
  await drain(() => page.shows('Before'), 'the board draws');
  assert.equal(page.sources.length, 2);
  await hubSettle();
  assert.equal(page.reads(), 1);
});

test('a page back from the back-forward cache, its stream closed as it left, asks once more as its new stream opens', async () => {
  const page = await bootedPage({ before: (p) => p.stream().emit('open') });
  await drain(() => page.shows('Before'), 'the board draws');
  page.retitle('After');
  page.shell.page.fire(page.shell.win, 'pagehide', { persisted: true });
  page.shell.page.fire(page.shell.win, 'pageshow', { persisted: true });
  assert.equal(page.sources.length, 2);
  page.stream().emit('open');
  await drain(() => page.shows('After'), 'the new stream opening asks once more');
});

test("the hub page's stream is asked for first too: a change heard while its first read is out brings one more, and one that only opens none", async () => {
  const read = '/_hub/api/hub';
  const open = await bootedPage({ path: '/_hub/', before: (p) => p.stream().emit('open') });
  await hubSettle();
  assert.deepEqual(open.asked, ['/_hub/stream', read]);

  const heard = await bootedPage({ path: '/_hub/', hold: true, before: (p) => { p.stream().emit('open'); p.stream().emit('hub', {}); } });
  await hubSettle();
  assert.equal(heard.reads(), 1);
  heard.release();
  await drain(() => heard.reads() === 2, 'the change heard brings one more read');
});

test('a page app.html asked no stream for, such as in a frame with no shell around it, asks once more as its stream opens', async () => {
  const sources = [];
  class EventSource extends HandSource { constructor() { super(); sources.push(this); } }
  const asked = [];
  await shellPage('/_hub/', { EventSource, fetch: async (url) => { asked.push(url); throw new Error('offline'); } });
  await hubSettle();
  const reads = () => asked.filter((u) => u === '/_hub/api/hub').length;
  assert.equal(reads(), 1);
  sources[0].emit('open');
  await drain(() => reads() === 2, 'the stream followed the load');
});

test('a reload forgets the saved shell and waits for the worker reply or one second, keeping the URL and dirty-view guard', async () => {
  for (const responds of [true, false]) {
    let reloads = 0;
    const { win, doc, page } = await shellPage('/shop/#selectedCard=w%2FA1', { reload: () => reloads++ });
    let reply;
    let closed = 0;
    const sent = [];
    win.MessageChannel = class {
      constructor() {
        const port1 = this.port1 = { close: () => closed++ };
        this.port2 = { close: () => closed++, postMessage: (data) => port1.onmessage?.({ data }) };
      }
    };
    win.navigator.serviceWorker = { controller: { postMessage: (data, [port]) => { sent.push({ ...data }); reply = port; } } };
    const dirty = doc.createElement('form');
    dirty.setAttribute('data-dirty', '');
    doc.querySelector('.view-board').appendChild(dirty);
    assert.ok(page.fire(win, 'beforeunload').defaultPrevented);
    win.AppShell.codeSeen('boot');
    win.AppShell.codeSeen('new');
    const region = doc.querySelector('.sb-update');
    page.fire(doc.getElementById('sidebar'), 'click', { target: region.querySelector('[data-app-reload]') });
    assert.deepEqual(sent, [{ forget: 'shell' }]);
    assert.ok(region.querySelector('[data-app-reload]').disabled);
    assert.deepEqual([region.querySelector('.sb-go').textContent, region.querySelector('[data-app-reload]').getAttribute('aria-busy')], ['Reload', 'true']);
    page.runTimers(999);
    assert.equal(reloads, 0);
    if (responds) reply.postMessage({ forgot: true }); else page.runTimers(1000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reloads, 0);
    assert.equal(closed, 2);
    page.runTimers(0);
    page.runTimers(1000);
    assert.equal(reloads, 1);
    assert.equal(win.location.pathname + win.location.hash, '/shop/#selectedCard=w%2FA1');
  }
});

test('an open shell shows new hub code before the next Hub paint and reloads only on a tap', async (t) => {
  const dir = web;
  const streams = new Set();
  t.after(() => { for (const stream of streams) stream.close(); });
  write(path.join(dir, 'manifest.json'), { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const base = hub.base;
  // Resolves on the stream's first sidebar event.
  let heard;
  const received = new Promise((resolve) => { heard = resolve; });
  class EventSource {
    static CLOSED = 2;
    constructor(url) {
      this.readyState = 0;
      this.listeners = new Map();
      streams.add(this);
      const drop = () => {
        if (this.readyState === EventSource.CLOSED) return;
        this.readyState = EventSource.CLOSED;
        this.emit('error', {});
      };
      this.req = http.get(new URL(url, base), (res) => {
        this.res = res;
        this.readyState = 1;
        this.emit('open', {});
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk.replace(/\r\n/g, '\n');
          for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
            const block = buffer.slice(0, i);
            buffer = buffer.slice(i + 2);
            const type = /^event: ?(.+)$/m.exec(block)?.[1];
            const data = /^data: ?(.+)$/m.exec(block)?.[1];
            if (type === 'sidebar') heard();
            if (type && data) this.emit(type, { data });
          }
        });
        res.on('error', drop);
        res.on('close', drop);
      });
      this.req.on('error', drop);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) { for (const fn of this.listeners.get(type) || []) fn(event); }
    close() { this.readyState = EventSource.CLOSED; this.req.destroy(); this.res?.destroy(); streams.delete(this); }
  }
  const sidebar = await fetch(`${base}/_hub/sidebar.json`);
  const sidebarData = await sidebar.json();
  assert.ok(sidebarData.code);
  assert.match(sidebarData.version, /^\d+\.\d+\.\d+/);
  assert.equal(sidebar.headers.get('x-hub-code'), sidebarData.code);
  // The sidebar carries no npm update state, and the hub has no upgrade route.
  assert.equal('upgrade' in sidebarData, false);
  assert.equal((await fetch(`${base}/_hub/upgrade`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
  const html = await (await fetch(`${base}/_hub/`)).text();
  assert.match(html, /<div class="sb-update" role="status"><\/div>/);
  let reloads = 0;
  const { win, doc, page } = await shellPage('/_hub/', {
    fetch: (url, opts) => fetch(new URL(url, base), opts), sidebarData, EventSource, reload: () => reloads++,
  });
  const status = doc.querySelector('.hub-status');
  const logo = doc.querySelector('.view-hub .top a.hub');
  const region = doc.querySelector('.sb-update');
  // Each Hub paint: whether the update region offered its Reload as it painted. nextPaint() resolves on the next one.
  let paints = [];
  let painted = () => {};
  const nextPaint = () => new Promise((resolve) => { painted = resolve; });
  const innerHTML = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(status), 'innerHTML');
  Object.defineProperty(status, 'innerHTML', {
    get() { return innerHTML.get.call(this); },
    set(value) { paints.push(Boolean(doc.querySelector('.sb-update [data-app-reload]'))); innerHTML.set.call(this, value); painted(); },
  });
  while (!status.innerHTML) await nextPaint();
  await received;
  assert.equal(region.innerHTML, '');
  assert.equal(doc.querySelector('[data-app-reload]'), null);
  assert.equal(logo.getAttribute('aria-label'), 'Boards, idle');
  const file = path.join(dir, 'hub-code.json');
  const code = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...code, hash: `${code.hash}-new` }));
  paints = [];
  const repainted = nextPaint();
  page.fire(doc.querySelector('.view-hub #refresh'), 'click');
  await repainted;
  assert.ok(paints.every(Boolean));
  assert.equal(doc.querySelector('.sb-update'), region);
  assert.equal(region.getAttribute('role'), 'status');
  assert.equal(region.querySelector('.sb-title').textContent, 'New version');
  assert.equal(region.querySelector('.sb-go').textContent, 'Reload');
  assert.ok(doc.documentElement.classList.contains('sb-update'));
  assert.equal(logo.getAttribute('aria-label'), 'Boards, idle, new version ready');
  assert.equal(reloads, 0);
  const button = region.querySelector('[data-app-reload]');
  win.AppShell.codeSeen(sidebarData.code);
  win.AppShell.codeSeen('a later hash');
  assert.equal(region.querySelector('[data-app-reload]'), button);
  page.fire(doc.getElementById('sidebar'), 'click', { target: button });
  assert.deepEqual([region.querySelector('.sb-go').textContent, region.querySelector('[data-app-reload]').getAttribute('aria-busy')], ['Reload', 'true']);
  assert.ok(region.querySelector('[data-app-reload]').disabled);
  assert.equal(reloads, 0);
  page.fire(doc.getElementById('sidebar'), 'click', { target: region.querySelector('[data-app-reload]') });
  page.runTimers(0);
  assert.equal(reloads, 1);
});

test('the Hub row stays selected on old Settings URLs, hub sections, the old Polling page and a return from a board', async () => {
  for (const path of ['/_hub/', '/_hub/settings', '/_hub/settings#rules', '/_hub/settings/polling?w=09%3A00']) {
    const { win, doc, selected, tap } = await shellPage(path);
    assert.deepEqual(selected(), ['/_hub/'], path);
    assert.equal(doc.querySelector('.sb-row[href="/_hub/settings"]'), null);
    assert.equal(doc.querySelector('#settingsLink'), null);
    win.AppShell.open('/_hub/#notifications');
    assert.deepEqual(selected(), ['/_hub/']);
    win.AppShell.open('/_hub/settings/polling?w=18%3A00');
    assert.deepEqual(selected(), ['/_hub/']);
    win.AppShell.open('/shop/');
    assert.deepEqual(selected(), ['/shop/']);
    tap(doc.querySelector('.sb-utility a[href="/_hub/"]'));
    assert.deepEqual(selected(), ['/_hub/']);
  }
});

test('modal page locking holds at every width, by CSS alone: a fitted sheet never writes the page scroll', () => {
  const css = boardCss;
  const phoneMedia = /@media\s*\(max-width:\s*899px\)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g;
  const lock = /html:has\(dialog:modal\)\s*\{\s*overflow:\s*hidden;\s*\}/g;
  assert.equal(css.match(lock)?.length, 1);
  assert.equal((css.match(phoneMedia) || []).join('\n').match(lock), null);

  const page = fakePage(memoryStorage().localStorage);
  const { win } = page;
  const { Element } = miniDom(page.Target, win.document);
  const sheet = win.document.body.appendChild(new Element('dialog'));
  const global = vm.runInContext('window', win);
  const scrolls = [];
  win.scrollTo = (x, y) => { scrolls.push(y); win.scrollY = y; };
  for (const width of [1280, 390]) {
    win.innerWidth = width;
    win.scrollY = 120;
    win.BoardUI.openSheet(sheet);
    win.scrollY = 469;
    page.fire(global, 'scroll');
    sheet.close();
  }
  assert.deepEqual(scrolls, []);
});

test('ask and New board sheets follow the phone keyboard and release viewport listeners on close', () => {
  const page = fakePage(memoryStorage().localStorage);
  const { win } = page;
  const doc = win.document;
  const { Element } = miniDom(page.Target, doc);
  const nativeClose = Element.prototype.close;
  Element.prototype.close = function () { nativeClose.call(this); page.fire(this, 'close'); };
  doc.body.innerHTML = '<aside id="sidebar" class="sidebar"></aside><div id="sidebarScrim"></div>';
  doc.getElementById = (id) => doc.body.querySelector(`#${id}`);
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  win.matchMedia = (query) => Object.assign(new page.Target(), { matches: query === '(prefers-reduced-motion: reduce)' });
  win.Sidebar.mount({ data: { sites: [], repos: [], starting: [] } });
  const aside = doc.getElementById('sidebar');
  const root = doc.body.appendChild(new Element('div'));
  root.innerHTML = win.BoardView.markup({ title: 'A' });
  const view = win.BoardView.create(root, 'https://mac.ts.net/board-a');
  view.mount();
  const vv = win.visualViewport;
  const global = vm.runInContext('window', win);
  const scrolls = [];
  win.scrollTo = (x, y) => { scrolls.push(y); win.scrollY = y; };
  for (const kind of ['board', 'ask']) {
    for (let i = 0; i < 2; i++) {
      const baseline = [page.listenerCount(vv), page.listenerCount(global)];
      vv.height = 844; vv.offsetTop = 0;
      win.scrollY = 120;
      scrolls.length = 0;
      if (kind === 'ask') page.fire(root.querySelector('#compose'), 'click');
      else page.fire(aside, 'click', { target: aside.querySelector('[data-new-board]') });
      const sheet = kind === 'ask' ? root.querySelector('#sheet') : doc.getElementById('newBoardSheet');
      const values = new Map();
      sheet.style.setProperty = (k, v) => values.set(k, v);
      vv.height = 500;
      page.fire(vv, 'resize');
      // The keyboard up, the sheet takes the view's own box, so nothing in it is lifted.
      assert.deepEqual([...values], [['--kb', '0px'], ['--view-top', '0px'], ['--view-height', '500px']]);
      for (const name of ['kb', 'resized', 'keyboard-sheet']) assert.equal(sheet.classList.contains(name), true, name);
      vv.offsetTop = 20;
      page.fire(vv, 'scroll');
      assert.deepEqual([...values], [['--kb', '0px'], ['--view-top', '20px'], ['--view-height', '500px']]);
      vv.height = 844; vv.offsetTop = 0;
      page.fire(vv, 'resize');
      for (const name of ['kb', 'resized']) assert.equal(sheet.classList.contains(name), false, name);
      // A hardware keyboard's bar is no keyboard: the sheet keeps its place and the content over its typed-in box is lifted.
      sheet.querySelector('textarea, input').focus();
      vv.height = 789;
      page.fire(vv, 'resize');
      assert.equal(values.get('--kb'), '55px');
      assert.equal(sheet.classList.contains('kb'), true);
      assert.equal(sheet.classList.contains('resized'), false);
      // The file picker's return sends no viewport resize, so the window's focus measures the sheet again.
      vv.height = 500;
      page.fire(global, 'focus');
      assert.equal(sheet.classList.contains('resized'), true);
      vv.height = 844;
      page.fire(global, 'focus');
      assert.equal(sheet.classList.contains('resized'), false);
      assert.equal(values.get('--kb'), '0px');
      // Turning the phone resizes the visual viewport; nothing listens on the window's resize or scroll.
      values.clear();
      page.fire(global, 'resize');
      win.scrollY = 469;
      page.fire(global, 'scroll');
      assert.equal(values.size, 0);
      assert.deepEqual(scrolls, []);
      sheet.close();
      values.clear();
      page.fire(vv, 'resize'); page.fire(vv, 'scroll');
      win.scrollY = 300;
      page.fire(global, 'scroll');
      assert.equal(values.size, 0);
      assert.deepEqual(scrolls, []);
      // Opening and closing a sheet adds no listener of its own.
      assert.deepEqual([page.listenerCount(vv), page.listenerCount(global)], baseline);
    }
  }
  page.fire(root.querySelector('#compose'), 'click');
  const values = new Map();
  root.querySelector('#sheet').style.setProperty = (k, v) => values.set(k, v);
  // As the shell does with a view it leaves (shell.js): unmounted, its root off the page.
  view.unmount();
  root.remove();
  values.clear();
  page.fire(vv, 'resize'); page.fire(vv, 'scroll');
  assert.equal(values.size, 0);
});

// drafts: the hub's (draft-server.mjs), which pages standing for the owner's devices share.
function repoPage(wide = true, drafts = draftServer()) {
  const page = fakePage(memoryStorage().localStorage);
  const { win } = page;
  serveDrafts(win, drafts);
  const doc = win.document;
  const { Element } = miniDom(page.Target, doc);
  const nativeClose = Element.prototype.close;
  Element.prototype.close = function () { nativeClose.call(this); page.fire(this, 'close'); };
  doc.body.innerHTML = '<aside id="sidebar" class="sidebar"></aside><div id="sidebarScrim"></div>';
  doc.getElementById = (id) => doc.body.querySelector(`#${id}`);
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  doc.querySelectorAll = (sel) => doc.body.querySelectorAll(sel);
  // Wide or not, motion is reduced, so a sheet closes at once.
  win.matchMedia = (q) => Object.assign(new page.Target(), { matches: q === '(prefers-reduced-motion: reduce)' || wide });
  return { ...page, doc, Element };
}
const tick = () => new Promise(setImmediate);
const repoList = [{ github: 'owner/project', private: true, pushedAt: '2026-10-31T12:00:00Z', description: 'The project', clone: '/clone/.repos/owner/project', cloned: false, shared: [] },
  { github: 'org/tools', private: false, pushedAt: '2026-10-01T12:00:00Z', description: 'Tools', clone: '/clone/.repos/org/tools', cloned: true, shared: [{ route: 'tools', title: 'Tools board' }] }];
const repoResponse = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });

test('New board chooses a searchable repo before board details, defaults its branch, posts JSON, and a failed start opens a sheet that retries or dismisses it on rail and drawer', async () => {
  for (const wide of [true, false]) {
    const page = repoPage(wide);
    const { win, doc } = page;
    let data = { sites: [], starting: [] };
    let refusal = 'That board route already exists.';
    let finish;
    let hubKey = false;
    let retryRefusal = 'Couldn’t stop its earlier session: no such job';
    const posted = [], keyPosts = [];
    win.fetch = async (url, options = {}) => {
      if (url === '/_hub/sidebar.json') return repoResponse(data);
      if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList });
      if (url.startsWith('/_hub/branches')) return repoResponse({ defaultBranch: 'trunk', branches: ['trunk', 'release/next'] });
      if (url === '/_hub/api/linear') return repoResponse(hubKey ? { set: true, workspace: 'Acme', url_key: 'acme', teams: [{ key: 'ENG', name: 'Engineering' }], projects: [{ team: 'ENG', id: 'p1', name: 'Existing' }] } : { set: false });
      if (url === '/_hub/api/settings') return repoResponse({ linear: { set: false, title: 'No key', sub: 'Make a personal API key in Linear, then paste it here.', summary: 'No key' } });
      if (url === '/_hub/settings/linear') { keyPosts.push(String(options.body)); hubKey = true; return repoResponse({ linear: { set: true, title: 'Acme workspace', sub: 'Key ••••••••', summary: 'Key set · Acme workspace' } }); }
      posted.push([url, options.method, options.body && JSON.parse(options.body), options.headers?.['content-type']]);
      if (options.method === 'DELETE') { data = { ...data, starting: [] }; return repoResponse({}); }
      if (url.endsWith('/retry')) {
        if (retryRefusal) return { ok: false, status: 400, json: async () => ({ error: retryRefusal }) };
        data = { ...data, starting: [{ route: 'backend-audit', title: 'Backend audit', repo: repoList[0].clone, step: 'cloning', stepAt: new Date(NOW).toISOString(), askedAt: new Date(NOW).toISOString(), failed: false }] };
        return repoResponse({ route: 'backend-audit' });
      }
      if (refusal) return { ok: false, json: async () => ({ error: refusal }) };
      return new Promise((resolve) => { finish = () => { data = { ...data, starting: [{ route: 'backend-audit', title: 'Backend audit', repo: repoList[0].clone, step: 'cloning', stepAt: new Date(NOW).toISOString(), failed: false }] }; resolve(repoResponse({ route: 'backend-audit' })); }; });
    };
    const sidebar = win.Sidebar.mount({ data });
    const aside = doc.getElementById('sidebar');
    const tapNew = () => page.fire(aside, 'click', { target: aside.querySelector('[data-new-board]') });
    tapNew();
    await tick();
    let sheet = doc.getElementById('newBoardSheet');
    const click = (sel) => page.fire(sheet.querySelector('form'), 'click', { target: sheet.querySelector(sel) });
    assert.equal(sheet.open, true);
    assert.equal(sheet.querySelector('[name="name"]'), null);
    assert.match(sheet.textContent, /Newest push first/);
    assert.match(sheet.querySelector('[data-repo="owner/project"]').textContent, /Private.*Pushed.*Not cloned/);
    assert.match(sheet.querySelector('[data-repo="org/tools"]').textContent, /Public.*✓ Cloned · shared with Tools board/);
    assert.match(sheet.textContent, /Step 1 of 2 · Choose a source.*Source.*No source yet: pick a repo, a remote or a folder\..*Your repos.*Folders on this Mac/s);
    const search = sheet.querySelector('[name="source"]');
    search.value = 'org/';
    page.fire(sheet.querySelector('form'), 'input', { target: search });
    assert.equal(sheet.querySelectorAll('[data-repo]').length, 1);
    search.value = '';
    page.fire(sheet.querySelector('form'), 'input', { target: search });
    click('[data-cancel-new]');
    assert.equal(doc.getElementById('newBoardSheet'), null);
    tapNew();
    await tick();
    sheet = doc.getElementById('newBoardSheet');
    const nextButton = sheet.querySelector('[data-nb-next]');
    assert.deepEqual([nextButton.hidden, nextButton.disabled, sheet.querySelector('[data-nb-reason]').textContent], [false, true, 'Choose a repo, a remote or a folder to continue.'], 'a disabled Next says why');
    click('[data-repo="owner/project"]');
    assert.equal(sheet.querySelector('[name="source"]').value, 'owner/project', 'a tapped suggestion fills the field');
    assert.equal(sheet.querySelector('[data-source-line]').textContent, 'owner/projectGitHub repo · Private · not cloned yetBoard clones owner/project into the shared clone home.');
    assert.deepEqual([nextButton.disabled, sheet.querySelector('[data-nb-reason]').hidden], [false, true]);
    click('[data-nb-next]');
    await tick();
    const form = sheet.querySelector('form');
    const field = (name) => sheet.querySelector(`[name="${name}"]`);
    const start = sheet.querySelector('[type="submit"]');
    assert.equal(field('name').value, 'project');
    assert.equal(field('branch').value, 'trunk');
    assert.equal(start.disabled, true, 'Start is off while Description is empty');
    assert.match(sheet.textContent, /Clones to.*\/clone\/.repos\/owner\/project/);
    assert.match(sheet.textContent, /agents work in separate worktrees/);
    field('name').value = '';
    page.fire(form, 'input', { target: field('name') });
    assert.equal(start.disabled, true);
    assert.equal(sheet.querySelector('[data-nb-reason]').textContent, 'Name the board to start.');
    field('name').value = 'Backend audit';
    page.fire(form, 'input', { target: field('name') });
    assert.equal(start.disabled, true, 'Start waits for a Description');
    assert.equal(sheet.querySelector('[data-nb-reason]').textContent, 'Add a description to start.');
    assert.match(sheet.textContent, /Description/);
    assert.match(sheet.textContent, /Used by the hub for request routing/);
    assert.match(sheet.innerHTML, /name="purpose"[^>]* required=""/);
    field('purpose').value = 'Review changes';
    page.fire(form, 'input', { target: field('name') });
    page.fire(form, 'input', { target: field('purpose') });
    const control = sheet.querySelector('[data-board-tickets]');
    assert.match(sheet.textContent, /External ticketsEvery task is a board task, T-1, T-2…, whatever is picked\. External tickets gives each one a Linear or GitHub issue as well\. You can change it in Board settings\./);
    const pressed = () => control.querySelector('[aria-pressed="true"]').dataset.tkSource;
    assert.equal(pressed(), 'none');
    assert.match(control.textContent, /Every task is numbered T-1, T-2… on this board, with no ticket\. Its badge reads T-<n>\./);
    assert.equal(start.disabled, false);
    page.fire(control, 'click', { target: control.querySelector('[data-tk-source="linear"]') });
    await tick(); await tick();
    const keyModal = doc.getElementById('linearKeyModal');
    assert.equal(keyModal.open, true);
    assert.equal(sheet.open, true);
    assert.equal(pressed(), 'none');
    page.fire(keyModal.querySelector('.setting-content'), 'paste', { target: keyModal.querySelector('#linearKey'), clipboardData: { getData: () => 'lin_api_new' } });
    await tick(); await tick(); await tick();
    assert.deepEqual(keyPosts, ['key=lin_api_new']);
    assert.equal(doc.getElementById('linearKeyModal'), null);
    assert.equal(pressed(), 'linear');
    assert.deepEqual([control.querySelector('[data-tk="team"]').value, control.querySelector('[data-tk="project"]').value, control.querySelector('[data-tk="newName"]').value], ['ENG', '__new', 'Backend audit']);
    assert.equal(control.querySelector('[data-tk="workspaceText"]'), null);
    assert.equal(start.disabled, false);
    page.fire(control, 'click', { target: control.querySelector(`[data-tk-source="${wide ? 'none' : 'github'}"]`) });
    if (!wide) assert.match(control.textContent, /Issues in owner\/project/);
    field('branch').value = 'release/next';
    page.fire(form, 'change', { target: field('branch') });
    assert.equal(sheet.querySelector('[data-nb-model]'), null, 'New board asks no model: a new board starts on Hub default');
    page.fire(form, 'submit');
    await tick();
    assert.equal(sheet.querySelector('[role="alert"]').textContent, refusal);
    assert.equal(start.disabled, false);
    refusal = null;
    page.fire(form, 'submit');
    page.fire(form, 'submit');
    assert.deepEqual([start.textContent, start.disabled, start.getAttribute('aria-busy')], ['Start', true, 'true'], 'Start waits with its label kept behind the spinner');
    assert.equal(posted.length, 2);
    finish();
    await tick();
    assert.deepEqual(posted.at(-1), ['/_hub/new-board', 'POST', { name: 'Backend audit', github: 'owner/project', branch: 'release/next', purpose: 'Review changes', tickets: wide ? { source: 'none' } : { source: 'github' } }, 'application/json']);
    assert.equal(doc.getElementById('newBoardSheet'), null);
    assert.match(aside.querySelector('[data-starting="backend-audit"]').textContent, /Backend audit.*cloning \(0%\)$/);
    assert.equal(aside.querySelector('a[href="/backend-audit/"]'), null);
    assert.equal(aside.classList.contains('open'), !wide);
    const failed = { route: 'backend-audit', title: 'Backend audit', repo: repoList[0].clone, branch: 'release/next', tickets: { source: 'linear', team: 'ENG' }, askedAt: new Date(NOW).toISOString(), failed: true, error: 'claude --bg failed (1): Not logged in' };
    data = { ...data, starting: [failed] };
    win.Sidebar.mount({ data });
    const failedRow = () => aside.querySelector('[data-failed-start="backend-audit"]');
    assert.match(failedRow().textContent, /^\s*Backend audit\s*failed to start\s*$/);
    const openFailed = () => { page.fire(aside, 'click', { target: failedRow() }); return doc.getElementById('failedStartSheet'); };
    let failedSheet = openFailed();
    assert.equal(failedSheet.open, true);
    assert.equal(failedSheet.querySelector('h2').textContent, 'Backend audit failed to start');
    assert.match(failedSheet.textContent, /Not logged in.*Branch\s*release\/next.*External tickets\s*Linear · ENG/s);
    const tapSheet = (sel) => page.fire(failedSheet, 'click', { target: failedSheet.querySelector(sel) });
    tapSheet('[data-failed-retry]');
    const sheetButton = (sel) => failedSheet.querySelector(sel);
    assert.deepEqual([sheetButton('[data-failed-retry]').getAttribute('aria-busy'), sheetButton('[data-failed-retry]').disabled, sheetButton('[data-failed-dismiss]').disabled, sheetButton('[data-failed-dismiss]').getAttribute('aria-busy')],
      ['true', true, true, null], 'Retry waits and Dismiss is disabled');
    await tick();
    assert.deepEqual(posted.at(-1), ['/_hub/new-board/backend-audit/retry', 'POST', {}, 'application/json']);
    assert.equal(failedSheet.open, true);
    assert.equal(failedSheet.querySelector('.fs-refused').textContent, retryRefusal);
    assert.equal(failedSheet.querySelector('.fs-refused').hidden, false);
    assert.deepEqual([sheetButton('[data-failed-retry]').disabled, sheetButton('[data-failed-retry]').getAttribute('aria-busy'), sheetButton('[data-failed-dismiss]').disabled], [false, null, false]);
    retryRefusal = null;
    tapSheet('[data-failed-retry]');
    await tick();
    assert.equal(doc.getElementById('failedStartSheet'), null);
    assert.equal(failedRow(), null);
    assert.match(aside.querySelector('[data-starting="backend-audit"]').textContent, /Backend audit.*cloning \(0%\)$/, 'a retry starts on cloning');
    data = { ...data, starting: [failed] };
    win.Sidebar.mount({ data });
    failedSheet = openFailed();
    tapSheet('[data-failed-close]');
    assert.equal(doc.getElementById('failedStartSheet'), null);
    failedSheet = openFailed();
    tapSheet('[data-failed-dismiss]');
    await tick();
    assert.equal(posted.at(-1)[1], 'DELETE');
    assert.equal(posted.at(-1)[0], '/_hub/new-board/backend-audit');
    assert.equal(doc.getElementById('failedStartSheet'), null);
    assert.equal(aside.querySelector('[data-starting]'), null);
    sidebar.close();
  }
});

// The retry clock's looks over the next while, each short of a try's own time limit.
const windClock = async (page) => { for (let i = 0; i < 4; i++) { page.advance(5000); page.runTimers(5000); for (let n = 0; n < 4; n++) await tick(); } };

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test('a course resumed with no signal reads retrying on its row, its ✕ takes it back, it goes once back in reach without opening the course, and a refusal says why and stops', async () => {
  const page = /** @type {any} */ (repoPage());
  const { win, doc } = page;
  const course = { route: 'learn', title: 'Learn', board: false, icon: '', listen: 'asleep', sub: { stale: false, chips: null, status: { shape: 'dot', colour: 'grey', word: 'asleep' } } };
  let down = true, refusal = null;
  const posted = [], notices = [];
  win.fetch = async (url, options = {}) => {
    if (url !== '/_hub/resume-course') return repoResponse({ sites: [course], starting: [] });
    if (down) throw new TypeError('Failed to fetch');
    posted.push(JSON.parse(options.body));
    return refusal ? { ok: false, status: 409, json: async () => ({ error: refusal }) } : repoResponse({});
  };
  win.BoardDialogs.confirm = async () => true;
  win.BoardDialogs.notice = async (why) => { notices.push(why); };
  win.Sidebar.mount({ data: { sites: [course], starting: [] } });
  const aside = doc.getElementById('sidebar');
  const row = () => aside.querySelector('a.sb-row[href="/learn/"]');
  const back = () => aside.querySelector('[data-resume-back]');
  let opened = 0;
  aside.addEventListener('click', (e) => { if (e.target === row() && !row().hasAttribute('data-resume-course')) opened++; });
  const resume = async () => { page.fire(aside, 'click', { target: row() }); for (let i = 0; i < 5; i++) await tick(); };

  await resume();
  assert.match(row().textContent, /retrying…/);
  assert.equal(row().hasAttribute('data-resume-course'), false, 'a second tap asks nothing');
  page.fire(aside, 'click', { target: back() });
  await tick();
  assert.match(row().textContent, /asleep/);
  down = false;
  await windClock(page);
  assert.deepEqual(posted, [], 'taken back, it never goes');

  down = true;
  await resume();
  down = false;
  await windClock(page);
  await windClock(page);
  assert.deepEqual([posted, back(), opened], [[{ route: 'learn' }], null, 0]);

  refusal = 'Its session is already up.';
  await resume();
  await windClock(page);
  assert.deepEqual([posted.length, notices, back()], [2, [refusal], null]);
});

test("a failed start's Retry with no signal keeps its button marked, goes once back in reach, and its refusal reads in the sheet", async () => {
  const page = /** @type {any} */ (repoPage());
  const { win, doc } = page;
  const failed = { route: 'shop', title: 'Shop', repo: '/clone/shop', branch: 'main', askedAt: new Date(NOW).toISOString(), failed: true, error: 'no such ref' };
  let down = true, refusal = 'Its folder is in use.';
  const posted = [];
  win.fetch = async (url, options = {}) => {
    if (url === '/_hub/sidebar.json') return repoResponse({ sites: [], starting: [] });
    if (down) throw new TypeError('Failed to fetch');
    posted.push([options.method, url]);
    return refusal ? { ok: false, status: 400, json: async () => ({ error: refusal }) } : repoResponse({});
  };
  win.Sidebar.mount({ data: { sites: [], starting: [failed] } });
  const aside = doc.getElementById('sidebar');
  page.fire(aside, 'click', { target: aside.querySelector('[data-failed-start="shop"]') });
  const sheet = () => doc.getElementById('failedStartSheet');
  const retry = () => sheet().querySelector('[data-failed-retry]');
  page.fire(sheet(), 'click', { target: retry() });
  for (let i = 0; i < 5; i++) await tick();
  assert.ok(retry().classList.contains('retrying'));
  assert.equal(retry().getAttribute('title'), 'Not sent, retrying');
  assert.equal(sheet().querySelector('.fs-refused').hidden, true, 'no signal is no refusal');
  down = false;
  await windClock(page);
  await windClock(page);
  assert.deepEqual([posted, sheet().querySelector('.fs-refused').textContent, retry().classList.contains('retrying')], [[['POST', '/_hub/new-board/shop/retry']], refusal, false]);

  refusal = null;
  down = true;
  page.fire(sheet(), 'click', { target: sheet().querySelector('[data-failed-dismiss]') });
  await tick();
  down = false;
  await windClock(page);
  assert.deepEqual([posted.at(-1), posted.length, sheet()], [['DELETE', '/_hub/new-board/shop'], 2, null]);
});

test("this device's notifications turned on with no signal ask for permission in the tap, then finish by themselves once the hub answers", async () => {
  const page = /** @type {any} */ (repoPage());
  const { win, doc } = page;
  const sub = { toJSON: () => ({ endpoint: 'https://push.example/device' }) };
  let down = false, refusal = null, asked = 0;
  const posted = [];
  Object.assign(win, {
    PushManager: class {}, atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    Notification: { permission: 'default', requestPermission: () => { asked++; return Promise.resolve('granted'); } },
  });
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async () => sub } };
  win.navigator.serviceWorker = { getRegistration: async () => registration, register: async () => registration, ready: Promise.resolve(registration) };
  win.fetch = async (url, options = {}) => {
    if (down) throw new TypeError('Failed to fetch');
    posted.push([url, options.body && JSON.parse(options.body)]);
    if (refusal) return { ok: false, status: 400, json: async () => ({ error: refusal }) };
    return repoResponse(url === '/_hub/push/key' ? { key: 'AQID' } : { on: true });
  };
  doc.body.insertAdjacentHTML('beforeend', '<input type="checkbox" data-here>');
  const device = win.HubKit.device({ alive: () => true, atUnmount() {}, on() {} }, { paint() {} });
  await device.ready;
  posted.length = 0;
  down = true;
  const turned = device.turnOn({ at: '[data-here]' });
  assert.equal(asked, 1, 'within the tap itself, as iOS needs');
  for (let i = 0; i < 5; i++) await tick();
  const toggle = doc.querySelector('[data-here]');
  assert.deepEqual([toggle.checked, toggle.classList.contains('retrying'), device.busy()], [true, true, true]);
  down = false;
  await windClock(page);
  await windClock(page);
  await turned;
  assert.deepEqual(posted, [['/_hub/push/key', undefined], ['/_hub/push/subscribe', { endpoint: 'https://push.example/device', on: true }]]);
  assert.deepEqual([device.state().kind, toggle.classList.contains('retrying')], ['ready', false]);

  refusal = 'Not signed in.';
  await device.turnOn({ at: '[data-here]' });
  assert.deepEqual({ ...device.state() }, { kind: 'failed', why: refusal });
});

// docs/adr/2026-11-18-0600-new-starts-a-board-or-a-teach-course.md
test('New opens on Board, and its Course posts a name, what to learn and an optional source to the hub, showing the course starting at the end of Pages; a taken name stays in the sheet', async () => {
  const page = repoPage();
  const { win, doc } = page;
  let data = { sites: [{ route: 'learn', title: 'Learn', board: false, icon: '' }], starting: [] };
  let refusal = 'That name is taken: a board or page already has its route. Pick another name.';
  const posted = [];
  const hono = { github: 'honojs/hono', private: false, pushedAt: '', description: '', clone: '/clone/.repos/honojs/hono', cloned: false, shared: [], listed: false };
  win.fetch = async (url, options = {}) => {
    if (url === '/_hub/sidebar.json') return repoResponse(data);
    if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList, recent: { remotes: [], folders: [{ folder: '~/dev/shop', path: '/home/o/dev/shop', by: ['Shop'] }, { folder: '~/Documents/rust-book', path: '/home/o/Documents/rust-book', by: ['Rust'] }] } });
    if (url === '/_hub/repo?github=honojs%2Fhono') return repoResponse(hono);
    if (url === '/_hub/repo?github=acme%2Fgone') return { ok: false, json: async () => ({ error: "Not found, or you don't have access." }) };
    posted.push([url, options.method, JSON.parse(options.body), options.headers?.['content-type']]);
    if (refusal) return { ok: false, json: async () => ({ error: refusal }) };
    data ={ ...data, starting: [{ route: 'rust-ownership', title: 'Rust ownership', course: true, step: 'starting', stepAt: new Date().toISOString(), failed: false }] };
    return repoResponse({ route: 'rust-ownership' });
  };
  const sidebar = win.Sidebar.mount({ data });
  const aside = doc.getElementById('sidebar');
  assert.equal(aside.querySelector('[data-new-board]').textContent.trim(), 'New');
  page.fire(aside, 'click', { target: aside.querySelector('[data-new-board]') });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  const click = (sel) => page.fire(form, 'click', { target: sheet.querySelector(sel) });
  const pressed = () => sheet.querySelector('[data-nb-kind][aria-pressed="true"]').textContent;
  assert.equal(sheet.querySelector('h2').textContent, 'New');
  assert.equal(pressed(), 'Board');
  assert.match(sheet.textContent, /Newest push first/);
  assert.equal(sheet.querySelector('[data-source-list]').textContent.includes('~/dev/shop'), true, 'Board suggests a folder other boards use');
  click('[data-nb-kind="course"]');
  assert.equal(pressed(), 'Course');
  const start = sheet.querySelector('[type="submit"]');
  assert.deepEqual([start.hidden, start.disabled, sheet.querySelector('[data-nb-reason]').textContent], [false, true, 'Name the course to start.']);
  assert.match(sheet.textContent, /Name.*What do you want to learn\?.*Start runs \/teach and writes lesson 1\..*Learn from… Optional.*Lessons stay in the course’s pages folder/s);
  assert.doesNotMatch(sheet.textContent, /becomes the route/);
  assert.ok(sheet.querySelector('[data-repo="owner/project"]'), 'Course suggests the same repos');
  assert.match(sheet.querySelector('[data-source-list]').textContent, /~\/dev\/shopUsed by Shop.*~\/Documents\/rust-bookUsed by Rust/s, 'a course may read a board’s folder');
  const name = sheet.querySelector('[name="course-name"]');
  name.value = 'Rust ownership';
  page.fire(form, 'input', { target: name });
  assert.equal(sheet.querySelector('[data-course-route]').textContent, 'Opens at /rust-ownership/');
  assert.equal(start.disabled, true, 'Start waits for what to learn');
  const learn = sheet.querySelector('[name="learn"]');
  learn.value = ' Borrowing, from scratch ';
  page.fire(form, 'input', { target: learn });
  assert.equal(start.disabled, false);
  const source = (value) => { const input = sheet.querySelector('[name="source"]'); input.value = value; page.fire(form, 'input', { target: input }); };
  source('https://github.com/acme/gone');
  await tick();
  assert.equal(sheet.querySelector('[data-source-line]').textContent, "Can’t reach acme/gone: Not found, or you don't have access.");
  assert.deepEqual([start.disabled, sheet.querySelector('[data-nb-reason]').textContent], [true, 'Fix the source, or clear it, to start.']);
  source('');
  assert.equal(start.disabled, false, 'a course starts with no source');
  source('https://github.com/honojs/hono');
  await tick();
  assert.equal(sheet.querySelector('[data-source-line]').textContent, 'honojs/honoGitHub repo · Public · not in your list · not cloned yet/teach reads honojs/hono (cloned into the shared clone home to be read); lessons stay in the course’s pages folder.');
  assert.equal(start.disabled, false);
  click('[data-nb-kind="board"]');
  await tick();
  assert.match(sheet.textContent, /Newest push first/);
  click('[data-nb-kind="course"]');
  await tick();
  assert.deepEqual([sheet.querySelector('[name="course-name"]').value, sheet.querySelector('[name="learn"]').value, sheet.querySelector('[name="source"]').value], ['Rust ownership', ' Borrowing, from scratch ', 'https://github.com/honojs/hono'], 'the course draft survives a switch');
  page.fire(form, 'submit');
  await tick();
  assert.equal(sheet.querySelector('[role="alert"]').textContent, refusal);
  assert.equal(sheet.open, true);
  refusal = null;
  page.fire(form, 'submit');
  await tick(); await tick();
  assert.deepEqual(posted.at(-1), ['/_hub/new-course', 'POST', { name: 'Rust ownership', learn: 'Borrowing, from scratch', github: 'honojs/hono' }, 'application/json']);
  assert.equal(doc.getElementById('newBoardSheet'), null);
  const pages = aside.querySelector('.sb-pages');
  assert.match(pages.textContent, /Learn.*Rust ownership.*writing lesson 1$/s);
  sidebar.close();
});

test('the repo sheet names gh auth login when signed out, retries authentication and preserves edited details through Back', async () => {
  const page = repoPage();
  const { win, doc } = page;
  let signedIn = false;
  const urls = [];
  win.fetch = async (url) => {
    urls.push(url);
    return repoResponse(url.startsWith('/_hub/repos') ? { signedIn, repos: repoList } : { defaultBranch: 'main', branches: ['main'] });
  };
  win.BoardDialogs.repoSheet({ save: async () => {} });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  const click = (sel) => page.fire(form, 'click', { target: sheet.querySelector(sel) });
  assert.match(sheet.textContent, /GitHub isn’t connected.*gh auth login/);
  assert.match(sheet.querySelector('[data-source-list]').textContent, /Folders on this Mac.*Or type a folder’s path/, 'the signed-out sheet offers a folder on this Mac too');
  assert.equal(sheet.querySelector('[data-repo]'), null);
  signedIn = true;
  click('[data-check-auth]');
  await tick();
  assert.ok(urls.includes('/_hub/repos?fresh=1'));
  click('[data-repo="owner/project"]');
  click('[data-nb-next]');
  await tick();
  assert.match(sheet.textContent, /‹ BackStep 2 of 2 · Board details/);
  const name = sheet.querySelector('[name="name"]');
  name.value = 'Custom board';
  page.fire(form, 'input', { target: name });
  click('[data-back-repos]');
  await tick();
  assert.equal(sheet.querySelector('[name="source"]').value, 'owner/project', 'Back keeps the source');
  assert.equal(sheet.querySelector('[data-nb-next]').disabled, false);
  const source = sheet.querySelector('[name="source"]');
  source.value = 'org/tools';
  page.fire(form, 'input', { target: source });
  click('[data-nb-next]');
  await tick();
  assert.equal(sheet.querySelector('[name="name"]').value, 'Custom board');
  assert.match(sheet.textContent, /Shared with Tools board/);
  sheet.close();
});

test('pasted unlisted repos use the normal branch and save steps in New board', async () => {
  const page = repoPage();
  const { win, doc } = page;
  const urls = [], saved = [];
  const repo = { ...repoList[0], github: 'outside/project', listed: false, private: false };
  let finish;
  win.fetch = async (url) => {
    urls.push(url);
    if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList });
    if (url.startsWith('/_hub/repo?')) return new Promise((resolve) => { finish = () => resolve(repoResponse(repo)); });
    assert.equal(url, '/_hub/branches?github=outside%2Fproject');
    return repoResponse({ defaultBranch: 'canary', branches: ['canary', 'release'] });
  };
  win.BoardDialogs.repoSheet({ save: async (input) => saved.push(JSON.parse(JSON.stringify(input))) });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  assert.equal(sheet.querySelector('.nb-source > span').textContent, 'Source');
  const input = sheet.querySelector('[name="source"]');
  input.value = 'https://github.com/outside/project/tree/canary';
  page.fire(form, 'input', { target: input });
  assert.equal(sheet.querySelector('[data-source-line]').textContent, 'Checking the hub can reach outside/project…');
  assert.equal(sheet.querySelector('[data-nb-reason]').textContent, 'Checking the source…');
  finish();
  await tick();
  assert.equal(sheet.querySelector('[data-source-line]').textContent, `outside/projectGitHub repo · Public · not in your list · not cloned yetBoard clones outside/project into the shared clone home.`);
  page.fire(form, 'click', { target: sheet.querySelector('[data-nb-next]') });
  await tick();
  assert.equal(sheet.querySelector('[name="branch"]').value, 'canary');
  assert.equal(sheet.querySelector('[type="submit"]').disabled, true, 'Start waits for a Description');
  sheet.querySelector('[name="purpose"]').value = 'Outside work';
  page.fire(form, 'input', { target: sheet.querySelector('[name="purpose"]') });
  assert.equal(sheet.querySelector('[type="submit"]').disabled, false);
  page.fire(form, 'submit');
  await tick();
  assert.deepEqual(saved, [{ github: 'outside/project', branch: 'canary', name: 'project', purpose: 'Outside work', tickets: { source: 'none' } }]);
  assert.deepEqual(urls, ['/_hub/repos', '/_hub/repo?github=outside%2Fproject', '/_hub/branches?github=outside%2Fproject']);
  assert.equal(doc.getElementById('newBoardSheet'), null);
});

test('repo links pick listed repos with no lookup, check other hosts on the hub, and a failed lookup turns the field red with why', async () => {
  const page = repoPage();
  const { win, doc } = page;
  const urls = [];
  win.fetch = async (url) => {
    urls.push(url);
    if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList });
    return { ok: false, json: async () => ({ error: "Not found, or you don't have access." }) };
  };
  win.BoardDialogs.repoSheet({ save: async () => {} });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  const search = (value) => {
    const input = sheet.querySelector('[name="source"]');
    input.value = value;
    page.fire(form, 'input', { target: input });
  };
  const line = () => sheet.querySelector('[data-source-line]').textContent;
  for (const link of ['https://github.com/OWNER/project', 'https://github.com/owner/project.git', 'git@github.com:owner/project.git',
    'ssh://git@github.com/owner/project.git', 'https://github.com/owner/project/tree/main',
    'https://github.com/owner/project/pull/12', 'https://github.com/owner/project/blob/main/a?plain=1#L2']) {
    search(link);
    assert.equal(line(), 'owner/projectGitHub repo · Private · not cloned yetBoard clones owner/project into the shared clone home.', 'a link to a listed repo picks it with no lookup');
    assert.equal(sheet.querySelector('[data-nb-next]').disabled, false);
  }
  assert.deepEqual(urls, ['/_hub/repos']);
  for (const [link, name] of [['https://gitlab.com/o/r.git', 'gitlab.com/o/r'], ['git@bitbucket.org:o/r.git', 'bitbucket.org/o/r'], ['ssh://git@git.example.com:2222/o/r', 'git.example.com/o/r']]) {
    search(link);
    await tick();
    assert.equal(urls.at(-1), `/_hub/repo?remote=${encodeURIComponent(link)}`);
    assert.equal(sheet.querySelector('[data-source-line] [role="alert"]').textContent, `Can’t reach ${name}: Not found, or you don't have access.`);
    assert.ok(sheet.querySelector('[name="source"]').classList.contains('nb-bad'), 'the field goes red');
    assert.deepEqual([sheet.querySelector('[data-nb-next]').disabled, sheet.querySelector('[data-nb-reason]').textContent], [true, 'Fix the source to continue.']);
    assert.equal(sheet.querySelector('[data-repo]'), null);
  }
  urls.length = 1;
  search('https://github.com/outside/missing');
  await tick();
  assert.equal(line(), "Can’t reach outside/missing: Not found, or you don't have access.");
  search('https://github.com/justowner');
  assert.equal(line(), 'That link doesn’t name a repo. Use github.com/owner/name.');
  search('project');
  assert.ok(sheet.querySelector('[data-repo="owner/project"]'));
  assert.equal(sheet.querySelector('[name="source"]').classList.contains('nb-bad'), false);
  assert.deepEqual([sheet.querySelector('[data-nb-next]').disabled, line()], [true, ''], 'text that names no source yet filters the suggestions');
  sheet.close();
});

test('a pasted git link on another host picks its host-labelled row, lists branches through remote, starts with remote, and greys out GitHub issues', async () => {
  const page = repoPage();
  const { win, doc } = page;
  const urls = [], saved = [];
  const link = 'git@gitlab.com:acme/firmware.git';
  const repo = { remote: link, host: 'gitlab.com', name: 'gitlab.com/acme/firmware', github: '', pushedAt: '', defaultBranch: 'main', description: '', clone: '/clone/.repos/gitlab.com/acme/firmware', cloned: false, shared: [], listed: false };
  win.fetch = async (url) => {
    urls.push(url);
    if (url === '/_hub/repos') return repoResponse({ signedIn: false, repos: [] });
    if (url.startsWith('/_hub/repo?')) return repoResponse(repo);
    return repoResponse({ defaultBranch: 'main', branches: ['main', 'dev'] });
  };
  win.BoardDialogs.repoSheet({ save: async (input) => saved.push(JSON.parse(JSON.stringify(input))) });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  assert.match(sheet.textContent, /GitHub isn’t connected/);
  const input = sheet.querySelector('[name="source"]');
  input.value = link;
  page.fire(form, 'input', { target: input });
  await tick();
  assert.equal(sheet.querySelector('[data-source-line]').textContent, 'gitlab.com/acme/firmwareGit remote · gitlab.com · not in your list · not cloned yetBoard clones gitlab.com/acme/firmware into the shared clone home.');
  page.fire(form, 'click', { target: sheet.querySelector('[data-nb-next]') });
  await tick();
  assert.match(sheet.querySelector('.nb-selected').textContent, /gitlab\.com\/acme\/firmwaregitlab\.com.*\/clone\/\.repos\/gitlab\.com\/acme\/firmware/);
  assert.equal(sheet.querySelector('[name="name"]').value, 'firmware');
  const github = sheet.querySelector('[data-tk-source="github"]');
  assert.equal(github.getAttribute('aria-disabled'), 'true');
  page.fire(sheet.querySelector('[data-board-tickets]'), 'click', { target: github });
  assert.equal(sheet.querySelector('[data-tk-source="github"]').getAttribute('aria-pressed'), 'false');
  assert.match(sheet.querySelector('[data-board-tickets] [role="status"]').textContent, /GitHub issues need a repo on GitHub, and the repo chosen above isn’t on GitHub/);
  sheet.querySelector('[name="purpose"]').value = 'Firmware work';
  page.fire(form, 'input', { target: sheet.querySelector('[name="purpose"]') });
  page.fire(form, 'submit');
  await tick();
  assert.deepEqual(saved, [{ name: 'firmware', purpose: 'Firmware work', remote: link, branch: 'main', tickets: { source: 'none' } }]);
  assert.deepEqual(urls, ['/_hub/repos', `/_hub/repo?remote=${encodeURIComponent(link)}`, `/_hub/branches?remote=${encodeURIComponent(link)}`]);
});

// docs/adr/2026-11-18-0724-a-new-board-can-anchor-on-a-folder-on-this-mac.md
test('a path in the source field suggests folders as you type, shows what the hub found, holds Next for a non-repo until Make it a git repo, and starts with the folder', async () => {
  const page = repoPage();
  const { win, doc } = page;
  const urls = [], saved = [];
  const found = {
    '~/dev/shop': { folder: '~/dev/shop', path: '/home/o/dev/shop', git: true, github: 'acme/shop', branch: 'trunk', branches: ['trunk', 'alpha'] },
    '~/dev/diary': { folder: '~/dev/diary', path: '/home/o/dev/diary', git: true, branch: 'main', branches: ['main'] },
    '~/dev/poems': { folder: '~/dev/poems', path: '/home/o/dev/poems', git: false, branch: 'main', branches: ['main'] },
  };
  win.setTimeout = (fn) => { fn(); return 1; };
  win.fetch = async (url) => {
    urls.push(url);
    const q = new URL(url, 'https://test').searchParams;
    if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList });
    if (url.startsWith('/_hub/folders?')) return repoResponse({ folders: Object.keys(found).filter((f) => f.startsWith(q.get('q'))) });
    const at = found[q.get('path')];
    if (at) return repoResponse(at);
    return q.get('path') === '~' ? { ok: false, status: 400, json: async () => ({ error: 'That’s your whole home folder. Pick a folder inside it.' }) }
      : { ok: false, status: 404, json: async () => ({ error: 'No folder there.' }) };
  };
  win.BoardDialogs.repoSheet({ save: async (input, selected) => saved.push(JSON.parse(JSON.stringify([input, selected]))) });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  const click = (sel) => page.fire(form, 'click', { target: sheet.querySelector(sel) });
  const type = async (value) => {
    const input = sheet.querySelector('[name="source"]');
    input.value = value;
    page.fire(form, 'input', { target: input });
    await tick(); await tick();
  };
  const line = () => sheet.querySelector('[data-source-line]').textContent;
  const listed = () => sheet.querySelector('[data-source-list]').textContent;
  const next = sheet.querySelector('[data-nb-next]');
  assert.equal(sheet.querySelector('[data-nb-source]'), null, 'one field, no source tabs');
  await type('~/dev/');
  assert.deepEqual([...sheet.querySelectorAll('[data-source-pick]')].map((b) => b.dataset.sourcePick), ['~/dev/shop', '~/dev/diary', '~/dev/poems']);
  assert.match(listed(), /^Folders on this Mac/);
  assert.equal(urls.some((u) => u.startsWith('/_hub/folder?')), false, 'a path ending in a slash is still being typed');
  await type('~');
  assert.equal(line(), 'That’s your whole home folder. Pick a folder inside it.');
  assert.equal(next.disabled, true);
  await type('~/dev/nothing');
  assert.match(line(), /No folder there\. Keep typing, or tap a suggestion\./);
  await type('~/dev/d');
  page.fire(form, 'click', { target: sheet.querySelector('[data-source-pick="~/dev/diary"]') });
  await tick(); await tick();
  assert.equal(sheet.querySelector('[name="source"]').value, '~/dev/diary');
  assert.equal(line(), '~/dev/diaryFolder · Git repo · no remote · merges won’t pushBoard works in its own worktree of ~/dev/diary: no clone. Merges update the folder while it’s on the board’s branch.');
  assert.equal(next.disabled, false);
  await type('~/dev/poems');
  assert.match(line(), /^~\/dev\/poemsFolder · Not a git repoMake it a git repogit init, and commit what’s there as the first commit\. Applies when you tap Start\./);
  assert.deepEqual([next.disabled, sheet.querySelector('[data-nb-reason]').textContent], [true, 'Turn on Make it a git repo to continue.']);
  const toggle = sheet.querySelector('[name="git-init"]');
  toggle.checked = true;
  page.fire(form, 'change', { target: toggle });
  assert.equal(sheet.querySelector('[data-folder-line]').textContent, 'Will be a git repo · no remote · merges won’t push');
  assert.equal(next.disabled, false);
  click('[data-nb-next]');
  assert.match(sheet.querySelector('.nb-selected').textContent, /^~\/dev\/poemsWill be a git repo/);
  assert.equal(sheet.querySelector('[name="branch"]').disabled, true);
  assert.match(sheet.textContent, /A new repo starts on main\..*On this board, merges fast-forward main and never push\./s);
  assert.equal(sheet.querySelector('[name="name"]').value, 'poems');
  assert.equal(sheet.querySelector('[data-tk-source="github"]').getAttribute('aria-disabled'), 'true');
  sheet.querySelector('[name="purpose"]').value = 'Poems';
  page.fire(form, 'input', { target: sheet.querySelector('[name="purpose"]') });
  page.fire(form, 'submit');
  await tick();
  assert.deepEqual(saved, [[{ name: 'poems', purpose: 'Poems', folder: '/home/o/dev/poems', git_init: true, branch: 'main', tickets: { source: 'none' } }, { clone: '/home/o/dev/poems', cloned: true }]]);

  win.BoardDialogs.repoSheet({ save: async (input) => saved.push(JSON.parse(JSON.stringify(input))) });
  await tick();
  const again = doc.getElementById('newBoardSheet');
  const input = again.querySelector('[name="source"]');
  input.value = '~/dev/shop';
  page.fire(again.querySelector('form'), 'input', { target: input });
  await tick(); await tick();
  assert.equal(again.querySelector('[data-folder-line]').textContent, 'Git repo · github.com/acme/shop · trunk');
  page.fire(again.querySelector('form'), 'click', { target: again.querySelector('[data-nb-next]') });
  assert.deepEqual([...again.querySelectorAll('[name="branch"] option')].map((o) => o.value), ['trunk', 'alpha']);
  assert.match(again.textContent, /Read from the folder\. New agents branch from trunk\..*On this board, merges fast-forward trunk in this folder\./s);
  assert.notEqual(again.querySelector('[data-tk-source="github"]').getAttribute('aria-disabled'), 'true', 'a GitHub clone can file GitHub issues');
  page.fire(again.querySelector('form'), 'click', { target: again.querySelector('[data-back-repos]') });
  await tick(); await tick();
  assert.equal(again.querySelector('[name="source"]').value, '~/dev/shop', 'Back keeps the folder');
  page.fire(again.querySelector('form'), 'click', { target: again.querySelector('[data-nb-next]') });
  again.querySelector('[name="purpose"]').value = 'Shop';
  page.fire(again.querySelector('form'), 'input', { target: again.querySelector('[name="purpose"]') });
  page.fire(again.querySelector('form'), 'submit');
  await tick();
  assert.deepEqual(saved.at(-1), { name: 'shop', purpose: 'Shop', folder: '/home/o/dev/shop', branch: 'trunk', tickets: { source: 'none' } });
});

// docs/adr/2026-11-21-2300-new-board-and-new-course-share-one-source-field.md
test("a course's Learn from… reads a folder through read=1, a plain folder included, and posts its path; a missing folder holds Start until it is cleared", async () => {
  const page = repoPage();
  const { win, doc } = page;
  const urls = [], posted = [];
  win.setTimeout = (fn) => { fn(); return 1; };
  win.fetch = async (url) => {
    urls.push(url);
    const q = new URL(url, 'https://test').searchParams;
    if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList, recent: { remotes: [{ remote: 'git@git.acme.dev:infra/deploy.git', name: 'git.acme.dev/infra/deploy', by: ['Deploy'] }], folders: [] } });
    if (url.startsWith('/_hub/folders?')) return repoResponse({ folders: [] });
    if (q.get('path') === '~/Documents/rust-book') return repoResponse({ folder: '~/Documents/rust-book', path: '/home/o/Documents/rust-book', git: false });
    return { ok: false, status: 404, json: async () => ({ error: 'No folder there.' }) };
  };
  win.BoardDialogs.repoSheet({ save: async () => {}, course: async (input) => posted.push(JSON.parse(JSON.stringify(input))) });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  page.fire(form, 'click', { target: sheet.querySelector('[data-nb-kind="course"]') });
  assert.match(sheet.querySelector('[data-source-list]').textContent, /Other remotes.*git\.acme\.dev\/infra\/deployUsed by Deploy/s);
  for (const [name, value] of [['course-name', 'Rust book'], ['learn', 'Chapter 4']]) {
    sheet.querySelector(`[name="${name}"]`).value = value;
    page.fire(form, 'input', { target: sheet.querySelector(`[name="${name}"]`) });
  }
  const type = async (value) => {
    const input = sheet.querySelector('[name="source"]');
    input.value = value;
    page.fire(form, 'input', { target: input });
    await tick(); await tick();
  };
  const start = sheet.querySelector('[type="submit"]');
  await type('~/dev/rust-notes');
  assert.equal(urls.at(-1), '/_hub/folder?path=~%2Fdev%2Frust-notes&read=1');
  assert.match(sheet.querySelector('[data-source-line]').textContent, /No folder there/);
  assert.deepEqual([start.disabled, sheet.querySelector('[data-nb-reason]').textContent], [true, 'Fix the source, or clear it, to start.']);
  await type('~/Documents/rust-book');
  assert.equal(sheet.querySelector('[data-source-line]').textContent, '~/Documents/rust-bookFolder · plain folder/teach reads ~/Documents/rust-book; lessons are written to the course’s pages folder.');
  assert.equal(sheet.querySelector('[name="git-init"]'), null, 'a course never makes the folder a repo');
  assert.equal(start.disabled, false);
  page.fire(form, 'submit');
  await tick();
  assert.deepEqual(posted, [{ name: 'Rust book', learn: 'Chapter 4', folder: '/home/o/Documents/rust-book' }]);
});

test('bare repo lookups debounce, cancel when edited or closed, and ignore stale success and failure responses', async () => {
  const page = repoPage();
  const { win, doc } = page;
  const timers = new Map(), pending = new Map(), urls = [];
  let id = 0;
  // The lookups' timers, not the 1 s pause a draft saves after or the 15 s limit of its save.
  win.setTimeout = (fn, ms) => { if (ms !== 1000 && ms !== 15_000) timers.set(++id, { fn, ms }); return id; };
  win.clearTimeout = (id) => timers.delete(id);
  win.fetch = async (url) => {
    urls.push(url);
    if (url === '/_hub/repos') return repoResponse({ signedIn: true, repos: repoList });
    return new Promise((resolve) => pending.set(new URL(url, 'https://test').searchParams.get('github'), resolve));
  };
  win.BoardDialogs.repoSheet({ save: async () => {} });
  await tick();
  const sheet = doc.getElementById('newBoardSheet');
  const form = sheet.querySelector('form');
  const search = (value) => {
    const input = sheet.querySelector('[name="source"]');
    input.value = value;
    page.fire(form, 'input', { target: input });
  };
  search('owner/project');
  assert.equal(timers.size, 0, 'matching bare identities stay ordinary search');
  search('outside/first');
  assert.equal(timers.size, 1);
  assert.deepEqual(urls, ['/_hub/repos']);
  search('outside/second');
  assert.equal(timers.size, 1);
  const timer = [...timers.values()][0];
  assert.equal(timer.ms, 500);
  timers.clear(); timer.fn();
  search('https://github.com/outside/third');
  pending.get('outside/third')(repoResponse({ ...repoList[0], github: 'outside/third', listed: false }));
  await tick();
  pending.get('outside/second')({ ok: false, json: async () => ({ error: 'stale failure' }) });
  await tick();
  assert.match(sheet.querySelector('[data-source-line]').textContent, /^outside\/thirdGitHub repo/);
  assert.doesNotMatch(sheet.textContent, /stale failure/);
  search('https://github.com/outside/late');
  search('tools');
  pending.get('outside/late')(repoResponse({ ...repoList[0], github: 'outside/late', listed: false }));
  await tick();
  assert.ok(sheet.querySelector('[data-repo="org/tools"]'));
  assert.doesNotMatch(sheet.textContent, /outside\/late/);
  search('outside/cancel');
  assert.equal(timers.size, 1);
  sheet.close();
  assert.equal(timers.size, 0);
  assert.equal(urls.some((url) => url.includes('cancel') || url.includes('first')), false);
});

test('Board Settings saves each Tickets change at once, shows the source and Hub’s key as a status word, opens Hub’s key modal over it for Linear without a working key, and Done closes while a save is on its way', async () => {
  const page = repoPage(true);
  const { doc, Element } = page;
  const root = doc.body.appendChild(new Element('div'));
  root.innerHTML = page.win.AppViews.settings.markup();
  let settings = { auto_merge: false, tickets: { source: 'github', account: 'lovek4d' } }, refuse = false, hold = null, hubKey = 'refused';
  const posts = [], keyPosts = [], dismissed = [], refusals = refusalsOn(page, Element);
  const KEYS = { url: 'https://linear.app/settings/account/security', label: 'Linear › Settings › Security & access › Personal API keys' };
  const words = () => (hubKey === 'works' ? { set: true, title: 'Acme workspace', sub: 'Key ••••••••', summary: 'Key set · Acme workspace' }
    : { set: true, refused: true, title: 'Acme workspace', down: 'not ready', sub: `Linear refused the key. Make a new one in ${KEYS.label} and paste it here.`, keys: KEYS, summary: 'Key doesn’t work · Acme workspace' });
  page.win.fetch = async (url, options = {}) => {
    if (url === '/_hub/api/settings') return repoResponse({ linear: words() });
    if (url === '/_hub/settings/linear') { keyPosts.push(String(options.body)); await hold?.promise; hubKey = 'works'; return repoResponse({ linear: words() }); }
    if (url === '/_hub/api/linear') {
      return repoResponse(hubKey === 'works' ? { set: true, workspace: 'Acme', url_key: 'acme', teams: [{ key: 'ENG', name: 'Engineering' }, { key: 'OPS', name: 'Ops' }],
        projects: [{ team: 'ENG', id: 'p1', name: 'Existing' }, { team: 'OPS', id: 'p2', name: 'Runbooks' }] } : { set: true, refused: true, workspace: 'Acme', url_key: 'acme' });
    }
    if (url.endsWith('/api/settings')) {
      if (options.method === 'POST') {
        posts.push(JSON.parse(options.body));
        await hold?.promise;
        if (refuse) return { ok: false, status: 400, json: async () => ({ error: 'No GitHub repo.' }) };
        settings = { ...settings, ...JSON.parse(options.body) };
      }
      return repoResponse({ settings, overrides: {}, defaults: {} });
    }
    if (url.includes('board-repo')) return repoResponse({ github: 'owner/project', branch: 'main' });
    return repoResponse({});
  };
  const view = page.win.AppViews.settings.create(root, 'https://mac.ts.net/orch', { dismiss: () => dismissed.push(1) });
  view.mount(); await tick();
  const control = root.querySelector('#boardTickets');
  const form = root.querySelector('#ticketsForm');
  const status = root.querySelector('#ticketsStatus');
  const modal = root.querySelector('#boardSettingsModal');
  const done = root.querySelector('.settings-footer [data-settings-dismiss]');
  const pressed = () => control.querySelector('[aria-pressed="true"]').dataset.tkSource;
  const tapLinear = async () => { page.fire(control, 'click', { target: control.querySelector('[data-tk-source="linear"]') }); await tick(); await tick(); };
  assert.equal(root.querySelector('#ticketsSave'), null);
  assert.match(control.textContent, /opens an issue there as gh account lovek4d/);
  await tick();
  assert.equal(control.querySelector('[data-tk-status]').textContent, 'github · Linear refused the key');
  refuse = true; page.fire(control, 'click', { target: control.querySelector('[data-tk-source="none"]') }); await tick();
  assert.deepEqual(posts.at(-1), { tickets: { source: 'none' } });
  assert.deepEqual([refusals(), pressed(), form.hasAttribute('data-dirty')], [['Not saved: No GitHub repo.'], 'github', false], 'a refusal puts the source back');
  refuse = false; page.fire(control, 'click', { target: control.querySelector('[data-tk-source="none"]') }); await tick();
  assert.deepEqual(posts.at(-1), { tickets: { source: 'none' } });
  assert.equal(status.textContent, 'Saved');
  assert.equal(form.hasAttribute('data-dirty'), false);
  assert.match(control.textContent, /Every task is numbered T-1/);

  const word = () => control.querySelector('[data-tk-status]').textContent;
  assert.equal(word(), 'none · Linear refused the key');
  assert.equal(root.querySelector('#ticketsKey'), null);
  await tapLinear();
  let keyModal = doc.getElementById('linearKeyModal');
  assert.equal(keyModal.open, true);
  assert.equal(modal.open, true);
  assert.equal(pressed(), 'none');
  assert.match(keyModal.textContent, /not ready · Linear refused the key/);
  assert.equal(keyModal.querySelector(`a[href="${KEYS.url}"]`).textContent, KEYS.label);
  page.fire(keyModal, 'click', { target: keyModal.querySelector('.settings-footer [data-lk-done]') }); await tick();
  assert.equal(doc.getElementById('linearKeyModal'), null);
  assert.equal(modal.open, true);
  assert.equal(pressed(), 'none');
  assert.equal(posts.length, 2);

  await tapLinear();
  keyModal = doc.getElementById('linearKeyModal');
  hold = Promise.withResolvers();
  page.fire(keyModal.querySelector('.setting-content'), 'paste', { target: keyModal.querySelector('#linearKey'), clipboardData: { getData: () => ' lin_api_new ' } });
  assert.deepEqual(keyPosts, ['key=lin_api_new']);
  assert.match(keyModal.textContent, /Checking the key with Linear…/);
  assert.equal(pressed(), 'none');
  hold.resolve(); hold = null;
  await tick(); await tick(); await tick();
  assert.equal(doc.getElementById('linearKeyModal'), null);
  assert.equal(modal.open, true);
  assert.equal(pressed(), 'linear');
  assert.equal(word(), 'linear · connected');
  assert.equal(control.querySelector('[data-tk-status]').classList.contains('on'), true);
  assert.equal(control.querySelector('[data-tk="team"]').value, 'ENG');
  assert.equal(control.querySelector('[data-tk="workspaceText"]'), null);
  assert.deepEqual(posts.at(-1), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'p1' } });

  hold = Promise.withResolvers();
  const team = control.querySelector('[data-tk="team"]');
  team.value = 'OPS';
  page.fire(root.querySelector('#ticketsForm'), 'change', { target: team });
  page.fire(control, 'change', { target: team });
  assert.deepEqual(posts.at(-1), { tickets: { source: 'linear', workspace: 'acme', team: 'OPS', project: 'p2' } });
  const field = (tk) => control.querySelector(`[data-tk="${tk}"]`);
  assert.deepEqual([status.textContent, changing(field('team')), field('team').value, field('team').disabled, field('project').disabled], ['', 'saving', 'OPS', false, false]);
  page.fire(modal, 'click', { target: done });
  assert.deepEqual([dismissed.length, posts.length], [1, 4], 'Done closes at once, and sends the change on its way no second time');
  hold.resolve(); hold = null;
  await tick(); await tick();
  assert.deepEqual([status.textContent, changing(field('team')), field('team').value], ['Saved', null, 'OPS']);
  view.unmount();
});

test('the shared Tickets control shows Linear teams and projects with a supplied key and names a new project after the board', () => {
  const page = repoPage(true);
  const root = page.doc.body.appendChild(new page.Element('div'));
  let name = 'Audit';
  const control = page.win.BoardDialogs.ticketsControl(root, { isNew: true, title: () => name, linear: { set: true, workspace: 'another', teams: [{ key: 'ENG', name: 'Engineering' }], projects: [{ team: 'ENG', id: 'p1', name: 'Existing' }] } });
  page.fire(root, 'click', { target: root.querySelector('[data-tk-source="linear"]') });
  assert.equal(root.querySelector('[data-tk="project"]').value, '__new');
  assert.equal(root.querySelector('[data-tk="newName"]').value, 'Audit');
  name = 'Renamed'; control.nameChanged();
  assert.equal(root.querySelector('[data-tk="newName"]').value, 'Renamed');
  assert.equal(root.querySelector('[data-tk-create]'), null);
  assert.deepEqual(JSON.parse(JSON.stringify(control.read())), { source: 'linear', workspace: 'another', team: 'ENG', new_project: 'Renamed' });
  assert.equal(control.valid(), true);
  const project = root.querySelector('[data-tk="project"]');
  project.value = 'p1'; page.fire(root, 'change', { target: project });
  assert.equal(control.valid(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(control.read())), { source: 'linear', workspace: 'another', team: 'ENG', project: 'p1' });
  control.destroy();
});

test('the External tickets picker is one list of Linear, GitHub issues and None, each with its mark and meaning, the picked row holding its detail and a repo off GitHub giving its reason on the GitHub row', () => {
  const page = repoPage(true);
  const root = new page.Element('div');
  let github = 'o/r';
  const changes = [];
  const control = page.win.BoardDialogs.ticketsControl(root, { value: { source: 'none' }, repo: () => github, change: (value) => changes.push(value.source) });
  const list = () => root.querySelector('.tk-list');
  const rows = () => [...root.querySelectorAll('[data-tk-source]')];
  const item = (source) => root.querySelector(`[data-tk-item="${source}"]`);
  const detailIn = () => ['linear', 'github', 'none'].filter((source) => item(source).querySelector('.tk-detail'));
  assert.deepEqual([list().getAttribute('role'), list().getAttribute('aria-label')], ['group', 'External tickets']);
  assert.deepEqual(rows().map((row) => [row.dataset.tkSource, row.querySelector('b').textContent, row.querySelector('.tk-means').textContent, row.getAttribute('aria-pressed')]), [
    ['linear', 'Linear', 'Each task gets a Linear issue in a team and project.', 'false'],
    ['github', 'GitHub issues', 'Each task opens an issue in this board’s repo.', 'false'],
    ['none', 'None', 'Board tasks only, no external ticket.', 'true'],
  ]);
  assert.ok(rows().every((row) => row.querySelector('svg.tk-ico[aria-hidden="true"]')), 'each row draws a mark');
  assert.deepEqual(detailIn(), ['none']);
  page.fire(root, 'click', { target: rows()[1] });
  assert.deepEqual([detailIn(), changes], [['github'], ['github']]);
  assert.match(item('github').textContent, /Issues in o\/r/);
  github = '';
  control.render();
  assert.equal(rows()[1].getAttribute('aria-disabled'), 'true');
  assert.equal(rows()[1].querySelector('.tk-means').textContent, 'Needs a repo on GitHub.');
  assert.match(item('github').querySelector('[role="status"]').textContent, /this board’s repo isn’t on GitHub/);
  page.fire(root, 'click', { target: rows()[2] });
  assert.deepEqual(detailIn(), ['github', 'none'], 'the reason stays on its row');
  page.fire(root, 'click', { target: rows()[1] });
  assert.deepEqual([rows()[1].getAttribute('aria-pressed'), changes], ['false', ['github', 'none']]);
  control.destroy();
});

test("Board Settings' Tickets source row reads its live state as a status word, from the source and Hub's Linear key", async () => {
  const page = repoPage(true);
  const words = [];
  for (const [value, key, word] of [
    [{ source: 'none' }, { set: false }, 'none · no Linear key'],
    [{ source: 'none' }, { set: true }, 'none · linear key saved'],
    [{ source: 'github' }, { set: false }, 'github · no Linear key'],
    [{ source: 'none' }, { set: true, refused: true }, 'none · Linear refused the key'],
  ]) {
    const root = page.doc.body.appendChild(new page.Element('div'));
    const control = page.win.BoardDialogs.ticketsControl(root, { value, repo: () => 'o/r', keyState: async () => key, loadLinear: async () => ({ set: false }) });
    assert.equal(root.querySelector('[data-tk-status]'), null);
    await tick();
    const status = root.querySelector('[data-tk-status]');
    words.push([status.textContent, status.getAttribute('role'), status.classList.contains('on')]);
    assert.equal(word, status.textContent);
    assert.match(status.innerHTML, /it-(grey|green)/);
    control.destroy();
  }
  assert.deepEqual(words.map(([, role, on]) => [role, on]), Array(4).fill(['status', false]));
  const plain = page.doc.body.appendChild(new page.Element('div'));
  page.win.BoardDialogs.ticketsControl(plain, { value: { source: 'none' } }).destroy();
  assert.equal(plain.querySelector('[data-tk-status]'), null);
});

test("Board Settings' Tickets control loads Linear once it is the source and creates a new project in the chosen team", async () => {
  const page = repoPage(true);
  const root = page.doc.body.appendChild(new page.Element('div'));
  const loads = [], made = [], changes = [];
  let refuse = true;
  const control = page.win.BoardDialogs.ticketsControl(root, { value: { source: 'none' }, title: () => 'Audit',
    loadLinear: async () => { loads.push(1); return { set: true, workspace: 'Acme', url_key: 'acme', teams: [{ key: 'ENG', name: 'Engineering' }, { key: 'OPS', name: 'Ops' }], projects: [{ team: 'ENG', id: 'p1', name: 'Existing' }] }; },
    createProject: async (team, projectName) => { if (refuse) throw new Error('Linear: name taken'); made.push([team, projectName]); return { id: 'p2', name: projectName, team }; },
    change: (value, valid) => changes.push([value, valid]) });
  assert.equal(loads.length, 0);
  page.fire(root, 'click', { target: root.querySelector('[data-tk-source="linear"]') });
  assert.match(root.textContent, /Loading Linear/);
  await tick();
  assert.equal(loads.length, 1);
  assert.match(root.textContent, /A task gets a ENG issue in Existing, in the Acme workspace from Hub’s key, when it goes ready to build/);
  assert.deepEqual(JSON.parse(JSON.stringify(control.read())), { source: 'linear', workspace: 'acme', team: 'ENG', project: 'p1' });
  const team = root.querySelector('[data-tk="team"]');
  team.value = 'OPS'; page.fire(root, 'change', { target: team });
  const project = root.querySelector('[data-tk="project"]');
  project.value = '__new'; page.fire(root, 'change', { target: project });
  assert.equal(control.valid(), false);
  page.fire(root, 'click', { target: root.querySelector('[data-tk-create]') });
  await tick();
  assert.match(root.textContent, /Linear: name taken/);
  refuse = false;
  page.fire(root, 'click', { target: root.querySelector('[data-tk-create]') });
  await tick();
  assert.deepEqual(made, [['OPS', 'Audit']]);
  assert.deepEqual(JSON.parse(JSON.stringify(control.read())), { source: 'linear', workspace: 'acme', team: 'OPS', project: 'p2' });
  assert.equal(control.valid(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(changes.at(-1))), [{ source: 'linear', workspace: 'acme', team: 'OPS', project: 'p2' }, true]);
  page.fire(root, 'click', { target: root.querySelector('[data-tk-source="none"]') });
  page.fire(root, 'click', { target: root.querySelector('[data-tk-source="linear"]') });
  await tick();
  assert.equal(loads.length, 1);
  control.destroy();
});

test('Board Settings shows the repo as text, changes only its branch as JSON and closes the branch sheet when unmounted', async () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  const posts = [];
  let selected, closed = 0;
  page.win.BoardDialogs.branchSheet = (options) => { selected = options; return () => { closed++; }; };
  page.win.fetch = async (url, options = {}) => {
    if (url === '/_hub/board-repo/orch') {
      if (options.method === 'POST') { posts.push([url, options.headers['content-type'], JSON.parse(options.body)]); return repoResponse({ github: 'owner/project', ...JSON.parse(options.body), repo: '/clone' }); }
      return repoResponse({ github: 'owner/project', branch: 'main' });
    }
    return repoResponse({});
  };
  const view = page.win.AppViews.settings.create(root, 'https://mac.ts.net/orch', { reload() {} });
  view.mount();
  await tick();
  assert.equal(root.querySelector('#boardRepoValue').textContent, 'owner/project · main');
  page.fire(root.querySelector('#boardRepo'), 'click');
  assert.equal(selected.repo.github, 'owner/project');
  await selected.save({ branch: 'develop' });
  assert.deepEqual(posts, [['/_hub/board-repo/orch', 'application/json', { branch: 'develop' }]]);
  assert.equal(root.querySelector('#boardRepoValue').textContent, 'owner/project · develop');
  assert.match(root.querySelector('#boardRepoStatus').textContent, /session has been told/);
  view.unmount();
  assert.equal(closed, 1);
});

test('the branch sheet lists the fixed repo’s branches, keeps Use branch off until another is picked, and posts only the branch', async () => {
  const page = repoPage();
  const { win, doc } = page;
  const saved = [], urls = [];
  win.fetch = async (url) => { urls.push(url); return repoResponse({ defaultBranch: 'main', branches: ['main', 'develop'] }); };
  win.BoardDialogs.branchSheet({ repo: { github: 'owner/project', branch: 'develop' }, site: '/orch', save: async (input) => saved.push(JSON.parse(JSON.stringify(input))) });
  await tick();
  const sheet = doc.getElementById('branchSheet');
  const select = sheet.querySelector('[name="branch"]');
  assert.deepEqual(urls, ['/_hub/branches?github=owner%2Fproject']);
  assert.equal(select.value, 'develop');
  assert.equal(sheet.querySelector('[type="submit"]').disabled, true);
  select.value = 'main';
  page.fire(sheet.querySelector('form'), 'change', { target: select });
  assert.equal(sheet.querySelector('[type="submit"]').disabled, false);
  page.fire(sheet.querySelector('form'), 'submit');
  await tick();
  assert.deepEqual(saved, [{ branch: 'main' }]);
  assert.equal(doc.getElementById('branchSheet'), null);
});

// [Every form keeps what you typed](../docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md)
// New on a device of the owner's, over the hub's drafts: open() opens it, put types into a field by name, at reads one,
// and close cancels it as its button does. save and course are its senders.
/** @param {any} drafts @param {{ save?: (input: any) => Promise<void>, course?: (input: any) => Promise<void> }} [senders] */
function newSheet(drafts, { save = async () => {}, course = async () => {} } = {}) {
  const page = /** @type {any} */ (repoPage(true, drafts));
  const { win, doc } = page;
  win.fetch = async (url) => (url === '/_hub/repos' ? repoResponse({ signedIn: true, repos: repoList })
    : url.startsWith('/_hub/branches') ? repoResponse({ defaultBranch: 'main', branches: ['main', 'develop'] }) : { ok: false, json: async () => ({ error: 'Not found.' }) });
  const sheet = () => doc.getElementById('newBoardSheet');
  const settle = async () => { for (let i = 0; i < 4; i++) await tick(); };
  const at = (name) => sheet().querySelector(`[name="${name}"]`)?.value;
  const put = (name, value, type = 'input') => { const el = sheet().querySelector(`[name="${name}"]`); el.value = value; page.fire(sheet().querySelector('form'), type, { target: el }); };
  const tap = async (sel) => { page.fire(sheet().querySelector('form'), 'click', { target: sheet().querySelector(sel) }); await settle(); };
  const open = async () => { win.BoardDialogs.repoSheet({ save, course }); await settle(); };
  const close = async () => { await tap('[data-cancel-new]'); assert.equal(sheet(), null); };
  const start = async () => { page.fire(sheet().querySelector('form'), 'submit'); await settle(); };
  return { page, sheet, at, put, tap, open, close, start, settle, kind: () => sheet().querySelector('[data-nb-kind][aria-pressed="true"]').textContent };
}

test('New board keeps every field through Cancel, on another device too, until Start is taken; a refused Start keeps them', async () => {
  const drafts = draftServer();
  let refuse = true;
  const saved = [];
  const mac = newSheet(drafts, { save: async (input) => { if (refuse) throw new Error('That name is taken.'); saved.push(JSON.parse(JSON.stringify(input))); } });
  await mac.open();
  mac.put('source', 'owner/project');
  await mac.tap('[data-nb-next]');
  mac.put('name', 'Backend audit');
  mac.put('purpose', 'Review changes');
  mac.put('branch', 'develop', 'change');
  await mac.close();
  const filled = async (at) => {
    await at.open();
    assert.deepEqual([at.kind(), at.at('source')], ['Board', 'owner/project']);
    await at.tap('[data-nb-next]');
    assert.deepEqual([at.at('name'), at.at('purpose'), at.at('branch')], ['Backend audit', 'Review changes', 'develop']);
  };
  await filled(mac);
  const phone = newSheet(drafts);
  await filled(phone);
  await phone.close();
  await mac.start();
  assert.equal(mac.sheet().querySelector('[role="alert"]').textContent, 'That name is taken.');
  assert.deepEqual(drafts.kept('/_hub', 'form:new-board'), { source: 'owner/project', name: 'Backend audit', purpose: 'Review changes', branch: 'develop' });
  refuse = false;
  await mac.start();
  assert.deepEqual([saved.length, saved[0].name, saved[0].branch, mac.sheet()], [1, 'Backend audit', 'develop', null]);
  assert.deepEqual(drafts.kept('/_hub', 'form:new-board'), {});
  for (const device of [mac, newSheet(drafts)]) {
    await device.open();
    assert.equal(device.at('source'), '', 'the next one starts empty');
  }
});

test('New course keeps its fields apart from New board’s, opens on the one last typed in, and Start empties it alone', async () => {
  const drafts = draftServer();
  const mac = newSheet(drafts);
  await mac.open();
  mac.put('source', 'owner/project');
  mac.page.advance(1000);
  await mac.tap('[data-nb-kind="course"]');
  mac.put('course-name', 'Rust ownership');
  mac.put('learn', 'Borrowing');
  await mac.close();
  const phone = newSheet(drafts);
  await phone.open();
  assert.deepEqual([phone.kind(), phone.at('course-name'), phone.at('learn'), phone.at('source')], ['Course', 'Rust ownership', 'Borrowing', '']);
  assert.equal(phone.sheet().querySelector('[data-course-route]').textContent, 'Opens at /rust-ownership/');
  await phone.start();
  assert.equal(phone.sheet(), null);
  assert.deepEqual([drafts.kept('/_hub', 'form:new-course'), drafts.kept('/_hub', 'form:new-board')], [{}, { source: 'owner/project' }]);
  await phone.open();
  assert.deepEqual([phone.kind(), phone.at('source')], ['Board', 'owner/project']);
});

test('a source link with a password or a token in it is never kept', async () => {
  const drafts = draftServer();
  const mac = newSheet(drafts);
  await mac.open();
  for (const [link, kept] of [['https://github.com/o/r', true], ['https://me:hunter2@gitlab.com/o/r.git', false], ['https://ghp_token@github.com/o/r', false], ['ssh://git@host.example:2222/o/r', true], ['ssh://git:pw@host.example/o/r', false], ['git@gitlab.com:o/r.git', true]]) {
    mac.put('source', /** @type {string} */ (link));
    mac.page.runTimers(1000);
    await mac.settle();
    assert.deepEqual(drafts.kept('/_hub', 'form:new-board'), kept ? { source: link } : {}, String(link));
  }
});

test('Change branch opens on the branch picked before, on another device too, each board its own, until Use branch is taken', async () => {
  const drafts = draftServer();
  let refuse = true;
  const device = () => {
    const page = /** @type {any} */ (repoPage(true, drafts));
    page.win.fetch = async () => repoResponse({ defaultBranch: 'main', branches: ['main', 'develop', 'next'] });
    const sheet = () => page.doc.getElementById('branchSheet');
    const select = () => sheet().querySelector('[name="branch"]');
    return { page, sheet, select,
      async open(site = '/orch') { page.win.BoardDialogs.branchSheet({ repo: { github: 'owner/project', branch: 'main' }, site, save: async (_input, _button, draft) => { if (refuse) throw new Error('No such branch.'); page.win.BoardUI.formDrafts.empty(draft); } }); await tick(); await tick(); },
      pick(value) { select().value = value; page.fire(sheet().querySelector('form'), 'change', { target: select() }); },
      async close() { page.fire(sheet(), 'click', { target: sheet().querySelector('[data-cancel-branch]') }); await tick(); },
      async use() { page.fire(sheet().querySelector('form'), 'submit'); await tick(); await tick(); } };
  };
  const mac = device();
  await mac.open();
  mac.pick('develop');
  await mac.close();
  assert.equal(mac.sheet(), null);
  await mac.open('/shop');
  assert.equal(mac.select().value, 'main', 'another board has none');
  await mac.close();
  const phone = device();
  phone.page.win.BoardUI.formDrafts.load('/orch');
  await phone.open();
  assert.deepEqual([phone.select().value, phone.sheet().querySelector('[type="submit"]').disabled], ['develop', false]);
  await phone.use();
  assert.deepEqual([phone.select().value, drafts.kept('/orch', 'form:branch')], ['develop', { branch: 'develop' }], 'a refusal keeps it');
  refuse = false;
  await phone.use();
  assert.deepEqual([phone.sheet(), drafts.kept('/orch', 'form:branch')], [null, {}]);
  await phone.open();
  assert.equal(phone.select().value, 'main');
});

test('Rename board keeps the name typed through a close, on another device too, and empties once the hub has renamed it', async () => {
  const drafts = draftServer();
  const mac = await renameBoardSheet(drafts);
  await mac.open();
  await mac.type('Skate Park');
  mac.sheet.close();
  await mac.settle();
  await mac.open();
  assert.equal(mac.input.value, 'Skate Park');
  const phone = await renameBoardSheet(drafts);
  await phone.open();
  await phone.settle();
  assert.deepEqual([phone.input.value, phone.go.disabled], ['Skate Park', false]);
  assert.match(phone.under(), /\/skate-park\//);
  phone.submit();
  phone.answer({ ok: false, status: 409, json: async () => ({ error: 'A builder is open.' }) });
  await phone.settle();
  assert.deepEqual([phone.input.value, drafts.kept('/shop', 'form:rename')], ['Skate Park', { name: 'Skate Park' }]);
  await phone.type('Shop');
  phone.page.runTimers(1000);
  await phone.settle();
  assert.deepEqual(drafts.kept('/shop', 'form:rename'), {}, 'the board’s own name is nothing to keep');
  await phone.type('Skate Park');
  phone.submit();
  phone.answer({ ok: true, json: async () => ({ route: 'skate-park', title: 'Skate Park', session: 'x', left: [] }) });
  await phone.settle();
  await phone.settle();
  assert.deepEqual(drafts.kept('/shop', 'form:rename'), {});
  mac.view.unmount();
  phone.view.unmount();
});

test('Add build target keeps the name typed until Add, on another device too', async () => {
  const drafts = draftServer();
  const mac = await scriptsPage({ drafts }).mount();
  await tick();
  const box = mac.$('#scriptTarget');
  box.value = 'ios';
  mac.page.fire(box, 'input');
  mac.view.unmount();
  await tick();
  const phone = await scriptsPage({ drafts }).mount();
  await tick(); await tick();
  assert.equal(phone.$('#scriptTarget').value, 'ios');
  phone.page.fire(phone.$('#scriptAdd'), 'submit');
  await tick(); await tick();
  assert.ok(phone.$('#script-build-ios'));
  assert.deepEqual([phone.$('#scriptTarget').value, drafts.kept('/orch', 'form:build-target')], ['', {}]);
  phone.view.unmount();
});

test("Block's Blocked until words are each task's own: kept through a close, on another device too, apart from the thread box, and emptied once Block is taken", async () => {
  const cards = ['T1', 'T2'].map((id) => workCard(id, { lane: 'progress', holdable: true }));
  const holdChoices = [{ value: '1h', label: '1h', ms: 3_600_000 }, { value: 'forever', label: 'Forever', ms: null }];
  const board = { ...boardOf(cards), holdChoices };
  const device = async (drafts = {}) => {
    const b = boardOnDom({ open: ['w/T1', 'w/T2'], board: { ...board, drafts }, threads: { 'w/T1': [], 'w/T2': [] } });
    await b.settle();
    const $ = (sel) => b.root.querySelector(sel);
    const saved = () => Object.fromEntries(b.posts.filter(([p, d]) => p.endsWith('/api/drafts') && d.id.startsWith('form:')).map(([, d]) => [d.id, d.fields]));
    return { b, $, saved,
      async open(key) { const form = $(`form[data-reply="${key}"]`); b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('[data-confirm="hold"]') }); await b.settle(); },
      forever() { b.page.fire($('#holdSheet'), 'click', { target: $('#holdSheet [value="forever"]') }); },
      type(words) { $('#holdWords').value = words; b.page.fire($('#holdWords'), 'input'); },
      async close() { b.page.fire($('#holdClose'), 'click'); b.page.runTimers(180); await b.settle(); },
      shown: () => [$('#holdUntil').hidden, $('#holdWords').value],
    };
  };
  const mac = await device();
  await mac.open('w/T1');
  mac.forever();
  mac.type('the API key arrives');
  await mac.close();
  await mac.open('w/T2');
  assert.equal(mac.$('#holdUntil').hidden, true, 'another task’s Block is empty');
  mac.forever();
  mac.type('Apple approves');
  await mac.close();
  assert.deepEqual(JSON.parse(JSON.stringify(mac.saved())), { 'form:blocked-until:item:w/T1': { until: 'the API key arrives' }, 'form:blocked-until:item:w/T2': { until: 'Apple approves' } });
  await mac.open('w/T1');
  assert.deepEqual(mac.shown(), [false, 'the API key arrives']);
  await mac.close();
  const kept = (until, n) => ({ text: '', files: [], fields: { until }, times: { until: new Date(NOW + n).toISOString() }, at: new Date(NOW + n).toISOString() });
  const phone = await device({ 'form:blocked-until:item:w/T1': kept('the API key arrives', 1), 'form:blocked-until:item:w/T2': kept('Apple approves', 1) });
  phone.$('form[data-reply="w/T1"] textarea').value = 'A reply half typed';
  await phone.open('w/T1');
  assert.deepEqual(phone.shown(), [false, 'the API key arrives']);
  await phone.b.change({ board: { ...board, drafts: { 'form:blocked-until:item:w/T1': kept('the key is in the vault', 5000) } } });
  assert.deepEqual(phone.shown(), [false, 'the key is in the vault'], 'another device’s newer words fill the open sheet');
  phone.type('the keys arrive');
  await phone.b.change({ board: { ...board, drafts: { 'form:blocked-until:item:w/T1': kept('something else', 9000) } } });
  assert.deepEqual(phone.shown(), [false, 'the keys arrive'], 'but never the words being typed here');
  phone.b.page.fire(phone.$('#holdForm'), 'submit');
  await phone.b.settle();
  assert.deepEqual(sentNoIds(phone.b), [['card-block', { key: 'w/T1', until: 'the keys arrive', on: true }]]);
  assert.equal(phone.$('form[data-reply="w/T1"] textarea').value, 'A reply half typed', 'the thread box keeps text the block didn’t take');
  assert.deepEqual(JSON.parse(JSON.stringify(phone.saved())), { 'form:blocked-until:item:w/T1': { until: null } });
  mac.b.view.unmount();
  phone.b.view.unmount();
});

test("a question's files join its draft with its note, come back on another device, and go as its answer is sent", async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open' };
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  const mac = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  const boxes = boxesOn(mac.page.win);
  await mac.settle();
  boxes.put('q:q1', [boxes.uploading(shot)]);
  mac.page.runTimers(1000);
  await mac.settle();
  assert.deepEqual(mac.posts.filter(([p]) => p.endsWith('/api/drafts')), [], 'nothing until it is up');
  boxes.finish('shot.png', true);
  mac.page.runTimers(1000);
  await mac.settle();
  const [, saved] = mac.posts.filter(([p]) => p.endsWith('/api/drafts')).at(-1);
  assert.deepEqual([saved.id, saved.files, Object.keys(saved.times)], ['q:q1', [shot], ['files']]);
  const phone = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  const phoneBoxes = boxesOn(phone.page.win);
  await phone.settle();
  phone.server.drafts = { 'q:q1': { text: '', files: [shot], at: draftAt(1) } };
  await phone.change({});
  assert.deepEqual(phoneBoxes.boxes.get('q:q1').map((p) => p.file), [shot]);
  phone.answer('q1');
  await phone.send();
  phone.page.runTimers(1000);
  await phone.settle();
  assert.deepEqual(phone.answersSent().flat().map((a) => a.files), [[shot]]);
  assert.deepEqual(phone.posts.filter(([p]) => p.endsWith('/api/drafts')).at(-1)[1].files, []);
  mac.unmount();
  phone.unmount();
});

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test("a question's file still uploading as its page is left joins the draft once the board is back in reach", async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' };
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  const mac = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  const boxes = boxesOn(mac.page.win);
  await mac.settle();
  boxes.put('q:q1', [boxes.uploading(shot)]);
  mac.unmount();
  const online = /** @type {any} */ (mac.page.win).fetch;
  const sent = [];
  let down = true;
  mac.page.win.fetch = async (url, opts = {}) => {
    if (!url.endsWith('/api/drafts')) return online(url, opts);
    if (down) throw new TypeError('Failed to fetch');
    sent.push(JSON.parse(opts.body));
    return repoResponse({});
  };
  boxes.finish('shot.png', true);
  await mac.settle();
  down = false;
  await windClock(mac.page);
  await windClock(mac.page);
  assert.deepEqual(sent.map(({ id, files }) => ({ id, files })), [{ id: 'q:q1', files: [shot] }]);
});

test("Board Settings' repo row reads Local only, merges don't push, for a board with no remote", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const root = new page.El();
  page.win.fetch = async (url) => repoResponse(url === '/_hub/board-repo/diary' ? { github: '', branch: 'trunk', repo: '/home/o/dev/diary', local: true } : {});
  const view = page.win.AppViews.settings.create(root, 'https://mac.ts.net/diary', { reload() {} });
  view.mount();
  await tick();
  assert.equal(root.querySelector('#boardRepoValue').textContent, 'Local only, merges don’t push · trunk');
  view.unmount();
});

// [The Hub row is one word, and Host load says the rest](../docs/adr/2026-12-30-1812-the-hub-row-is-one-word-and-host-load-says-the-rest.md)
test("an open Host load's lines change with the sidebar's data, the sheet staying open", () => {
  const page = repoPage();
  const { win, doc } = /** @type {any} */ (page);
  win.fetch = () => new Promise(() => {});
  const calm ={ sites: [], starting: [], hub: { tone: 'ok', word: 'healthy', detail: '', failing: [] }, pause: { machine: { state: 'normal' } } };
  const sidebar = win.Sidebar.mount({ data: calm, poll: false });
  const aside = doc.getElementById('sidebar');
  page.fire(aside, 'click', { target: aside.querySelector('[data-load-sheet]') });
  const lines = () => doc.getElementById('loadSheet').querySelector('.ls-status').textContent;
  assert.equal(lines(), '');
  sidebar.setData({ ...calm, pause: { paused: true, resets_at: 'forever', machine: { state: 'normal' } } });
  assert.equal(lines(), 'paused until you resume');
  sidebar.setData(calm);
  assert.equal(lines(), '');
});

// docs/adr/2026-12-30-2240-host-load-comes-with-each-minutes-reading.md
test('Host load opens on the kept reading with its list below on its way; out of reach it says its time with no list or Stop, and back in reach the list returns with its open groups', async () => {
  const page = repoPage();
  const { win, doc } = /** @type {any} */ (page);
  const reading = { at: new Date(NOW).toISOString(), load: 4, cores: 10, busy: null, memory: null, samples: [{ at: new Date(NOW).toISOString(), load: 4, used: null }] };
  const groups = [{ key: 'orphan', title: 'Looks orphaned', rows: [{ pid: 4127, cmd: 'yes', startedAt: new Date(NOW - 3600_000).toISOString(), cpu: 99, owner: 'no board or session' }] }];
  let hub = async () => ({ ok: true, status: 200, json: async () => ({ ...reading, load: 6, groups }) });
  win.fetch = () => hub();
  win.BoardUI.loadCopy.take(reading);
  win.Sidebar.mount({ data: { sites: [], starting: [], hub: { tone: 'ok', word: 'healthy', detail: '', failing: [] }, pause: { machine: { state: 'normal' } } }, poll: false });
  const aside = doc.getElementById('sidebar');
  const openSheet = () => page.fire(aside, 'click', { target: aside.querySelector('[data-load-sheet]') });
  const part = (cls) => doc.getElementById('loadSheet').querySelector(cls);
  const beat = async () => { page.runIntervals(15000); await tick(); };

  openSheet();
  assert.match(part('.ls-top').textContent, /4 now, 10 cores/, 'the top is there before any answer');
  assert.equal(part('.ls-list').textContent, 'Reading the host…');
  await tick();
  assert.match(part('.ls-top').textContent, /6 now, 10 cores/);
  const fold = part('[data-fold="orphan"]');
  page.fire(doc.getElementById('loadSheet'), 'click', { target: fold });
  await beat();
  assert.equal(part('[data-fold="orphan"]'), fold, "a tick leaves the rows, and a held Stop, as they are");

  hub = async () => { throw new Error('offline'); };
  await beat();
  assert.match(part('.ls-top').textContent, /^As of .*6 on 10 cores/);
  assert.equal(part('.ls-list').textContent, 'The process list will show once you’re back online.');
  assert.equal(part('[data-stop]'), null);

  hub = async () => ({ ok: true, status: 200, json: async () => ({ ...reading, load: 7, groups }) });
  await beat();
  assert.match(part('.ls-top').textContent, /7 now, 10 cores/);
  assert.equal(part('[data-fold="orphan"]').getAttribute('aria-expanded'), 'true');
  assert.ok(part('[data-stop="4127"]'));
});

test('Host load opened offline shows the last reading and its time at once, before any read has failed', () => {
  const page = repoPage();
  const { win, doc } = /** @type {any} */ (page);
  win.fetch = () => new Promise(() => {});
  const at = new Date(NOW - 60_000).toISOString();
  win.BoardUI.loadCopy.take({ at, load: 4, cores: 10, busy: null, memory: null, samples: [{ at, load: 4, used: null }] });
  doc.documentElement.classList.add('link-offline');
  win.Sidebar.mount({ data: { sites: [], starting: [], hub: { tone: 'ok', word: 'healthy', detail: '', failing: [] }, pause: { machine: { state: 'normal' } } }, poll: false });
  const aside = doc.getElementById('sidebar');
  page.fire(aside, 'click', { target: aside.querySelector('[data-load-sheet]') });
  const sheet = doc.getElementById('loadSheet');
  assert.match(sheet.querySelector('.ls-top').textContent, new RegExp(`^As of ${win.BoardUI.usageClock(at)}`));
  assert.equal(sheet.querySelector('.ls-list').textContent, 'The process list will show once you’re back online.');
});

// docs/adr/2026-11-04-1914-a-new-board-shows-its-start-steps-and-clone-progress.md
// docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md
test("a starting board's duration counts on in place each half-minute without a repaint, and at join its row turns into the board's row, which fades in", () => {
  const page = repoPage();
  const { win, doc } = page;
  const aside = doc.getElementById('sidebar');
  const asked = Date.parse('2026-11-04T19:00:00.000Z');
  let clock = asked + 3000;
  win.Date = class extends Date { static now() { return clock; } };
  const ticks = [];
  const setInterval = win.setInterval;
  win.setInterval = (fn, ms) => { const id = setInterval(fn, ms); ticks.push({ id, fn, ms }); return id; };
  const starting = [{ route: 'audit', title: 'Backend audit', step: 'cloning', percent: 20, stepAt: new Date(asked).toISOString(), failed: false }];
  const sidebar = win.Sidebar.mount({ data: { sites: [], starting } });
  const caption = () => aside.querySelector('[data-starting="audit"] .sb-step');
  const shown = caption();
  assert.equal(shown.textContent, 'cloning (20%)');
  clock = asked + 65_000;
  for (const t of ticks.filter((x) => x.ms === 30_000)) t.fn();
  assert.equal(caption(), shown, 'the count sets the text in place');
  assert.equal(shown.textContent, 'cloning (20%) (1m)');
  assert.equal(ticks.some((t) => t.ms === 1000), false, 'no row ticks each second');
  clock = asked + 9000;
  sidebar.setData({ sites: [{ route: 'audit', title: 'Backend audit', board: true, icon: '<span class="icon"></span>' }], starting: [] });
  assert.equal(aside.querySelector('[data-starting="audit"]'), null);
  const joined = aside.querySelector('a.sb-row[href="/audit/"]');
  assert.equal(joined.classList.contains('sb-joined'), true);
  clock = asked + 10000;
  sidebar.setData({ sites: [{ route: 'audit', title: 'Backend audit', board: true, icon: '<span class="icon"></span>' }], starting: [] });
  const again = aside.querySelector('a.sb-row[href="/audit/"]');
  assert.deepEqual([again.classList.contains('sb-joined'), again.style.animationDelay], [true, '-1000ms'], 'a repaint mid-fade carries it on');
  clock = asked + 9000 + 2500;
  sidebar.setData({ sites: [{ route: 'audit', title: 'Backend audit', board: true, icon: '<span class="icon"></span>' }], starting: [] });
  assert.equal(aside.querySelector('a.sb-row[href="/audit/"]').classList.contains('sb-joined'), false);
});

test("s s shows each sidebar row's key and the Boards label's hint, and the next key opens that row through the shell; Escape, a click, a held modifier or 3 s with no key end it with nothing opened; s s does nothing in a text field, and over an open sheet focuses the lanes and leaves the sheet; on a drawer it opens the drawer and closes it again; and its keys never count toward the board's n n; a repaint mid-countdown carries the bar on from where it was", () => {
  const page = fakePage(memoryStorage().localStorage);
  const { win } = page;
  win.Element = page.El;
  const aside = new page.El();
  aside.querySelector('.sb-update').replaceWith = () => {};
  const scrim = new page.El();
  let dialog = null;
  Object.assign(win.document, { getElementById: (id) => ({ sidebar: aside, sidebarScrim: scrim })[id] || null, querySelectorAll: () => [],
    querySelector: (sel) => (sel === 'dialog[open]' ? dialog : null) });
  const wide = Object.assign(new page.Target(), { matches: true });
  win.matchMedia = (q) => (q === '(min-width: 900px)' ? wide : Object.assign(new page.Target(), { matches: false }));
  let idle = null;
  const setTimeout = win.setTimeout;
  win.setTimeout = (fn, ms) => { if (ms === 3000) idle = fn; return setTimeout(fn, ms); };
  const icon = '<span class="icon" aria-hidden="true"><svg></svg></span>';
  const data = { sites: [{ route: 'hub-orchestrator', title: 'Hub Orchestrator', board: true, created: '2026-10-29T00:00:00Z', icon },
    { route: 'ios', title: 'iOS', board: true, created: '2026-10-22T00:00:00Z', icon }] };
  const board = win.BoardView.create(new page.El(), 'https://mac.ts.net/hub-orchestrator');
  board.mount();
  const opened = [];
  const sidebar = win.Sidebar.mount({ here: 'hub-orchestrator', data, open: (href) => opened.push(href) });

  const body = new page.El();
  const field = Object.assign(new page.El(), { closest: (sel) => (sel.includes('textarea') ? field : null) });
  let at = 0;
  const press = (key, ev = {}) => page.fire(win.document, 'keydown', { key, target: body, timeStamp: at += 100, ...ev });
  const switching = () => aside.classList.contains('ks-on');
  const sw = () => { press('s'); return press('s'); };
  const drawn = aside.querySelector('.sb-body');

  assert.equal(sw().defaultPrevented, true);
  assert.equal(switching(), true);
  assert.match(drawn.innerHTML, /href="\/ios\/"><span class="icon" aria-hidden="true"><svg><\/svg><span class="ks-key">2<\/span><\/span><span class="sb-text"><span class="sb-title"><span class="ks-u">i<\/span>OS</);
  assert.equal(press('2').defaultPrevented, true);
  assert.deepEqual([opened, switching()], [['/ios/'], false]);
  sw();
  press('H');
  assert.deepEqual(opened, ['/ios/', '/hub-orchestrator/']);

  sw();
  assert.match(drawn.innerHTML, /<section class="sb-boards" aria-label="Boards"><div class="sb-label ks-label"><span class="ks-label-text">Boards<\/span><span class="ks-label-hint" role="status">– press a key to switch<i class="ks-bar"><\/i><\/span><\/div><div class="sb-group">/);
  assert.equal(aside.querySelector('.ks-bar').style.animationDelay, '0ms');
  page.advance(1200);
  sidebar.setData(data);
  assert.equal(aside.querySelector('.ks-bar').style.animationDelay, '-1200ms');
  assert.equal(aside.querySelector('.ks-bar').style.animationDuration, '3000ms');
  assert.doesNotMatch(drawn.innerHTML, /ks-hint/);
  assert.equal(press('Escape').defaultPrevented, true);
  assert.equal(switching(), false);
  sidebar.setData(data);
  assert.doesNotMatch(drawn.innerHTML, /ks-label-hint|ks-bar/);
  sw();
  page.fire(win.document, 'pointerdown', { target: body });
  assert.equal(switching(), false);
  sw();
  idle();
  assert.equal(switching(), false);
  sw();
  assert.equal(press('1', { metaKey: true }).defaultPrevented, false);
  sw();
  press('x');
  assert.deepEqual([switching(), opened.length], [false, 2]);

  press('s', { target: field });
  press('s', { target: field });
  assert.equal(switching(), false);
  // An open sheet doesn't block s s: it focuses the lanes first and the sheet stays.
  dialog = {};
  const lanes = board.B.root.querySelector('#lanes');
  let focused = 0;
  lanes.focus = () => { focused += 1; };
  win.document.querySelector = (sel) => (sel === 'dialog[open]' ? dialog : sel === '#lanes' ? lanes : null);
  sw();
  assert.deepEqual([switching(), focused, dialog !== null], [true, 1, true]);
  press('Escape');
  dialog = null;

  wide.matches = false;
  sw();
  assert.deepEqual([switching(), aside.classList.contains('open')], [true, true]);
  press('Escape');
  assert.deepEqual([switching(), aside.classList.contains('open')], [false, false]);

  const sheet = board.B.root.querySelector('#sheet');
  sw();
  press('n');
  assert.equal(opened.length, 2);
  sw();
  press('p');
  assert.equal(opened.length, 2);
  sw();
  press('u');
  assert.equal(opened.at(-1), '/_hub/');
  sw();
  press('2');
  press('n');
  assert.deepEqual([opened.at(-1), sheet.open], ['/ios/', false]);
  press('n');
  assert.equal(sheet.open, true);
  // Another dialog open (a side sheet left behind after a thread send) no longer blocks n n, which focuses the lanes
  // first and stacks New task; the open New task sheet does.
  sheet.close();
  dialog = {};
  focused = 0;
  press('n');
  press('n');
  assert.deepEqual([sheet.open, focused], [true, 1]);
  dialog = null;
  board.unmount();
});

test("h h on a desktop shows the shortcuts sheet listing each shortcut's keys, and h h again or Escape closes it; it stays shut from a text field, with a modifier, between other keys, or on a phone; another open dialog doesn't block it, and h h does nothing while it is open", () => {
  const page = fakePage(memoryStorage().localStorage);
  const { win } = page;
  const { Element } = miniDom(page.Target, win.document);
  win.Element = Element;
  const { body } = win.document;
  const aside = body.appendChild(new Element('aside'));
  const scrim = body.appendChild(new Element('div'));
  // No popup is ever open here (the stack's Escape asks for one), and motion is reduced so a sheet closes at once.
  const query = (sel) => (sel === ':popover-open' ? null : body.querySelector(sel));
  Object.assign(win.document, { getElementById: (id) => ({ sidebar: aside, sidebarScrim: scrim })[id] || null,
    querySelector: query, querySelectorAll: (sel) => body.querySelectorAll(sel) });
  const desktop = { matches: true };
  win.matchMedia = (q) => (q === '(hover: hover) and (pointer: fine)' ? desktop : Object.assign(new page.Target(), { matches: q === '(prefers-reduced-motion: reduce)' }));
  win.Sidebar.mount({ here: 'shop', data: { sites: [{ route: 'shop', title: 'Shop', board: true, icon: '' }] } });

  const field = body.appendChild(new Element('textarea'));
  const press = (key, ev = {}) => page.fire(win.document, 'keydown', { key, target: body, ...ev });
  const twice = (ev) => { press('h', ev); return press('h', ev); };
  const sheet = () => body.querySelector('#shortcutsSheet');

  assert.equal(twice().defaultPrevented, true);
  assert.equal(sheet().open, true);
  assert.deepEqual([...sheet().querySelectorAll('.sc-group')].map((g) => [g.querySelector('h3').textContent,
    [...g.querySelectorAll('.sc-row')].map((r) => [r.querySelector('.sc-what').firstChild.textContent, [...r.querySelectorAll('kbd')].map((k) => k.textContent).join(' ')])]), [
    ['Anywhere', [['Switch boards and pages', 's s'], ['This help', 'h h'], ['Close', 'Esc']]],
    ['On a board', [['New task', 'n n'], ['Search tasks', 'f f']]],
    ['Writing', [['Send', '↵'], ['Send all answers', '⌘ ↵'], ['New line', '⇧ ↵']]],
  ]);
  assert.equal(press('Escape').defaultPrevented, true);
  assert.equal(sheet(), null);
  twice();
  assert.ok(sheet());
  twice();
  assert.ok(sheet(), 'h h does nothing while the help is open');
  press('Escape');
  assert.equal(sheet(), null);

  twice({ target: field });
  twice({ metaKey: true });
  press('H', { shiftKey: true });
  press('H', { shiftKey: true });
  press('h');
  press('s');
  press('h');
  assert.equal(sheet(), null);
  const other = body.appendChild(new Element('dialog'));
  other.open = true;
  const lanes = body.appendChild(new Element('div'));
  let focused = 0;
  lanes.focus = () => { focused += 1; };
  win.document.querySelector = (sel) => (sel === '#lanes' ? lanes : query(sel));
  twice();
  assert.ok(sheet(), 'another open dialog no longer blocks h h');
  assert.deepEqual([focused, other.open], [1, true], 'the lanes took focus and the other sheet stayed');
  press('Escape');
  other.remove();
  desktop.matches = false;
  twice();
  assert.equal(sheet(), null);
});

// seen: card key → its readAt on the board, the read mark board/server.mjs keeps for every device.
// streaming: {open}, the shell's change stream as the view reads it (BoardView.create's streaming), or null for a board
// outside the shell.
function boardOnDom({ open = [], seen = {}, stored = [], filter = null, board, threads, notes = undefined, confirm = false, realDialogs = false, send = null, width = 390, streaming = null, pause = null, exit = null, poll = null, device = null }) {
  const { storage, localStorage } = memoryStorage(stored);
  const page = fakePage(localStorage);
  device?.onPage(page.win);
  page.win.innerWidth = width;
  const { Element } = miniDom(page.Target, page.win.document);
  const server = { board: { ...board, items: board.items.map((it) => (seen[it.key] ? { ...it, readAt: seen[it.key] } : it)) }, threads, notes };
  const sent = [];
  const confirms = [];
  const confirmLabels = [];
  const answers = { confirm };
  const confirmCards = [];
  page.win.BoardDialogs.confirm = async (text, labels) => { confirms.push(text); confirmLabels.push(labels?.ok ? { ok: labels.ok, cancel: labels.cancel } : undefined); confirmCards.push(labels); return answers.confirm; };
  const notices = [];
  page.win.BoardDialogs.notice = async (text) => { notices.push(text); };
  if (realDialogs) vm.runInContext(fs.readFileSync(new URL('./public/dialogs.js', import.meta.url), 'utf8'), page.win);
  const site = page.win.ClaudeSite.site;
  // The events POST answers with the board, as board/server.mjs does; send(kind, data, server) answers in its place.
  page.win.ClaudeSite.site = (r) => ({ ...site(r), send: async (kind, data) => { sent.push([kind, data]); return send ? send(kind, data, server) : { id: `e${sent.length}`, board: structuredClone(server.board) }; } });
  const posts = [];
  const gets = [];
  const downloads = [];
  const patched = [];
  // A draft saved answers with it as kept, at the server's time of the save, each later than the last, as shared/drafts.mjs
  // saveDraft does.
  let draftSaved = Date.parse('2026-11-13T12:00:00.000Z');
  page.win.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'https://mac.ts.net/');
    if (opts.method === 'POST' && u.pathname.endsWith('/api/drafts')) { posts.push([u.pathname, JSON.parse(opts.body)]); draftSaved = Math.max(draftSaved, ...Object.values(server.board?.drafts || {}).map((d) => Date.parse(d.at))) + 1; const at = new Date(draftSaved).toISOString(); return { ok: true, status: 200, json: async () => ({ ...JSON.parse(opts.body), at }) }; }
    if (opts.method === 'POST' && u.pathname === '/_hub/exit-orchestrator') { posts.push([u.pathname, JSON.parse(opts.body)]); return exit.answer(); }
    if (opts.method === 'POST' && u.pathname === '/_hub/poll') { posts.push([u.pathname, JSON.parse(opts.body)]); return poll(); }
    if (u.pathname === '/_hub/exit-orchestrator/board-a') return exit.stops ? exit.stops() : { ok: true, status: 200, json: async () => ({ busy: false, task: null, helpers: [] }) };
    if (opts.method === 'POST') { posts.push([u.pathname, JSON.parse(opts.body)]); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    gets.push(u.pathname);
    // A board with a version answers 304 to a request naming it, as board/server.mjs does.
    if (u.pathname.endsWith('/api/board') && server.board.version && opts.headers?.['if-none-match'] === `"${server.board.version}"`) return { ok: false, status: 304, json: async () => { throw new Error('a 304 has no body'); } };
    // A reload naming a version the server holds gets a patch from it, as board/server.mjs answerBoard does.
    const since = u.pathname.endsWith('/api/board') && server.held?.[u.searchParams.get('since')];
    if (since) {
      const at = u.searchParams.get('since');
      patched.push(at);
      const patch = boardPatch(since, server.board, { from: server.heldThreads?.[at] || {}, to: server.threads || {} }, { from: server.heldNotes?.[at] || {}, to: server.notes || {} });
      return { ok: true, status: 200, json: async () => structuredClone(patch), text: async () => JSON.stringify(patch) };
    }
    if (u.pathname.endsWith('/api/board')) downloads.push(server.board.version);
    if (u.pathname.endsWith('/api/sync')) return { ok: true, status: 200, json: async () => structuredClone(syncOf(server.board, u.searchParams.get('cards'), server.threads, server.notes)) };
    // A topic's resolved questions, as board/server.mjs GET /api/questions answers: server.resolvedOf(topic) lists them.
    if (u.pathname.endsWith('/api/questions')) return { ok: true, status: 200, json: async () => ({ questions: server.resolvedOf?.(u.searchParams.get('topic')) ?? [] }) };
    if (u.pathname.endsWith('/api/done')) return { ok: true, status: 200, json: async () => structuredClone(server.done(u.searchParams)) };
    // A typed outside blocker's check, as board/server.mjs /api/blocker answers it: server.blocker(params) gives the answer.
    if (u.pathname.endsWith('/api/blocker')) { const answer = server.blocker(u.searchParams); return { ok: !answer.error, status: answer.error ? 400 : 200, json: async () => answer }; }
    // What the logs a page holds gained, as board/logs-since.mjs answers: server.logs(held) gives it.
    if (u.pathname.endsWith('/api/logs')) return server.logs ? { ok: true, status: 200, json: async () => structuredClone(server.logs(JSON.parse(u.searchParams.get('held')))) } : { ok: false, status: 404 };
    // The board's skills, or why it can't list them, as board/server.mjs /api/skills answers.
    if (u.pathname.endsWith('/api/skills')) return { ok: !server.skills.error, status: server.skills.error ? 409 : 200, text: async () => JSON.stringify(server.skills) };
    // The sent check answers whether the board holds a send, as board/server.mjs /api/sent does: server.recorded lists the sendIds it holds.
    if (u.pathname.endsWith('/api/sent')) return { ok: true, status: 200, json: async () => ({ recorded: (server.recorded || []).includes(u.searchParams.get('id')) }) };
    const body = u.pathname.endsWith('/api/board') ? server.board : server.threads[u.searchParams.get('key')] || [];
    return { ok: true, status: 200, json: async () => structuredClone(body), text: async () => JSON.stringify(body) };
  };
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = page.win.BoardView.markup({ title: 'A' });
  let signalled = null;
  let grown = null;
  const view = page.win.BoardView.create(root, 'https://mac.ts.net/board-a', { signal: (fn) => { signalled = fn; return () => {}; }, grew: (fn) => { grown = fn; return () => {}; }, ...(streaming ? { streaming: () => streaming.open } : {}), ...(pause ? { pause: () => pause.now } : {}) });
  view.mount();
  // open: the cards the owner has already opened in this page.
  for (const key of open) view.B.state.openItems.add(key);
  // The board filter starts with every box checked; filter names the unchecked ones the owner already set.
  if (filter) view.B.state.boardFilter = filter;
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  const change = async (next) => { Object.assign(server, next); signalled(); await settle(); };
  // A log the page holds gained something.
  const grew = async () => { grown(); await settle(); };
  return { page, root, view, settle, change, grew, sent, confirms, confirmLabels, confirmCards, answers, notices, posts, gets, downloads, patched, server, storage, doc: page.win.document };
}
// The work card an ask became (from_ask; docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md).
const askCard = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [] });
const boardOf = (items) => ({ title: 'A', generatedAt: '2026-10-30T10:00:00.000Z', items, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
const workCard = (id, extra) => {
  const it = { key: `w/${id}`, id, kind: 'work', lane: 'todo', title: `Work ${id}`, ref: id, internal: true, wave: { slug: 'w1', title: 'W' }, deps: [], manualSteps: [], othersAt: [], ...extra };
  // The server sends a staged or ready card with that stored phase (domain.mjs).
  if (it.staging || it.ready) it.storedPhase = it.staging ? 'staging' : 'ready';
  return { footer: footerOf({ blockedBy: [], ...it }), ...it };
};

// docs/adr/2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md
test("an idle open board asks the host nothing while the change stream is open: its 15 s check runs only while the stream is down, the change signal brings a new GitHub check, and no asks watch polls", async () => {
  const stream = { open: true };
  const board = { ...boardOf([workCard('T1')]), version: 'v1', checks: { at: '2026-10-30T10:00:00.000Z' } };
  const b = boardOnDom({ board, threads: {}, streaming: stream });
  await b.settle();
  // The 30 s count-up (ui-progress-bar.js recount) reads the page's elements.
  b.page.win.document.querySelectorAll = () => [];
  const asked = b.gets.length;
  assert.equal(b.page.left().watches, 0, 'no asks watch');
  for (let minute = 0; minute < 5; minute++) for (const ms of [5000, 15000, 15000]) b.page.runIntervals(ms);
  await b.settle();
  assert.deepEqual(b.gets.slice(asked), [], 'five idle minutes with the stream open ask nothing');
  await b.change({ board: { ...board, checks: { at: '2026-10-30T10:01:00.000Z' }, version: 'v2' } });
  assert.deepEqual([boardGets(b), b.downloads], [2, ['v1', 'v2']], 'the change signal brings the landed check');
  stream.open = false;
  b.page.runIntervals(15000);
  await b.settle();
  assert.equal(boardGets(b), 3, 'with the stream down the 15 s check reloads');
  b.view.unmount();
});

// [The ↻ runs the hub's GitHub check and wakes no one](../docs/adr/2026-12-30-1618-the-github-refresh-runs-the-hubs-check.md)
// A board last checked 30 minutes before NOW, whose ↻ asks a hub that answers only what answer(reply) is told, or
// fail() fails the oldest ask. landed(at) is the board once the hub's check has written it.
async function githubBoard() {
  const asks = [];
  const poll = () => new Promise((resolve, reject) => { asks.push({ resolve, reject }); });
  const board = { ...boardOf([workCard('R1', { lane: 'review' })]), version: 'v1', checks: { at: new Date(NOW - 30 * 60000).toISOString(), every: 5 } };
  const b = boardOnDom({ board, threads: {}, poll, streaming: { open: true } });
  await b.settle();
  const line = () => b.root.querySelector('.lane-github').textContent.trim();
  const button = () => b.root.querySelector('[data-check-github]');
  const tap = async () => { b.page.fire(b.root, 'click', { target: button() }); await b.settle(); };
  const asked = () => b.posts.filter(([p]) => p === '/_hub/poll').map(([, body]) => body);
  const landed = (at = NOW) => ({ ...board, checks: { at: new Date(at).toISOString(), every: 5 }, version: `v${at}` });
  const answer = async (reply, { status = 200, headers = {} } = {}) => {
    asks.shift().resolve({ ok: status < 400, status, headers: { get: (name) => headers[name] ?? null }, json: async () => reply });
    await b.settle();
  };
  const fail = async () => { asks.shift().reject(new TypeError('Load failed')); await b.settle(); };
  const checked = { checked: ['board-a'], unread: {}, failed: [] };
  // ms later, with the retry clock's look then run.
  const later = async (ms) => { b.page.advance(ms); b.page.runTimers(250); await b.settle(); };
  return { b, line, button, tap, asked, landed, answer, fail, checked, later };
}
const spins = (button) => button.classList.contains('spinning') && button.getAttribute('aria-disabled') === 'true';

test("a tap on the GitHub ↻ asks the hub for one check and adds no event, a second tap joins it, and Checking… ends as it lands", async () => {
  const g = await githubBoard();
  assert.match(g.line(), /30 min/);
  await g.tap();
  await g.tap();
  assert.deepEqual([g.asked(), g.b.sent], [[{ flush: false }], []], 'one check, and nothing that wakes the orchestrator');
  assert.match(g.line(), /Checking…/);
  assert.ok(spins(g.button()));
  g.b.server.board = g.landed();
  await g.answer(g.checked);
  assert.match(g.line(), /now/);
  assert.ok(!spins(g.button()));
  await g.tap();
  assert.equal(g.asked().length, 2, 'the next tap asks again');
  // The board's change signal can bring the check before the hub answers: the line says so at once.
  await g.b.change({ board: g.landed(NOW + 1000) });
  assert.doesNotMatch(g.line(), /Checking…/);
  assert.ok(!spins(g.button()));
  await g.answer(g.checked);
  assert.doesNotMatch(g.line(), /Checking…|retrying/);
  g.b.view.unmount();
});

test("a hub out of reach turns the ↻ red and pulsing, and the check is asked for again by itself until it answers", async () => {
  const g = await githubBoard();
  await g.tap();
  await g.fail();
  assert.match(g.line(), /retrying…/);
  assert.ok(g.button().classList.contains('changing') && g.button().classList.contains('retrying'));
  assert.ok(!spins(g.button()), 'and a tap tries now');
  assert.doesNotMatch(g.line(), /Claude/);
  await g.later(500);
  assert.equal(g.asked().length, 1);
  await g.later(600);
  assert.equal(g.asked().length, 2, 'a second after the first try it goes again');
  // The hub restarting turns it away: still not a refusal.
  await g.answer({ error: 'Restarting.' }, { status: 503, headers: { 'x-kickflip-restarting': '1' } });
  assert.match(g.line(), /retrying…/);
  await g.tap();
  assert.equal(g.asked().length, 3);
  g.b.server.board = g.landed();
  await g.answer(g.checked);
  assert.match(g.line(), /now/);
  assert.ok(!g.button().classList.contains('retrying'));
  await g.later(60_000);
  assert.equal(g.asked().length, 3, 'nothing goes on retrying');
  g.b.view.unmount();
});

test("GitHub's limit and GitHub's own answer read on the line in red, never naming Claude, until a later check lands", async () => {
  const g = await githubBoard();
  const unread = (why) => ({ ...g.checked, checked: [], unread: { 'board-a': { at: new Date(NOW).toISOString(), ...why } } });
  const red = () => g.b.root.querySelector('.lane-github .github').classList.contains('failed');
  await g.tap();
  await g.answer(unread({ limited: new Date(2026, 10, 13, 14, 40).toISOString() }));
  assert.match(g.line(), /GitHub’s limit is reached, back at 2:40 pm/);
  assert.ok(red() && !spins(g.button()));
  await g.tap();
  await g.answer(unread({ reason: "o/r#7: Could not resolve to a PullRequest with the number of 7." }));
  assert.match(g.line(), /o\/r#7: Could not resolve to a PullRequest with the number of 7\./);
  assert.doesNotMatch(g.line(), /Claude|limit/);
  await g.b.change({ board: g.landed(NOW + 1000) });
  assert.ok(!red());
  assert.doesNotMatch(g.line(), /PullRequest/);
  g.b.view.unmount();
});

test("a check that didn't reach the board, or one the hub refuses, says why", async () => {
  const g = await githubBoard();
  await g.tap();
  await g.answer({ checked: [], failed: ['github-state.json is unreadable'] });
  assert.match(g.line(), /github-state\.json is unreadable/);
  await g.tap();
  await g.answer({ error: 'This host only.' }, { status: 403 });
  assert.match(g.line(), /retrying…/, 'signed out is no refusal');
  await g.tap();
  await g.answer({ error: 'Send JSON.' }, { status: 400 });
  assert.match(g.line(), /Send JSON\./);
  await g.later(60_000);
  assert.equal(g.asked().length, 3, 'a refusal ends the tries');
  g.b.view.unmount();
});

test('a page runs its repaints from one 15 s timer: a 30 s job runs every second beat, and the down-check runs only while the stream is down', () => {
  const page = fakePage(memoryStorage().localStorage);
  const stream = { open: true };
  const runs = [];
  const view = page.win.BoardView.page(new page.El(), 'https://mac.ts.net/board-a', (B) => {
    B.tick(() => runs.push('each'));
    B.tick(() => runs.push('second'), 2);
    B.whileDown(() => stream.open, () => runs.push('down'));
  });
  view.mount();
  assert.equal(page.left().intervals, 1, 'one page timer');
  page.runIntervals(15000);
  page.runIntervals(15000);
  assert.deepEqual(runs, ['each', 'each', 'second']);
  stream.open = false;
  page.runIntervals(15000);
  assert.deepEqual(runs.slice(3), ['each', 'down']);
  view.unmount();
  assert.equal(page.left().intervals, 0);
});

// docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md
test("the board reloads naming the version it shows, so an unchanged board downloads nothing, and a tap's own change signal finds the POST's board current: one tap, one download", async () => {
  const T1 = workCard('T1', { bumpable: true, sortAt: '2026-10-01T00:00:00.000Z', order: 0 });
  const T2 = workCard('T2', { bumpable: true, sortAt: '2026-10-02T00:00:00.000Z', order: 1 });
  const first = { ...boardOf([T1, T2]), version: 'v1' };
  const bumped = { ...boardOf([{ ...T2, bumpedAt: '2026-10-30T10:00:00.000Z' }, T1]), generatedAt: '2026-10-30T10:00:01.000Z', version: 'v2' };
  const b = boardOnDom({ board: first, threads: {}, send: (kind, data, server) => { server.board = bumped; return { id: 'e1', board: structuredClone(bumped) }; } });
  await b.settle();
  const order = () => b.root.querySelectorAll('.lane[data-lane="todo"] details.item').map((el) => el.dataset.key);
  assert.deepEqual([b.downloads, order()], [['v1'], ['w/T1', 'w/T2']]);
  await b.change({});
  assert.deepEqual([boardGets(b), b.downloads, order()], [2, ['v1'], ['w/T1', 'w/T2']], 'the reload answers 304 and the board stays');
  b.page.fire(b.root, 'click', { target: bumpItem(b, 'w/T2') });
  await b.settle();
  assert.deepEqual(order(), ['w/T2', 'w/T1']);
  await b.change({});
  assert.deepEqual([b.sent.map(([k]) => k), boardGets(b), b.downloads, order()], [['card-bump'], 3, ['v1'], ['w/T2', 'w/T1']], "the tap's change signal downloads nothing");
  await b.change({ board: { ...bumped, title: 'Renamed', version: 'v3' } });
  assert.deepEqual([b.downloads, b.root.querySelector('.top h1').textContent], [['v1', 'v3'], 'Renamed']);
  b.view.unmount();
});

// docs/adr/2026-11-04-0332-the-board-sends-per-card-patches.md
test("a changed board comes as a patch from the version on screen, a reload's and a tap's alike, and the board draws the patched cards", async () => {
  const T1 = workCard('T1', { bumpable: true, sortAt: '2026-10-01T00:00:00.000Z', order: 0 });
  const T2 = workCard('T2', { bumpable: true, sortAt: '2026-10-02T00:00:00.000Z', order: 1 });
  const v1 = { ...boardOf([T1, T2]), version: 'v1' };
  const v2 = { ...boardOf([{ ...T1, title: 'Renamed T1' }, T2]), generatedAt: '2026-10-30T10:00:01.000Z', version: 'v2' };
  const v3 = { ...boardOf([{ ...T2, bumpedAt: '2026-10-30T10:00:02.000Z' }, { ...T1, title: 'Renamed T1' }]), generatedAt: '2026-10-30T10:00:02.000Z', version: 'v3' };
  const b = boardOnDom({ board: v1, threads: {}, send: (kind, data, server) => { server.board = v3; return { id: 'e1', board: structuredClone(boardPatch(server.held[data.since], v3)) }; } });
  b.server.held = { v1, v2 };
  await b.settle();
  const order = () => b.root.querySelectorAll('.lane[data-lane="todo"] details.item').map((el) => el.dataset.key);
  const title = (key) => b.root.querySelector(`details.item[data-key="${key}"]`).textContent;
  await b.change({ board: v2 });
  assert.deepEqual([b.downloads, b.patched, b.view.B.state.board.version], [['v1'], ['v1'], 'v2']);
  assert.match(title('w/T1'), /Renamed T1/);
  b.page.fire(b.root, 'click', { target: bumpItem(b, 'w/T2') });
  await b.settle();
  assert.deepEqual([b.sent.map(([k, d]) => [k, d.since]), b.view.B.state.board.version, order()], [[['card-bump', 'v2']], 'v3', ['w/T2', 'w/T1']]);
  b.view.unmount();
});

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test('a tap anywhere on an asleep board, refresh included, asks the hub for nothing, and the header keeps reading the age of the data while its title says asleep, then starting until it listens', async () => {
  const b = boardOnDom({ board: { ...boardOf([workCard('A1')]), orchestrator: 'asleep' }, threads: {} });
  await b.settle();
  const status = () => b.root.querySelector('#status').textContent;
  const title = () => b.root.querySelector('#status .fresh').getAttribute('title');
  assert.equal(status(), 'now');
  assert.match(title(), /^Asleep/);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#refresh') });
  assert.equal(status(), 'now');
  assert.match(title(), /^Asleep/, 'the header says starting only when the server does');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('.lane') });
  b.page.fire(b.root, 'submit', { target: b.root });
  await b.settle();
  assert.deepEqual(b.posts.filter(([p]) => p === '/_hub/wake'), []);
  await b.change({ board: { ...b.view.B.state.board, orchestrator: 'starting' } });
  assert.match(title(), /^Starting/);
  await b.change({ board: { ...b.view.B.state.board, orchestrator: 'awake' } });
  assert.doesNotMatch(title(), /^Starting/);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#refresh') });
  await b.settle();
  assert.equal(b.posts.filter(([p]) => p === '/_hub/wake').length, 0);
  await b.change({ board: { ...b.view.B.state.board, orchestrator: 'deaf' } });
  assert.equal(status(), 'now');
  assert.match(title(), /^Claude not listening/);
  assert.equal(b.root.querySelector('#status .fresh').getAttribute('class'), 'fresh', 'never coloured');
  b.view.unmount();
});

test("an open card shows its workflow buttons below a final details line of GitHub links, and colours orange the control that clears the card's action: Questions links to its first question, a grill whose brief the orchestrator owes reads briefing grill… in its planner's blue", async () => {
  const draft = { state: 'OPEN', isDraft: true, number: 7, url: 'https://github.com/o/r/pull/7', checks: { state: 'pass' } };
  const ready = { ...draft, isDraft: false };
  const install = { url: 'itms-services://?action=download-manifest&url=https://m/x/manifest.plist', label: null, older: false };
  const asking = { questions: { first: 'q7', open: 1, state: 'open' } };
  const cards = [
    workCard('A1', { ...asking, action: { kind: 'questions', url: 'questions.html#q7', label: 'Answer 1 question' } }),
    workCard('A2', { bumpable: true }),
    workCard('A3', { grilling: true, planning: { words: 'briefing grill…', briefing: true } }),
    workCard('A4', { lane: 'done' }),
    workCard('A5', { ...asking, ownerBlock: { until: null }, holdable: true, action: null }),
    workCard('P1', { ...asking, action: { kind: 'pick', url: 'questions.html#q7', label: 'Prototypes ready: pick an option' } }),
    workCard('D1', { lane: 'review', pr: draft, hasNotes: true, install, action: { kind: 'ready', url: draft.url, label: 'Tap Ready on GitHub' } }),
    workCard('R1', { lane: 'review', pr: ready, install }),
    workCard('S1', { lane: 'review', pr: ready, manualSteps: ['Run the backfill'], action: { kind: 'steps', url: '#selectedCard=w%2FS1', label: 'Run the manual steps, then merge' } }),
    workCard('M1', { lane: 'review', pr: ready, action: { kind: 'merge', url: '#selectedCard=w%2FM1', label: 'Merge' } }),
  ];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  assert.doesNotMatch(b.root.innerHTML, /\u2197/);
  const links = [...b.root.querySelectorAll('.external-links a')];
  assert.ok(links.length);
  for (const link of links) {
    assert.equal(link.querySelectorAll('svg.link-arrow').length, 1);
    assert.equal(link.querySelector('svg.link-arrow').getAttribute('aria-hidden'), 'true');
  }
  const row = (key) => b.root.querySelector(`details.item[data-key="${key}"] .detail`);
  const labels = (els) => els.map((el) => el.textContent.trim());
  const shown = (key) => ['.action-row.workflow a, .action-row.workflow button', '.external-links a', '.actions .resolves, .actions .asks, .external-links .resolves, form[data-reply] .resolves'].map((selector) => labels(row(key)?.querySelectorAll(selector) || []));
  assert.deepEqual(Object.fromEntries(cards.map((c) => [c.key, shown(c.key)])), {
    'w/A1': [['Questions'], [], ['Questions']],
    'w/A2': [['Questions'], [], []],
    'w/A3': [['Questions'], [], []],
    'w/A4': [[], [], []],
    'w/A5': [['Unblock', 'Questions'], [], ['Questions']],
    'w/P1': [['Questions'], [], ['Questions']],
    'w/D1': [['Notes'], ['Review draft on GitHub'], ['Review draft on GitHub']],
    'w/R1': [[], ['Review on GitHub'], []],
    'w/S1': [[], ['Review on GitHub'], ['Review on GitHub']],
    'w/M1': [['Merge'], ['Review on GitHub'], ['Merge']],
  });
  assert.equal(row('w/A1').querySelector('button.button').dataset.questions, 'q7');
  const external = row('w/D1').querySelector('.grid .external-links');
  assert.deepEqual(external.querySelectorAll('a').map((a) => a.getAttribute('href')), [draft.url]);
  assert.equal(external.textContent, 'Review draft on GitHub ');
  const notes = row('w/D1').querySelector('.action-row.workflow a');
  assert.deepEqual([notes.textContent, notes.getAttribute('href'), notes.getAttribute('class')], ['Notes', 'notes.html?item=w%2FD1', 'button']);
  assert.equal(external.parentNode.children.at(-1), external);
  assert.equal(b.root.querySelector('.action-row.external'), null);
  assert.equal(row('w/D1').querySelector('.actions a[target="_blank"]'), null);
  assert.equal(row('w/R1').querySelector('.external-links .resolves'), null);
  assert.match(b.root.querySelector('details.item[data-key="w/A3"] summary .line3.sub.agent').textContent, /^briefing grill…$/);
  assert.ok(b.root.querySelector('details.item[data-key="w/A3"] summary .line3.planner'), 'a planner’s blue while its brief is written too');
  assert.equal(b.root.querySelector('details.item[data-key="w/A2"] summary .line3.planner'), null);
});

// docs/adr/2026-11-05-0430-the-eye-and-fire-send-their-request-at-once.md
test("the thread's Prototype and Grill send their request at once: nothing typed sends the bare request, typed text goes with it, and no toggle or hint remains", async () => {
  const cards = [workCard('A1'), workCard('A2', { prototyping: true })];
  const b = boardOnDom({ open: ['w/A1'], board: boardOf(cards), threads: { 'w/A1': [] } });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/A1"]');
  const eye = () => form().querySelector('button[data-proto]');
  const fire = () => form().querySelector('button[data-grill]');
  const box = () => form().querySelector('textarea');
  const tap = async (button, text = '') => { box().value = text; b.page.fire(b.root, 'click', { target: button }); await b.settle(); };
  const send = async (text) => { box().value = text; b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('button[data-nth="0"]') }); await b.settle(); };
  assert.equal(box().getAttribute('placeholder'), 'Reply in this thread…');
  assert.equal(form().querySelector('[data-hint]'), null);
  assert.deepEqual([eye().getAttribute('aria-pressed'), fire().getAttribute('aria-pressed')], [null, null]);
  await tap(eye());
  await tap(fire(), 'Ask about the colours');
  assert.equal(box().value, '', 'the draft clears');
  await send('Just a reply');
  assert.deepEqual(sentNoIds(b), [
    ['prototype-request', { key: 'w/A1' }], ['grill-more', { key: 'w/A1', text: 'Ask about the colours' }], ['item-message', { key: 'w/A1', text: 'Just a reply', intent: 'reply' }],
  ]);
  b.view.unmount();
});

// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
test("/name at the start of a thread's message sends the skill and the words after it; a name the board has no skill of, or a list it can't read, sends nothing, says so and keeps the words; anywhere else it is text", async () => {
  const b = boardOnDom({ open: ['w/A1'], board: boardOf([workCard('A1')]), threads: { 'w/A1': [] } });
  b.server.skills = { skills: ['grill-me', 'tdd'], descriptions: { tdd: 'Test first.' } };
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/A1"]');
  const box = () => form().querySelector('textarea');
  const toast = () => b.root.querySelectorAll('.toast').at(-1)?.textContent;
  const send = async (text, nth = 0) => { box().value = text; b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelectorAll('.send-actions button')[nth] }); await b.settle(); };
  await send('/grill-me weekly or monthly?');
  assert.equal(box().value, '', 'the draft clears');
  await send('/tdd', 1);
  await send('Look at /tdd first', 1);
  const ran = [
    ['skill-run', { key: 'w/A1', skill: 'grill-me', text: 'weekly or monthly?' }], ['skill-run', { key: 'w/A1', skill: 'tdd' }],
    ['item-message', { key: 'w/A1', text: 'Look at /tdd first', intent: 'reply' }],
  ];
  assert.deepEqual(sentNoIds(b), ran);
  for (const name of ['grill', 'nope']) {
    await send(`/${name} the flow`);
    assert.deepEqual([box().value, toast()], [`/${name} the flow`, `/${name} not found, message not sent`]);
  }
  b.server.skills = { error: 'Claude couldn’t list its skills' };
  await send('/tdd the flow');
  assert.deepEqual([box().value, toast()], ['/tdd the flow', 'Couldn’t run /tdd: Claude couldn’t list its skills']);
  assert.deepEqual(sentNoIds(b), ran, 'nothing more was sent');
  b.view.unmount();
});

test('/name at the start of a New task files it with that skill; an unknown name keeps the box open with its words and says so there', async () => {
  const b = boardOnDom({ board: boardOf([]), threads: {} });
  b.server.skills = { skills: ['tdd'] };
  await b.settle();
  const form = b.root.querySelector('#askForm');
  const sheet = b.root.querySelector('#sheet');
  const send = async (text, intent = 'discuss') => {
    if (!sheet.open) b.page.fire(b.root.querySelector('#compose'), 'click');
    b.root.querySelector('#askText').value = text;
    b.page.fire(form, 'submit', { target: form, submitter: form.querySelector(`button[data-intent="${intent}"]`) });
    await b.settle();
    b.page.runTimers(180);
    await b.settle();
  };
  await send('/grill the flow');
  assert.deepEqual([sheet.open, b.root.querySelector('#askText').value, sheet.querySelector('.toast').textContent, b.sent.length],
    [true, '/grill the flow', '/grill not found, message not sent', 0]);
  await send('/tdd the parser', 'quick');
  assert.equal(sheet.open, false);
  await send('/tdd');
  assert.deepEqual(sentNoIds(b), [['ask', { text: 'the parser', skill: 'tdd' }], ['ask', { text: '', skill: 'tdd' }]]);
  b.view.unmount();
});

// docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
test("a Todo card's Start is in its thread box: enabled while the card owes it; once it is staged or ready it is a quiet Cancel that sends card-cancel at once with no confirm, following each board load; its action row has none", async () => {
  const asking = { buildable: false, questions: { first: 'q7', open: 1, state: 'open' }, action: { kind: 'questions', url: 'questions.html#q7', label: 'Answer 1 question' } };
  const cards = [workCard('Q1', asking), workCard('S1', { staging: true }), workCard('R1', { buildable: true, ready: true })];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: { 'w/Q1': [], 'w/S1': [], 'w/R1': [] }, confirm: true });
  await b.settle();
  const second = (key) => b.root.querySelector(`form[data-reply="${key}"] button[type="submit"]`);
  const shape = (key) => [second(key).textContent.replace(/⌥↵$/, ''), second(key).getAttribute('class') || '', second(key).disabled];
  assert.deepEqual([shape('w/Q1'), shape('w/S1'), shape('w/R1')], [['Start', 'build', false], ['Cancel', '', false], ['Cancel', '', false]]);
  assert.ok(b.root.querySelector('form[data-reply="w/R1"] button[data-intent="reply"]'));
  const form = b.root.querySelector('form[data-reply="w/S1"]');
  b.page.fire(b.root, 'submit', { target: form, submitter: second('w/S1') });
  await b.settle();
  assert.deepEqual(b.confirms, [], 'no confirm');
  assert.deepEqual(sentNoIds(b), [['card-cancel', { key: 'w/S1' }]]);
  await b.change({ board: boardOf([workCard('Q1', { buildable: true, ready: true }), cards[1], cards[2]]) });
  assert.deepEqual(shape('w/Q1'), ['Cancel', '', false]);
  b.view.unmount();
});

test("a thread's request words show only while its card is in Todo, and stay live once it is staged or ready", async () => {
  const cards = [workCard('T1'), workCard('S1', { staging: true }), workCard('Y1', { ready: true }), workCard('P1', { lane: 'progress' }), workCard('R1', { lane: 'review' })];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: { 'w/T1': [], 'w/S1': [], 'w/Y1': [], 'w/P1': [], 'w/R1': [] } });
  await b.settle();
  const row = (key) => {
    const el = b.root.querySelector(`[data-thread="${key}"]`);
    return [el.dataset.requestWords, [...el.querySelectorAll('.request-row button')].map((x) => x.disabled).join()];
  };
  assert.deepEqual([row('w/T1'), row('w/S1'), row('w/Y1'), row('w/P1'), row('w/R1')],
    [['shown', 'false,false,false'], ['shown', 'false,false,false'], ['shown', 'false,false,false'], ['hidden', 'false,false,false'], ['hidden', 'false,false,false']]);
  assert.equal(b.root.querySelectorAll('[data-thread="w/P1"] button[data-intent="reply"]').length, 1, 'send stays');
  b.view.unmount();
});

// docs/adr/2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md
test('the New task sheet has two buttons and no Send: Discuss (↵) sends the ask and Start (⌥↵) sends it with quick: true; ⌘↵ and Ctrl+↵ send as ↵ does', async () => {
  const b = boardOnDom({ board: boardOf([]), threads: {} });
  await b.settle();
  const form = b.root.querySelector('#askForm');
  const buttons = () => [...form.querySelectorAll('button[type="submit"]')].map((el) => [el.dataset.intent, el.textContent]);
  assert.deepEqual(buttons(), [['quick', 'Start⌥↵'], ['discuss', 'Discuss↵']]);
  assert.deepEqual([...form.querySelectorAll('button[type="submit"]')].map((el) => el.getAttribute('class')), ['resolves', 'primary'], 'Start is always orange here');
  assert.equal(form.querySelector('.ask-seg'), null);
  const send = async (text, submitter) => {
    b.root.querySelector('#askText').value = text;
    b.page.fire(form, 'submit', { target: form, submitter: form.querySelector(`button[data-intent="${submitter}"]`) });
    await b.settle();
  };
  await send('Plain task', 'discuss');
  await send('Quick task', 'quick');
  assert.deepEqual(sentNoIds(b), [['ask', { text: 'Plain task' }], ['ask', { text: 'Quick task', quick: true }]]);
  const pressed = [];
  form.requestSubmit = (s) => pressed.push(s?.dataset.intent ?? null);
  const box = b.root.querySelector('#askText');
  const key = (ev) => b.page.fire(box, 'keydown', { key: 'Enter', target: box, ...ev }).defaultPrevented;
  assert.deepEqual([key({ metaKey: true }), key({ ctrlKey: true }), key({ altKey: true }), key({}), key({ shiftKey: true })], [true, true, true, false, false]);
  assert.deepEqual(pressed, ['discuss', 'discuss', 'quick']);
  // docs/adr/2026-12-21-0400-enter-sends-and-shift-enter-adds-a-line.md
  const coarse = b.page.win.matchMedia;
  b.page.win.matchMedia = (q) => Object.assign(coarse(q), { matches: q === '(hover: hover) and (pointer: fine)' });
  assert.deepEqual([key({}), key({ shiftKey: true })], [true, false]);
  assert.deepEqual(pressed.slice(3), ['discuss']);
  b.view.unmount();
});

// docs/adr/2026-11-15-0730-each-question-has-the-threads-request-row.md
test("the New task box has the thread's request words spread under its text box, the attach icon inside the box; each sends the task at once with its request", async () => {
  const b = boardOnDom({ board: boardOf([]), threads: {} });
  await b.settle();
  const form = b.root.querySelector('#askForm');
  assert.deepEqual(form.querySelector('.note-tools').children.map((c) => c.getAttribute('class')), ['pending-files', 'request-row']);
  assert.deepEqual(form.querySelector('.note-tools .request-row').children.map((c) => c.getAttribute('title')), ['Ask for a grill', 'Ask for prototypes', 'Ask for a visual']);
  assert.deepEqual(form.querySelector('.request-row').children.map((c) => c.textContent), ['Grill⌥G', 'Prototype⌥P', 'Visual⌥V']);
  assert.ok(form.querySelector('.dz .attach'));
  assert.equal(form.querySelector('.request-row .attach'), null);
  const tap = async (text, sel) => {
    b.page.fire(b.root.querySelector('#compose'), 'click');
    b.root.querySelector('#askText').value = text;
    b.page.fire(b.root, 'click', { target: form.querySelector(sel) });
    await b.settle();
    b.page.runTimers(180);
    await b.settle();
  };
  await tap('Show the header', '[data-proto]');
  assert.equal(b.root.querySelector('#sheet').open, false);
  await tap('Ask me about the footer', '[data-grill]');
  await tap('Draw the queue', '[data-visual]');
  await tap('', '[data-visual]');
  assert.deepEqual(sentNoIds(b), [
    ['ask', { text: 'Show the header', request: 'prototype' }], ['ask', { text: 'Ask me about the footer', request: 'grill' }],
    ['ask', { text: 'Draw the queue', request: 'visual' }],
  ]);
  b.view.unmount();
});

// docs/adr/2026-11-14-2350-a-new-task-shows-at-once-in-the-new-strip-as-sending.md
// The New strip's rows the page hasn't sent yet, as read: the task's text and what follows its time.
const askOut = (b) => b.root.querySelectorAll('#newStrip .new-entry[data-send]').map((el) => [el.querySelector('.new-msg').textContent, dotted(el.querySelector('.new-line').textContent).slice(1).join(' · ')]);
const askFoot = (el) => dotted(el.querySelector('.new-line').textContent);
// Opens the New task box, types text and taps the button of intent; the box's close animation runs out.
async function askTap(b, text, intent) {
  const form = b.root.querySelector('#askForm');
  b.page.fire(b.root.querySelector('#compose'), 'click');
  b.root.querySelector('#askText').value = text;
  const button = form.querySelector(`button[data-intent="${intent}"]`);
  b.page.fire(form, 'submit', { target: form, submitter: button });
  await b.settle();
  b.page.runTimers(180);
  await b.settle();
  return button;
}
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
test("a New task sent with a request reads that request in its New strip row from the tap, as one sent without reads none", async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send });
  await b.settle();
  const form = b.root.querySelector('#askForm');
  const tap = async (text, sel) => {
    b.page.fire(b.root.querySelector('#compose'), 'click');
    b.root.querySelector('#askText').value = text;
    b.page.fire(b.root, 'click', { target: form.querySelector(sel) });
    await b.settle();
    b.page.runTimers(180);
    await b.settle();
  };
  await tap('Ask me about the footer', '[data-grill]');
  await tap('Draw the queue', '[data-visual]');
  await askTap(b, 'Fix the header', 'quick');
  assert.deepEqual(askOut(b), [['Ask me about the footer', 'Grill requested · sending…'], ['Draw the queue', 'Visual requested · sending…'], ['Fix the header', 'sending…']]);
  b.view.unmount();
});
const recorded = (id, at, text, sendId) => { const it = newAsk(id, at, 'waiting', text); return { ...it, ask: { ...it.ask, askedAt: at, sendId } }; };
test("Start or Discuss in the New task box closes it at once, its button never waiting, and the task joins the end of the New strip reading <time> · sending…; tasks go one at a time in order under send ids, and the board's own row, matched by its send id, takes each one's place reading <time> · waiting…", async () => {
  const sends = heldSends();
  const older = newAsk('a0', '2026-11-13T09:00:00.000Z');
  const b = boardOnDom({ board: boardOf([older]), threads: {}, send: sends.send });
  await b.settle();
  const sheet = b.root.querySelector('#sheet');
  const implement = await askTap(b, 'Fix the header', 'quick');
  assert.deepEqual([sheet.open, waitState(implement), b.root.querySelector('#askText').value], [false, IDLE, '']);
  assert.deepEqual(askOut(b), [['Fix the header', 'sending…']]);
  const [stored] = JSON.parse(b.storage.get(OUTBOX));
  const row = b.root.querySelector(`#newStrip .new-entry[data-send="${stored.sendId}"]`);
  assert.equal(row.querySelector('.new-time').textContent, b.page.win.BoardUI.time(stored.ts), 'the time leads the footer');
  assert.deepEqual(b.root.querySelectorAll('#newStrip .new-entry').map((el) => el.dataset.new), ['a0', stored.sendId], 'at the end of the strip');
  assert.equal(b.root.querySelector('#newStrip summary .count').textContent, '2');
  assert.equal(row.querySelectorAll('button[data-edit]').length, 0);

  await askTap(b, 'Dark mode', 'discuss');
  assert.deepEqual([askOut(b), b.sent.length], [[['Fix the header', 'sending…'], ['Dark mode', 'sending…']], 1], 'the second waits for the first');
  const [kind, first] = b.sent[0];
  assert.deepEqual([kind, first.text, first.quick, first.key, first.sendId], ['ask', 'Fix the header', true, undefined, stored.sendId]);

  b.server.board = boardOf([older, recorded('e1', stored.ts, 'Fix the header', first.sendId)]);
  sends.answer();
  await b.settle();
  assert.deepEqual(askOut(b), [['Dark mode', 'sending…']]);
  assert.deepEqual(askFoot(b.root.querySelector('#newStrip .new-entry[data-new="e1"]')), [b.page.win.BoardUI.time(stored.ts), 'waiting…']);
  assert.deepEqual(sentNoIds(b), [['ask', { text: 'Fix the header', quick: true }], ['ask', { text: 'Dark mode' }]]);
  assert.notEqual(b.sent[1][1].sendId, first.sendId);
  b.view.unmount();
});

// docs/adr/2026-12-04-1501-the-new-task-button-knocks-while-a-board-has-no-open-tasks.md
test("the board's + takes the pulsing class while Todo, In Progress and In Review are empty, a done-only board included; filing a task clears it at once, before the board has it", async () => {
  const sends = heldSends();
  const done = workCard('D1', { lane: 'done' });
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send });
  const pulsing = () => b.root.querySelector('#compose').classList.contains('pulsing');
  await b.settle();
  assert.equal(pulsing(), true, 'an empty board');
  for (const lane of ['todo', 'progress', 'review']) {
    await b.change({ board: boardOf([done, workCard('O1', { lane })]) });
    assert.equal(pulsing(), false, lane);
  }
  await b.change({ board: boardOf([done]) });
  assert.equal(pulsing(), true, 'a done-only board');
  b.page.fire(b.root.querySelector('#compose'), 'click');
  b.page.fire(b.root.querySelector('#sheetClose'), 'click');
  b.page.runTimers(180);
  await b.settle();
  assert.equal(pulsing(), true, 'opening and closing the New task box');
  await askTap(b, 'Fix the header', 'discuss');
  assert.equal(pulsing(), false, 'the task is in the New strip, sending');
  b.view.unmount();
});

test("a New task that failed reads <time> · retrying… in its strip row: a tap on it sends it again under the same send id, and its X, once the board says it is gone, drops the row and reopens the New task box with its text before the draft and its files back", async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send, confirm: true });
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const boxes = boxesOn(b.page.win);
  boxes.put('ask', [boxes.up(shot)]);
  await b.settle();
  await askTap(b, 'Fix the header', 'quick');
  const { sendId } = b.sent[0][1];
  assert.deepEqual(JSON.parse(JSON.stringify(b.sent[0][1].files)), [shot]);
  sends.answer(false);
  await b.settle();
  const row = () => b.root.querySelector(`#newStrip .new-entry[data-send="${sendId}"]`);
  assert.deepEqual(askOut(b), [['Fix the header', 'retrying…']]);
  assert.deepEqual([Boolean(row().querySelector(`button[data-unsend="${sendId}"]`)), row().querySelector('button[data-withdraw]')], [true, null], 'its X takes the place of its trash');

  b.page.fire(b.root, 'click', { target: row().querySelector('button[data-try]') });
  await b.settle();
  assert.deepEqual([askOut(b), b.sent.length, b.sent[1][1].sendId], [[['Fix the header', 'retrying…']], 2, sendId]);
  sends.answer(false);
  await b.settle();

  b.root.querySelector('#askText').value = 'Draft';
  b.page.fire(b.root, 'click', { target: row().querySelector('button[data-unsend]') });
  await b.settle();
  assert.deepEqual([askOut(b), b.sent.at(-1)[0], b.sent.at(-1)[1].send, b.root.querySelector('#askText').value], [[['Fix the header', 'deleting…']], 'take-back', sendId, 'Draft'], 'its words wait for the board');
  sends.answer(true, { taken: 'never' });
  await b.settle();
  assert.deepEqual([b.confirms, askOut(b), JSON.parse(b.storage.get(OUTBOX))], [[], [], []]);
  assert.deepEqual([b.root.querySelector('#sheet').open, b.root.querySelector('#askText').value, draftPosts(b).at(-1)?.text], [true, 'Fix the header\n\nDraft', 'Fix the header\n\nDraft']);
  assert.deepEqual(JSON.parse(JSON.stringify(b.page.win.BoardAttach.files('ask'))), [shot]);
  b.view.unmount();
});

test("a New task the board never recorded survives a reload: the strip shows it as sending… again and resends it under its send id, a failed one included", async () => {
  const kept = { sendId: 's-kept', kind: 'ask', text: 'Kept', files: [], fields: { quick: true }, ts: '2026-11-13T11:00:00.000Z', failed: true };
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send, stored: [[OUTBOX, JSON.stringify([kept])]] });
  await b.settle();
  assert.deepEqual(askOut(b), [['Kept', 'sending…']]);
  assert.deepEqual(JSON.parse(JSON.stringify(b.sent)), [['ask', { text: 'Kept', quick: true, sendId: 's-kept' }]]);
  b.server.board = boardOf([recorded('e1', kept.ts, 'Kept', 's-kept')]);
  sends.answer();
  await b.settle();
  assert.deepEqual([askOut(b), b.root.querySelectorAll('#newStrip .new-entry[data-new="e1"]').length, JSON.parse(b.storage.get(OUTBOX))], [[], 1, []]);
  b.view.unmount();
});

// attach.js's boxes, faked on the page's BoardAttach: each box id holds files as attach.js's list does, put sets one,
// finish ends a file's upload, and every change is told to the page's onChange listeners. retried lists retryFailed's boxes.
function boxesOn(win) {
  const A = win.BoardAttach;
  const boxes = new Map();
  const waiters = [];
  const retried = [];
  let seq = 0;
  const get = (id) => boxes.get(id) || [];
  const settle = () => {
    for (const w of waiters.splice(0)) {
      if (A.busy(w.id)) waiters.push(w);
      else w.resolve(!get(w.id).some((p) => p.status === 'error'));
    }
  };
  const changed = (id) => { A.tell(id); settle(); };
  const tile = (name, type, extra) => ({ id: `f${++seq}`, name, type, preview: `blob:${name}`, ...extra });
  Object.assign(A, {
    list: (id) => get(id),
    files: (id) => get(id).filter((p) => p.status === 'done').map((p) => p.file),
    busy: (id) => get(id).some((p) => p.status === 'uploading'),
    settled: (id) => new Promise((resolve) => { waiters.push({ id, resolve }); settle(); }),
    move(from, to) { boxes.set(to, [...get(to), ...get(from)]); boxes.delete(from); changed(from); changed(to); },
    saved: (id) => get(id).map((p) => (p.status === 'done' ? p.file : { name: p.name, type: p.type, lost: true })),
    restore(id, files) { boxes.set(id, [...get(id), ...files.map((f) => (f.lost ? tile(f.name, f.type, { status: 'error', error: 'Lost in a reload', final: true }) : tile(f.name, f.type, { status: 'done', file: f })))]); changed(id); },
    retryFailed(id) { retried.push(id); for (const p of get(id)) if (p.status === 'error' && !p.final) p.status = 'uploading'; changed(id); },
    clear(id) { boxes.delete(id); changed(id); },
  });
  return {
    boxes, retried,
    up: (file) => tile(file.name, file.type, { status: 'done', file }),
    uploading: (file) => tile(file.name, file.type, { status: 'uploading', progress: 0.4, sent: file }),
    put(id, list) { boxes.set(id, list); changed(id); },
    // Ends the named file's upload in whichever box holds it: up as its file, or failed.
    finish(name, ok) {
      const [id, p] = [...boxes].flatMap(([k, l]) => l.filter((x) => x.name === name).map((x) => [k, x]))[0];
      Object.assign(p, ok ? { status: 'done', file: p.sent } : { status: 'error', tries: (p.tries || 0) + 1 });
      changed(id);
    },
    remove(id, name) { boxes.set(id, get(id).filter((p) => p.name !== name)); changed(id); },
  };
}
// docs/adr/2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md
const tilesOf = (row) => row.querySelectorAll('[data-uploads] .file-thumb, [data-uploads] .file-link').map((el) => [el.getAttribute('title'), el.getAttribute('class').split(' ')[1]]);
test("a New task with a file still uploading closes the box at once; its strip row shows the files as tiles under sending…, and the task goes once every file is up, with them as its files", async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send });
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(b.page.win);
  boxes.put('ask', [boxes.up(shot), boxes.uploading(log)]);
  await b.settle();
  const implement = await askTap(b, 'Look at this', 'quick');
  assert.deepEqual([b.root.querySelector('#sheet').open, waitState(implement), b.sent, askOut(b), boxes.boxes.has('ask')], [false, IDLE, [], [['Look at this', 'sending…']], false]);
  const [stored] = JSON.parse(b.storage.get(OUTBOX));
  const row = () => b.root.querySelector(`#newStrip .new-entry[data-send="${stored.sendId}"]`);
  assert.equal(row().querySelector('[data-uploads]').dataset.uploads, `send:${stored.sendId}`);
  assert.deepEqual(tilesOf(row()), [['shot.png', 'done'], ['run.log', 'uploading']]);
  assert.deepEqual(stored.uploads, [shot, { name: 'run.log', type: 'text/plain', lost: true }], 'kept for a reload');
  boxes.finish('run.log', true);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['ask', { text: 'Look at this', files: [shot, log], quick: true }]]);
  const [sending] = JSON.parse(b.storage.get(OUTBOX));
  assert.deepEqual([sending.uploads, sending.files, boxes.boxes.has(`send:${stored.sendId}`)], [undefined, [shot, log], false]);
  assert.deepEqual(row().querySelectorAll('.files a').map((a) => a.getAttribute('href')), ['uploads/1-shot.png', 'uploads/2-run.log'], 'the uploaded files, as the thread draws them');
  b.view.unmount();
});

test("an upload that fails sends nothing: the row reads retrying, the file marked with its X; the next try uploads it again and sends once it is up, and without a failed file its X removed", async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send, confirm: true });
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(b.page.win);
  boxes.put('ask', [boxes.up(shot), boxes.uploading(log)]);
  await b.settle();
  await askTap(b, 'Look at this', 'quick');
  const [{ sendId }] = JSON.parse(b.storage.get(OUTBOX));
  const row = () => b.root.querySelector(`#newStrip .new-entry[data-send="${sendId}"]`);
  boxes.finish('run.log', false);
  await b.settle();
  assert.deepEqual([b.sent, askOut(b), tilesOf(row())], [[], [['Look at this', 'retrying…']], [['shot.png', 'done'], ['run.log: not attached yet, retrying', 'error']]]);
  assert.ok(row().querySelector('[data-uploads] .file-link.error [data-unattach]'), 'the failed file has its X');
  await retried(b);
  assert.deepEqual([boxes.retried, tilesOf(row())[1]], [[`send:${sendId}`], ['run.log: not attached yet, retrying', 'uploading']]);
  boxes.finish('run.log', true);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['ask', { text: 'Look at this', files: [shot, log], quick: true }]]);
  b.server.board = boardOf([recorded('e1', '2026-11-13T11:00:00.000Z', 'Look at this', sendId)]);
  sends.answer();
  await b.settle();

  boxes.put('ask', [boxes.up(shot), boxes.uploading(log)]);
  await askTap(b, 'Without the log', 'discuss');
  const second = JSON.parse(b.storage.get(OUTBOX)).at(-1).sendId;
  boxes.finish('run.log', false);
  await b.settle();
  boxes.remove(`send:${second}`, 'run.log');
  await b.settle();
  assert.deepEqual(JSON.parse(b.storage.get(OUTBOX)).at(-1).uploads, [shot], 'the X is kept for a reload');
  await retried(b);
  assert.deepEqual(sentNoIds(b).at(-1), ['ask', { text: 'Without the log', files: [shot] }]);
  b.view.unmount();
});

test("X on a New task whose upload failed reopens the New task box with its text and its files, the failed one still marked", async () => {
  const b = boardOnDom({ board: boardOf([]), threads: {}, confirm: true });
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(b.page.win);
  boxes.put('ask', [boxes.up(shot), boxes.uploading(log)]);
  await b.settle();
  await askTap(b, 'Look at this', 'quick');
  const [{ sendId }] = JSON.parse(b.storage.get(OUTBOX));
  boxes.finish('run.log', false);
  await b.settle();
  b.page.fire(b.root, 'click', { target: b.root.querySelector(`button[data-unsend="${sendId}"]`) });
  await b.settle();
  assert.deepEqual([askOut(b), b.root.querySelector('#sheet').open, b.root.querySelector('#askText').value], [[], true, 'Look at this']);
  assert.deepEqual([...b.page.win.BoardAttach.list('ask')].map((p) => [p.name, p.status]), [['shot.png', 'done'], ['run.log', 'error']]);
  assert.equal(boxes.boxes.has(`send:${sendId}`), false);
  b.view.unmount();
});

test("after a reload a New task's kept files go back in its box: with every one up it sends with them, and with one lost mid-upload it is refused, the lost file named, until that file is off it", async () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const whole = { sendId: 's-whole', kind: 'ask', text: 'Whole', files: [], uploads: [shot], ts: '2026-11-13T11:00:00.000Z' };
  const cut = { sendId: 's-cut', kind: 'ask', text: 'Cut', files: [], uploads: [shot, { name: 'run.log', type: 'text/plain', lost: true }], ts: '2026-11-13T11:01:00.000Z', failed: true };
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send, stored: [[OUTBOX, JSON.stringify([whole, cut])]] });
  const boxes = boxesOn(b.page.win);
  await b.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(b.sent)), [['ask', { text: 'Whole', files: [shot], sendId: 's-whole' }]]);
  b.server.board = boardOf([recorded('e1', whole.ts, 'Whole', 's-whole')]);
  sends.answer();
  await b.settle();
  assert.deepEqual([b.sent.length, askOut(b)], [1, [['Cut', 'refused: run.log: Lost in a reload']]]);
  assert.deepEqual(tilesOf(b.root.querySelector('#newStrip .new-entry[data-send="s-cut"]')), [['shot.png', 'done'], ['run.log: Lost in a reload, remove it', 'error']]);
  boxes.remove('send:s-cut', 'run.log');
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['ask', { text: 'Cut', files: [shot] }]);
  b.view.unmount();
});

test("a tap on a thumbnail opens the image full size over the board, ‹ and › or the arrow keys step through its message's images, and ✕ or the dim area closes it; a modified click opens the file as a link", async () => {
  const a = { name: 'a.png', url: 'uploads/1-a.png', type: 'image/png' };
  const c = { name: 'c.png', url: 'uploads/3-c.png', type: 'image/png' };
  const pdf = { name: 'b.pdf', url: 'uploads/2-b.pdf', type: 'application/pdf' };
  const ask = newAsk('a1', '2026-11-13T09:00:00.000Z');
  const b = boardOnDom({ board: boardOf([{ ...ask, ask: { ...ask.ask, files: [a, pdf, c] } }]), threads: {} });
  await b.settle();
  const box = b.root.querySelector('#lightbox');
  const thumbs = b.root.querySelectorAll('#newStrip a.file-thumb');
  const shown = () => [box.open, box.querySelector('img').getAttribute('src'), box.querySelector('.lightbox-name').textContent, box.querySelector('.lightbox-at').textContent];
  assert.equal(b.page.fire(b.root, 'click', { target: thumbs[0], metaKey: true }).defaultPrevented, false);
  assert.equal(box.open, false);
  assert.equal(b.page.fire(b.root, 'click', { target: thumbs[1] }).defaultPrevented, true);
  assert.deepEqual(shown(), [true, 'uploads/3-c.png', 'c.png', '2 of 2']);
  b.page.fire(b.root, 'click', { target: box.querySelector('[data-lightbox="next"]') });
  assert.deepEqual(shown(), [true, 'uploads/1-a.png', 'a.png', '1 of 2']);
  b.page.fire(box, 'keydown', { target: box, key: 'ArrowLeft' });
  assert.deepEqual(shown().slice(1, 3), ['uploads/3-c.png', 'c.png']);
  b.page.fire(b.root, 'click', { target: box.querySelector('[data-lightbox="close"]') });
  assert.equal(box.open, false);
  b.page.fire(b.root, 'click', { target: thumbs[0] });
  assert.equal(box.open, true);
  b.page.fire(b.root, 'click', { target: box });
  assert.equal(box.open, false, 'the dim area closes it');
  b.page.fire(b.root, 'click', { target: thumbs[0] });
  assert.equal(box.querySelector('.lightbox-nav').hidden, false);
  b.view.unmount();
});

// docs/adr/2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md
const OUTBOX = 'site:board-a:outbox';
const footOf = (el) => el.querySelector('.msg-foot').textContent.replace(/^[^·]*· ?/, '');
// A thread's lines as read: a status line's words and what follows its time, a message's body and its footer after the time.
// A live state's age counts on the real clock, so it is left out (board/live-status.test.mjs tests it).
const dotted = (text) => text.split('·').map((part) => part.replace(/\s+/g, ' ').trim().replace(/^waiting… \((?:now|[\ddhm ]+)\)$/, 'waiting…')).filter(Boolean);
// The taps of key's thread that the board doesn't have, each as its words and what its icon, or its reason, says.
const unsentTaps = (b, key) => b.root.querySelectorAll(`[data-thread="${key}"] .status-line[data-send]`)
  .map((el) => [dotted(el.textContent)[0], el.querySelector('.retrying') ? 'retrying' : el.querySelector('.saving') ? 'sending' : dotted(el.textContent).at(-1)]);
function threadLines(b, key) {
  // An empty thread's "No messages here yet." note is no line.
  // A pair's message and line read as their own, its one X aside.
  const rows = b.root.querySelectorAll(`[data-thread="${key}"] .msgs > *`).flatMap((el) => (el.matches('.pair') ? [...el.children].filter((part) => !part.matches('.pair-end')) : [el]));
  return rows.filter((el) => !el.matches('.muted')).map((el) => {
    if (el.matches('.status-line')) { const [words, , ...rest] = dotted(el.textContent); return [words, ...rest].join(' · '); }
    return `${el.querySelector('.body').textContent.trim()} (${dotted(el.querySelector('.msg-foot').textContent).slice(1).join(' · ')})`;
  });
}
test("Reply clears the box and shows the message at once as sending…, its button never waiting; messages go one at a time in order, a failed one reads retrying… and goes again under the same send id while the ones behind it wait, and its X puts its text back in the box once the board says it is gone", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send, confirm: true });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const box = () => form().querySelector('textarea');
  const reply = () => form().querySelector('button[data-intent="reply"]');
  const send = async (text) => { box().value = text; b.page.fire(b.root, 'submit', { target: form(), submitter: reply() }); await b.settle(); };
  const queued = () => b.root.querySelectorAll('[data-thread="w/T1"] .msg[data-send]').map((el) => [el.querySelector('.body').textContent, footOf(el)]);
  const posted = () => b.sent.map(([kind, d]) => [kind, d.text, d.sendId]);
  const mine = (n, text) => ({ ts: `2026-10-30T10:0${n}:00.000Z`, who: 'love', via: 'site', kind: 'item-message', text, eventId: `e${n}`, reply: null, state: 'waiting' });

  await send('First');
  assert.deepEqual([box().value, queued(), waitState(reply())], ['', [['First', 'sending…']], IDLE]);
  const [first] = b.sent;
  assert.deepEqual([first[0], first[1].key, first[1].text, first[1].intent, typeof first[1].sendId], ['item-message', 'w/T1', 'First', 'reply', 'string']);
  await send('Second');
  assert.deepEqual([queued(), b.sent.length], [[['First', 'sending…'], ['Second', 'sending…']], 1], 'the second waits for the first');

  b.server.threads['w/T1'] = [mine(1, 'First')];
  sends.answer();
  await b.settle();
  assert.match(footOf(b.root.querySelector('.msg[data-event="e1"]')), /^waiting… \(.+\)$/);
  assert.deepEqual([queued(), posted().map(([, text]) => text)], [[['Second', 'sending…']], ['First', 'Second']]);
  const secondId = b.sent[1][1].sendId;
  assert.notEqual(secondId, first[1].sendId);

  sends.answer(false);
  await b.settle();
  const failed = () => b.root.querySelector(`.msg[data-send="${secondId}"]`);
  assert.deepEqual(queued(), [['Second', 'retrying…']]);
  assert.ok(failed().querySelector(`button[data-try="${secondId}"]`) && failed().querySelector(`button[data-unsend="${secondId}"]`));
  await send('Third');
  assert.deepEqual([queued(), b.sent.length], [[['Second', 'retrying…'], ['Third', 'retrying…']], 2], 'a message behind a failed one waits for it');

  b.page.fire(b.root, 'click', { target: failed().querySelector('button[data-try]') });
  await b.settle();
  assert.deepEqual(posted().at(-1), ['item-message', 'Second', secondId]);
  b.server.threads['w/T1'] = [mine(1, 'First'), mine(2, 'Second')];
  sends.answer();
  await b.settle();
  assert.deepEqual(posted().map(([, text]) => text), ['First', 'Second', 'Second', 'Third']);
  sends.answer(false);
  await b.settle();
  assert.deepEqual(queued(), [['Third', 'retrying…']]);
  box().value = 'Draft';
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-thread="w/T1"] button[data-unsend]') });
  await b.settle();
  assert.deepEqual([queued(), box().value], [[['Third', 'deleting…']], 'Draft'], 'its words wait for the board');
  sends.answer(true, { taken: 'never' });
  await b.settle();
  assert.deepEqual([b.confirms, queued(), box().value, JSON.parse(b.storage.get(OUTBOX))], [[], [], 'Third\n\nDraft', []]);
  assert.deepEqual(draftPosts(b).at(-1), { id: 'item:w/T1', text: 'Third\n\nDraft', files: [] });
  assert.equal(b.root.querySelector('[data-thread="w/T1"]').querySelectorAll('button[data-edit], button[data-withdraw]').length, 0);
  b.view.unmount();
});

// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
// The drafts the page saved on the board (POST api/drafts), in order, and the fields each said had changed.
const draftPosts = (b) => b.posts.filter(([p]) => p.endsWith('/api/drafts')).map(([, { times, ...d }]) => d);
const draftChanges = (b) => b.posts.filter(([p]) => p.endsWith('/api/drafts')).map(([, d]) => Object.keys(d.times));
const draftAt = (n) => `2026-11-13T13:00:0${n}.000Z`;
// What an earlier page left unsent goes out as the scripts load, before boardOnDom has a server to answer: that try ends
// at its limit, and the next one goes.
async function resendDrafts(b) {
  b.page.runTimers(15_000);
  await b.settle();
  b.page.advance(1000);
  b.page.runTimers(250);
  await b.settle();
}
test("a reply box draws its draft from the board's drafts, and saves what is typed on the board after a 1 s pause, at once as the box loses focus or the page hides, never twice the same; Send empties it there", async () => {
  const board = { ...boardOf([workCard('T1')]), drafts: { 'item:w/T1': { text: 'Begun on the phone', files: [], at: draftAt(1) } } };
  const b = boardOnDom({ open: ['w/T1'], board, threads: { 'w/T1': [] } });
  await b.settle();
  const box = () => b.root.querySelector('form[data-reply="w/T1"] textarea');
  const type = (text) => { box().value = text; b.page.fire(b.root, 'input', { target: box() }); };
  assert.equal(box().value, 'Begun on the phone');

  type('Begun on the phone, then');
  await b.settle();
  assert.deepEqual(draftPosts(b), [], 'nothing while typing goes on');
  b.page.runTimers(1000);
  await b.settle();
  assert.deepEqual(draftPosts(b), [{ id: 'item:w/T1', text: 'Begun on the phone, then', files: [] }]);

  type('Begun on the phone, then the Mac');
  b.page.fire(b.root, 'focusout', { target: box() });
  await b.settle();
  b.page.runTimers(1000);
  b.page.fire(b.root, 'focusout', { target: box() });
  await b.settle();
  assert.deepEqual(draftPosts(b).map((d) => d.text), ['Begun on the phone, then', 'Begun on the phone, then the Mac'], 'the blur saved, its pause ended, and a second blur had nothing new');

  type('Hidden');
  b.doc.hidden = true;
  b.page.fire(b.doc, 'visibilitychange');
  await b.settle();
  b.doc.hidden = false;
  assert.equal(draftPosts(b).at(-1).text, 'Hidden');

  b.page.fire(b.root, 'submit', { target: box().closest('form'), submitter: box().closest('form').querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual([box().value, b.sent.at(-1)[1].text, draftPosts(b).at(-1)], ['', 'Hidden', { id: 'item:w/T1', text: '', files: [] }]);
  b.view.unmount();
});

// A box typed in and focused, then another device's newer words for its draft, which it doesn't draw. Its blur() says
// focusout, as a browser's does.
async function composerBehind(card, id, selector) {
  const board = { ...boardOf([card]), drafts: {}, holdChoices: [{ value: '1h', label: '1h', ms: 3_600_000 }] };
  const b = boardOnDom({ open: [card.key], board, threads: { [card.key]: [] } });
  await b.settle();
  const box = () => b.root.querySelector(selector);
  const ta = box();
  const blur = ta.blur.bind(ta);
  ta.blur = () => { if (b.page.win.document.activeElement !== ta) return; blur(); b.page.fire(b.root, 'focusout', { target: ta }); };
  ta.focus();
  ta.value = 'Phone words';
  b.page.fire(b.root, 'input', { target: ta });
  b.page.runTimers(1000);
  await b.settle();
  const later = '2099-01-01T00:00:00.000Z';
  await b.change({ board: { ...board, drafts: { [id]: { text: 'From the Mac', files: [], at: later, times: { text: later } } } } });
  assert.equal(box().value, 'Phone words', 'the box being typed in is left as it is');
  return { b, box, ta, sentWords: () => b.sent.map(([, d]) => d.text), emptied: () => draftPosts(b).some((d) => d.id === id && d.text === '') };
}
const threadBox = (card) => composerBehind(card, `item:${card.key}`, `form[data-reply="${card.key}"] textarea`);
const tapInThreadBox = (b, key, sel) => { const form = b.root.querySelector(`form[data-reply="${key}"]`); b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector(sel) }); };

test("Reply takes the words its focused box shows, never another device's undrawn ones, which then show in the emptied box", async () => {
  const p = await threadBox(workCard('T1'));
  tapInThreadBox(p.b, 'w/T1', 'button[data-intent="reply"]');
  await p.b.settle();
  assert.deepEqual([p.sentWords(), p.box().value, p.emptied()], [['Phone words'], 'From the Mac', false]);
  p.b.view.unmount();
});

test("New task takes the words its focused box shows, never another device's undrawn ones, which then show in the emptied box", async () => {
  const p = await composerBehind(workCard('T1'), 'ask', '#askText');
  const form = p.b.root.querySelector('#askForm');
  p.b.page.fire(form, 'submit', { target: form, submitter: form.querySelector('button[type="submit"]') });
  await p.b.settle();
  assert.deepEqual([p.sentWords(), p.box().value, p.emptied()], [['Phone words'], 'From the Mac', false]);
  p.b.view.unmount();
});

test("a card tap from a focused thread box takes the words it showed at the tap, its confirm taking the focus meanwhile", async () => {
  const p = await threadBox(workCard('H1', { lane: 'progress', holdable: true, ownerBlock: { until: null }, blocked: true }));
  let shown;
  p.b.page.win.BoardDialogs.confirm = async () => { p.ta.blur(); shown = p.box().value; return true; };
  tapInThreadBox(p.b, 'w/H1', '[data-confirm="resume"]');
  await p.b.settle();
  assert.deepEqual([shown, p.sentWords(), p.box().value, p.emptied()], ['Phone words', ['Phone words'], 'From the Mac', false]);
  p.b.view.unmount();
});

test('a Block from a focused thread box takes the words it showed at the tap, its sheet taking the focus meanwhile', async () => {
  const p = await threadBox(workCard('P1', { lane: 'progress', holdable: true }));
  const sheet = p.b.root.querySelector('#holdSheet');
  tapInThreadBox(p.b, 'w/P1', '[data-confirm="hold"]');
  await p.b.settle();
  p.b.page.fire(p.b.root, 'focusout', { target: p.ta });
  await p.b.settle();
  assert.equal(p.box().value, 'Phone words');
  p.b.page.fire(sheet, 'click', { target: sheet.querySelector('[data-hold-for][value="1h"]') });
  p.b.page.runTimers(180);
  await p.b.settle();
  assert.deepEqual([p.sentWords(), p.box().value, p.emptied()], [['Phone words'], 'From the Mac', false]);
  p.b.view.unmount();
});

// [A draft is kept on the device until its server answers](../docs/adr/2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md)
test("a reply sent with no signal, then a reload: its box is empty over the board's older draft, and the message goes once", async () => {
  const drafts = { 'item:w/T1': { text: 'ship it', files: [], at: draftAt(1), times: { text: draftAt(1) } } };
  const setup = { open: ['w/T1'], board: { ...boardOf([workCard('T1')]), drafts }, threads: { 'w/T1': [] } };
  const phone = boardOnDom({ ...setup, send: () => Promise.reject(Object.assign(new TypeError('Failed to fetch'), { unreachable: true })) });
  await phone.settle();
  const boxOf = (b) => b.root.querySelector('form[data-reply="w/T1"] textarea');
  assert.equal(boxOf(phone).value, 'ship it');
  const fetched = phone.page.win.fetch;
  phone.page.win.fetch = (url, opts = {}) => (opts.method === 'POST' ? Promise.reject(new TypeError('Failed to fetch')) : fetched(url, opts));
  const form = boxOf(phone).closest('form');
  phone.page.fire(phone.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await phone.settle();
  assert.equal(boxOf(phone).value, '');

  const back = boardOnDom({ ...setup, stored: [...phone.storage] });
  await back.settle();
  assert.equal(boxOf(back).value, '');
  await resendDrafts(back);
  assert.equal(boxOf(back).value, '');
  assert.deepEqual(back.sent.map(([kind, d]) => [kind, d.text]), [['item-message', 'ship it']]);
  assert.deepEqual(draftPosts(back), [{ id: 'item:w/T1', text: '', files: [] }]);
  back.view.unmount();
  phone.view.unmount();
});

// docs/adr/2026-12-05-2345-a-drafted-text-box-holds-20000-characters.md
test('the New task and reply boxes hold at most 20,000 characters, and an unsent message put back past that stays whole in its box, its draft saved cut to what fits', async () => {
  const b = boardOnDom({ open: ['w/T1'], board: { ...boardOf([workCard('T1')]), drafts: {} }, threads: { 'w/T1': [] } });
  await b.settle();
  const reply = b.root.querySelector('form[data-reply="w/T1"] textarea');
  assert.deepEqual([b.root.querySelector('#askText').getAttribute('maxlength'), reply.getAttribute('maxlength')], ['20000', '20000']);
  const long = 'x'.repeat(20_000) + ' and more';
  b.view.B.drafts.put('ask', long);
  await b.settle();
  assert.equal(b.root.querySelector('#askText').value, long);
  assert.deepEqual(draftPosts(b).map((d) => d.text.length), [20_000]);
  b.view.unmount();
});

test("a draft saved on another device fills its box with the board that brings it, files too, but never a box with focus, which keeps what is typed and saves it over the other; an older draft changes nothing", async () => {
  const board = { ...boardOf([workCard('T1')]), drafts: {} };
  const b = boardOnDom({ open: ['w/T1'], board, threads: { 'w/T1': [] } });
  const boxes = boxesOn(b.page.win);
  await b.settle();
  const box = () => b.root.querySelector('form[data-reply="w/T1"] textarea');
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  const drafted = (text, at, files = []) => b.change({ board: { ...board, drafts: { 'item:w/T1': { text, files, at } } } });

  await drafted('From the phone', draftAt(2), [shot]);
  assert.deepEqual([box().value, JSON.parse(JSON.stringify(b.page.win.BoardAttach.files('item:w/T1')))], ['From the phone', [shot]]);
  assert.deepEqual(draftPosts(b), [], 'taking a draft saves nothing back');

  box().focus();
  await drafted('Phone again', draftAt(3));
  assert.equal(box().value, 'From the phone', 'the box being typed in keeps its words');
  box().value = 'Mac words';
  box().blur();
  b.page.fire(b.root, 'focusout', { target: box() });
  await b.settle();
  assert.deepEqual(draftPosts(b), [{ id: 'item:w/T1', text: 'Mac words', files: [shot] }], 'the newest change wins');
  assert.deepEqual(draftChanges(b), [['text']], "its files are the phone's to change");

  await drafted('Stale', draftAt(1));
  assert.equal(box().value, 'Mac words');
  assert.equal(boxes.boxes.get('item:w/T1').length, 1);
  b.view.unmount();
});

// docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md
test("a save that loses to a newer change leaves the box with the words the server kept, once it isn't being typed in", async () => {
  const b = boardOnDom({ board: { ...boardOf([]), drafts: {} }, threads: {} });
  await b.settle();
  const held = holdDraftSaves(b);
  const box = b.root.querySelector('#askText');
  box.focus();
  box.value = 'Typed offline';
  b.page.fire(b.root, 'input', { target: box });
  b.page.runTimers(1000);
  await b.settle();
  assert.deepEqual(Object.keys(held[0].body.times), ['text']);
  held[0].answer({ text: 'Typed later, on the phone' });
  await b.settle();
  assert.equal(box.value, 'Typed offline', 'a box in focus is left alone');
  box.blur();
  b.page.fire(b.root, 'focusout', { target: box });
  await b.settle();
  assert.deepEqual([box.value, held.length], ['Typed later, on the phone', 1]);
  b.view.unmount();
});

// A board whose draft saves wait for the test: held lists each as {body, keepalive, answer(kept)}, kept what the server
// has newer than the save.
function holdDraftSaves(b) {
  const held = [];
  const fetched = b.page.win.fetch;
  b.page.win.fetch = (url, opts = {}) => {
    if (opts.method !== 'POST' || !String(url).endsWith('/api/drafts')) return fetched(url, opts);
    const n = held.length + 1;
    return new Promise((resolve) => held.push({ body: JSON.parse(opts.body), keepalive: Boolean(opts.keepalive), answer: (kept = {}) => resolve({ ok: true, status: 200, json: async () => ({ ...JSON.parse(opts.body), ...kept, at: draftAt(n) }) }) }));
  };
  return held;
}

test('the New task box focused before the board first answers still fills with its draft, text and files, and saves nothing over it', async () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  const b = boardOnDom({ board: { ...boardOf([]), drafts: { ask: { text: 'Before the reload', files: [shot], at: draftAt(1) } } }, threads: {} });
  boxesOn(b.page.win);
  const box = b.root.querySelector('#askText');
  box.focus();
  await b.settle();
  assert.deepEqual([box.value, JSON.parse(JSON.stringify(b.page.win.BoardAttach.files('ask')))], ['Before the reload', [shot]]);
  box.blur();
  b.page.fire(b.root, 'focusout', { target: box });
  await b.settle();
  assert.deepEqual(draftPosts(b), []);
  b.view.unmount();
});

test('a focused box the owner emptied stays empty when another device saves a draft', async () => {
  const board = { ...boardOf([]), drafts: {} };
  const b = boardOnDom({ board, threads: {} });
  await b.settle();
  const box = b.root.querySelector('#askText');
  box.focus();
  box.value = 'Typed';
  b.page.fire(b.root, 'input', { target: box });
  box.value = '';
  b.page.fire(b.root, 'input', { target: box });
  b.page.runTimers(1000);
  await b.settle();
  await b.change({ board: { ...board, drafts: { ask: { text: 'From the phone', files: [], at: '2026-11-13T14:00:00.000Z' } } } });
  assert.equal(box.value, '');
  b.view.unmount();
});

test('a page hiding while a draft save is in flight sends the newest words at once, keepalive, and no older save follows it', async () => {
  const b = boardOnDom({ board: { ...boardOf([]), drafts: {} }, threads: {} });
  await b.settle();
  const held = holdDraftSaves(b);
  const box = b.root.querySelector('#askText');
  const type = (text) => { box.value = text; b.page.fire(b.root, 'input', { target: box }); };
  const blur = () => b.page.fire(b.root, 'focusout', { target: box });
  const hide = () => { b.doc.hidden = true; b.page.fire(b.doc, 'visibilitychange'); b.page.fire(b.page.win, 'pagehide'); };
  const sent = () => held.map((h) => [h.body.text, h.keepalive]);

  type('One');
  blur();
  await b.settle();
  type('One two');
  blur();
  await b.settle();
  assert.deepEqual(sent(), [['One', false]], "a box's saves go one at a time");
  type('One two three');
  hide();
  assert.deepEqual(sent(), [['One', false], ['One two three', true]]);
  for (const h of held) h.answer();
  await b.settle();
  assert.equal(held.length, 2, 'the queued older words are never sent after it');
  b.view.unmount();
});

test('a page hiding with nothing newer typed sends again, keepalive, the save a reload would cut off, queued or in flight', async () => {
  const b = boardOnDom({ board: { ...boardOf([]), drafts: {} }, threads: {} });
  await b.settle();
  const held = holdDraftSaves(b);
  const box = b.root.querySelector('#askText');
  const save = (text) => { box.value = text; b.page.fire(b.root, 'input', { target: box }); b.page.fire(b.root, 'focusout', { target: box }); };
  const sent = () => held.map((h) => [h.body.text, h.keepalive]);
  const hide = () => { b.doc.hidden = true; b.page.fire(b.doc, 'visibilitychange'); b.page.fire(b.page.win, 'pagehide'); };

  save('One');
  await b.settle();
  hide();
  assert.deepEqual(sent(), [['One', false], ['One', true]], 'the save in flight, once');
  for (const h of held) h.answer();
  await b.settle();
  hide();
  assert.equal(held.length, 2, 'a save the board has is not sent again');

  save('Two');
  await b.settle();
  save('Two more');
  await b.settle();
  hide();
  assert.deepEqual(sent().slice(2), [['Two', false], ['Two more', true]], 'the queued words');
  for (const h of held) h.answer();
  await b.settle();
  assert.equal(held.length, 4);
  b.view.unmount();
});

test("the New task box draws its draft from the board, and this browser's old drafts move to the board once, each where the board has none for its box, their keys then gone", async () => {
  const stored = [['site:board-a:draft:ask', JSON.stringify('Old task')], ['draft:w/T1', JSON.stringify('Old reply')], ['draft:w/T2', JSON.stringify('Kept on the board')], ['draft:w/T9', JSON.stringify('Another board’s')]];
  const drafts = { 'item:w/T2': { text: 'Newer on the board', files: [], at: draftAt(1) } };
  const b = boardOnDom({ open: ['w/T1', 'w/T2'], stored, board: { ...boardOf([workCard('T1'), workCard('T2')]), drafts }, threads: { 'w/T1': [], 'w/T2': [] } });
  await b.settle();
  assert.deepEqual(draftPosts(b), [{ id: 'ask', text: 'Old task', files: [] }, { id: 'item:w/T1', text: 'Old reply', files: [] }]);
  assert.deepEqual([b.root.querySelector('#askText').value, b.root.querySelector('form[data-reply="w/T1"] textarea').value, b.root.querySelector('form[data-reply="w/T2"] textarea').value],
    ['Old task', 'Old reply', 'Newer on the board']);
  assert.deepEqual([...b.storage.keys()].filter((k) => k.includes('draft:')), ['draft:w/T9']);

  await b.change({ board: { ...boardOf([workCard('T1'), workCard('T2')]), drafts: { ...drafts, ask: { text: 'Old task', files: [], at: draftAt(2) } } } });
  assert.equal(draftPosts(b).length, 2, 'they move once');
  b.view.unmount();
});

test("a thread load that began before the send was answered and already holds the board's line draws the message once: the line's send id takes the page's copy's place", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send });
  await b.settle();
  const form = b.root.querySelector('form[data-reply="w/T1"]');
  form.querySelector('textarea').value = 'Once';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  const { sendId } = b.sent[0][1];
  const line = { ts: '2026-10-30T10:00:00.000Z', who: 'love', via: 'site', kind: 'item-message', text: 'Once', eventId: 'e1', sendId, reply: null, state: 'waiting' };
  let early;
  const started = new Promise((resolve) => { early = () => resolve([line]); });
  b.view.B.loadThread('w/T1', { force: true, from: started });
  b.server.threads['w/T1'] = [line];
  // The reload the answer forces is slower than the load already running.
  const fetched = b.page.win.fetch;
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  b.page.win.fetch = async (url, opts) => { if (String(url).includes('/api/thread')) await slow; return fetched(url, opts); };
  sends.answer();
  await b.settle();
  early();
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/T1'), ['Once (waiting…)'], 'drawn once the early load lands');
  release();
  await b.settle();
  await b.view.B.loadThread('w/T1', { force: true });
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/T1'), ['Once (waiting…)'], 'and once after the reload');
  b.view.unmount();
});

// docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md
test("a send whose answer patches in the board's own line shows the message once, as the board has it, before any thread reload answers", async () => {
  const v1 = { ...boardOf([workCard('T1')]), version: 'v1' };
  const v2 = { ...v1, generatedAt: '2026-10-30T10:00:01.000Z', version: 'v2' };
  const mine = { ts: '2026-10-30T10:01:00.000Z', who: 'love', via: 'site', kind: 'item-message', text: 'Hello', files: [], eventId: 'e1', reply: null, state: 'waiting' };
  const b = boardOnDom({ open: ['w/T1'], board: v1, threads: { 'w/T1': [] }, send: (kind, data, server) => {
    server.board = v2;
    server.threads = { 'w/T1': [mine] };
    return { id: 'e1', board: structuredClone(boardPatch(v1, v2, { from: { 'w/T1': [] }, to: server.threads })) };
  } });
  await b.settle();
  const fetchAll = b.page.win.fetch;
  b.page.win.fetch = (url, opts) => (url.includes('/api/thread') ? new Promise(() => {}) : fetchAll(url, opts));
  const form = b.root.querySelector('form[data-reply="w/T1"]');
  form.querySelector('textarea').value = 'Hello';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/T1'), ['Hello (waiting…)']);
  b.view.unmount();
});

test("a message the board never recorded survives a reload: the page shows it as sending… again and resends it under its send id, a failed one included", async () => {
  const kept = { sendId: 's-kept', key: 'w/T1', text: 'Kept', files: [], ts: '2026-10-30T10:00:00.000Z', failed: true };
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send, stored: [[OUTBOX, JSON.stringify([kept])]] });
  await b.settle();
  const sent = b.root.querySelector('[data-thread="w/T1"] .msg[data-send="s-kept"]');
  assert.deepEqual([sent.querySelector('.body').textContent, footOf(sent)], ['Kept', 'sending…']);
  assert.deepEqual(JSON.parse(JSON.stringify(b.sent)), [['item-message', { key: 'w/T1', text: 'Kept', sendId: 's-kept' }]]);
  b.server.threads['w/T1'] = [{ ts: kept.ts, who: 'love', via: 'site', kind: 'item-message', text: 'Kept', eventId: 'e1', reply: null, state: 'waiting' }];
  sends.answer();
  await b.settle();
  assert.deepEqual([b.root.querySelectorAll('[data-thread="w/T1"] .msg[data-send]').length, b.root.querySelectorAll('[data-thread="w/T1"] .msg[data-event="e1"]').length, JSON.parse(b.storage.get(OUTBOX))], [0, 1, []]);
  b.view.unmount();
});

// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
test("a tapped Start gives way to Cancel at once, disabled while the send is in the outbox, so a second tap can't send it again", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const second = () => form().querySelector('button[type="submit"]').textContent.replace(/⌥↵$/, '');
  assert.equal(second(), 'Start');
  b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('button[data-intent="build"]') });
  await b.settle();
  assert.equal(second(), 'Cancel');
  assert.deepEqual([form().querySelector('button[data-intent="build"]'), waitState(form().querySelector('[data-confirm="cancel"]'))], [null, [true, false, null]]);
  assert.equal(sentNoIds(b).filter(([, d]) => d.intent === 'build').length, 1);
  b.view.unmount();
});

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
test("a reply-box tap carries the version of the card it was drawn on, and one the board refuses as moved (409) says why on its line and is never sent again, until its X drops it", async () => {
  const reason = '#9 is already ready, so nothing changed.';
  const send = (kind, data) => (data.intent === 'build' ? Promise.reject(Object.assign(new Error('send failed: 409'), { status: 409, reason })) : null);
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1', { version: 'todo/ready' })]), threads: { 'w/T1': [] }, send });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('button[data-intent="build"]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['item-message', { key: 'w/T1', text: '', intent: 'build', version: 'todo/ready' }]]);
  assert.deepEqual([outboxStates(b), threadLines(b, 'w/T1')], [['refused'], [`Marked as staged · refused: ${reason}`]]);
  await retried(b, 60_000);
  assert.equal(b.sent.length, 1);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-thread="w/T1"] button[data-unsend]') });
  await b.settle();
  assert.deepEqual([outboxStates(b), b.sent.length, b.root.querySelectorAll('[data-thread="w/T1"] .msg[data-send]').length], [[], 1, 0]);
  b.view.unmount();
});

// docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md
test("a Done with the box's text that the board refuses as moved (409) keeps the text on its line, and its X puts it back in the box", async () => {
  const send = (kind) => (kind === 'card-done' ? Promise.reject(Object.assign(new Error('send failed: 409'), { status: 409, reason: 'It moved on.' })) : null);
  const b = boardOnDom({ open: ['w/R1'], board: boardOf([workCard('R1', { lane: 'review' })]), threads: { 'w/R1': [] }, confirm: true, send });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/R1"]');
  form().querySelector('textarea').value = 'ship it';
  b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('[data-confirm="finish"]') });
  await b.settle();
  assert.equal(laneOfCard(b, 'w/R1'), 'review', 'back where it was');
  assert.match(b.root.querySelector('details.item[data-key="w/R1"] .sub.refused').textContent, /^Not done: It moved on\./);
  await openAgain(b, 'w/R1');
  assert.deepEqual([threadLines(b, 'w/R1'), form().querySelector('textarea').value], [['ship it (not sent)', 'Marked done · refused: It moved on.'], '']);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-thread="w/R1"] button[data-unsend]') });
  await b.settle();
  assert.deepEqual(JSON.parse(b.storage.get(OUTBOX)), []);
  assert.equal(form().querySelector('textarea').value, 'ship it');
  b.view.unmount();
});

// [A tap's message names the tap it came with](../docs/adr/2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md)
test("a tap's message that reaches the thread while the tap still sends is drawn once, the tap's own line sending below it; one the board refuses says why, and its X puts no text back", async () => {
  const cards = [
    workCard('R1', { lane: 'review' }),
    workCard('P1', { lane: 'progress', holdable: true }),
    workCard('H1', { lane: 'progress', holdable: true, ownerBlock: { until: null }, blocked: true }),
    workCard('D1', { lane: 'done' }),
    workCard('S1', { lane: 'todo', phase: 'staging', staging: true }),
  ];
  const holdChoices = [{ value: '1h', label: '1h', ms: 3_600_000 }];
  for (const [card, words] of /** @type {[any, string][]} */ ([[cards[0], 'Marked done'], [cards[1], 'Blocked'], [cards[2], 'Unblocked'], [cards[3], 'Reopened'], [cards[4], 'Cancelled Start']])) {
    const { key } = card;
    const sends = heldSends();
    const b = boardOnDom({ open: [key], board: { ...boardOf([card]), holdChoices }, threads: { [key]: [] }, send: sends.send, confirm: true });
    await b.settle();
    const form = () => b.root.querySelector(`form[data-reply="${key}"]`);
    form().querySelector('textarea').value = 'my words';
    b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('[data-confirm]') });
    await b.settle();
    if (words === 'Blocked') {
      b.page.fire(b.root.querySelector('#holdSheet'), 'click', { target: b.root.querySelector('#holdSheet [data-hold-for]') });
      await b.settle();
    }
    await openAgain(b, key);
    assert.deepEqual(threadLines(b, key), ['my words (sending…)', words], `${words}: before the board has either`);
    const { sendId } = b.sent[0][1];
    // The board stores the message after the tap was made.
    const message = { ts: new Date(Date.now() + 2000).toISOString(), who: 'love', via: 'site', kind: 'item-message', text: 'my words', files: [], eventId: 'e1', reply: null, state: 'waiting', saidWith: sendId };
    b.server.threads = { [key]: [message] };
    await b.change({ board: { ...b.server.board, generatedAt: '2026-10-30T10:00:05.000Z' } });
    const lines = () => threadLines(b, key).map((l) => l.replace(/ \(waiting….*$/, ' (waiting)'));
    assert.deepEqual(lines(), ['my words (waiting)', words], `${words}: the message once`);
    sends.refuse('It moved on.');
    await b.settle();
    await openAgain(b, key);
    assert.deepEqual(lines(), ['my words (waiting)', `${words} · refused: It moved on.`]);
    b.page.fire(b.root, 'click', { target: b.root.querySelector(`[data-thread="${key}"] button[data-unsend="${sendId}"]`) });
    await b.settle();
    assert.deepEqual([lines(), form().querySelector('textarea').value], [['my words (waiting)'], ''], `${words}: its text is sent already`);
    b.view.unmount();
  }
});

// docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
test("Start shows its line at once and gives way to a disabled Cancel from the tap: an empty box's line reads Marked as staged, its icon pulsing, and the board's line, matched by sendId, takes its place; with text the message's footer reads Start · sending…", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1', 'w/T2'], board: boardOf([workCard('T1'), workCard('T2')]), threads: { 'w/T1': [], 'w/T2': [] }, send: sends.send });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const implement = (key) => form(key).querySelector('button[data-intent="build"]');
  const cancel = (key) => form(key).querySelector('[data-confirm="cancel"]');
  const tap = async (key, text) => { form(key).querySelector('textarea').value = text; b.page.fire(b.root, 'submit', { target: form(key), submitter: implement(key) }); await b.settle(); };
  await tap('w/T1', 'Use the blue');
  assert.deepEqual([form('w/T1').querySelector('textarea').value, threadLines(b, 'w/T1'), waitState(cancel('w/T1'))], ['', ['Use the blue (Start · sending…)', 'Marked as staged'], [true, false, null]]);
  assert.equal(b.sent[0][1].intent, 'build');
  await tap('w/T2', '');
  assert.deepEqual([threadLines(b, 'w/T2'), unsentTaps(b, 'w/T2'), waitState(cancel('w/T2'))], [['Marked as staged'], [['Marked as staged', 'sending']], [true, false, null]]);
  const sendId = b.sent.at(-1)[1].sendId;
  b.server.threads['w/T2'] = [{ ts: '2026-10-30T10:06:00.000Z', who: 'claude', kind: 'command', command: 'staged', request: true, mark: 'Marked as staged', text: 'Marked as staged', sendId }];
  sends.answer();
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/T2'), ['Marked as staged']);
  assert.deepEqual(sentNoIds(b).at(-1), ['item-message', { key: 'w/T2', text: '', intent: 'build' }]);
  b.view.unmount();
});

// docs/adr/2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md
// docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
test("a Todo card's thread box has Reply (↵) and Start (⌥↵), which send the message with intent: 'reply' or 'build'; an In Progress card's has Block (⌥↵) and Reply, and the box follows the card's lane", async () => {
  const b = boardOnDom({ open: ['w/T1', 'w/P1'], board: boardOf([workCard('T1'), workCard('P1', { lane: 'progress' })]), threads: { 'w/T1': [], 'w/P1': [] } });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const buttons = (key) => [...form(key).querySelectorAll('button[type="submit"]')].map((el) => [el.dataset.intent ?? null, el.textContent]);
  assert.deepEqual(buttons('w/T1'), [['build', 'Start⌥↵'], ['reply', 'Reply↵']]);
  assert.deepEqual(buttons('w/P1'), [[null, 'Block⌥↵'], ['reply', 'Reply↵']]);
  const send = async (key, text, intent) => {
    form(key).querySelector('textarea').value = text;
    b.page.fire(b.root, 'submit', { target: form(key), submitter: form(key).querySelector(intent ? `button[data-intent="${intent}"]` : 'button[type="submit"]') });
    await b.settle();
  };
  await send('w/T1', 'Use the blue', 'build');
  await send('w/T1', 'Just a reply', 'reply');
  await send('w/P1', 'Later', 'reply');
  assert.deepEqual(sentNoIds(b), [
    ['item-message', { key: 'w/T1', text: 'Use the blue', intent: 'build' }], ['item-message', { key: 'w/T1', text: 'Just a reply', intent: 'reply' }], ['item-message', { key: 'w/P1', text: 'Later', intent: 'reply' }],
  ]);
  // An empty box still sends Start, bare: the board server readies the card and builds at once.
  await send('w/T1', '', 'build');
  assert.deepEqual(sentNoIds(b).at(-1), ['item-message', { key: 'w/T1', text: '', intent: 'build' }]);
  const pressed = [];
  for (const key of ['w/T1', 'w/P1']) form(key).requestSubmit = (s) => pressed.push([key, s?.dataset.intent ?? s?.dataset.confirm ?? null]);
  const key = (k, ev) => { const box = form(k).querySelector('textarea'); return b.page.fire(b.root, 'keydown', { key: 'Enter', target: box, ...ev }).defaultPrevented; };
  assert.deepEqual([key('w/T1', { metaKey: true }), key('w/T1', { altKey: true }), key('w/P1', { ctrlKey: true }), key('w/P1', { altKey: true })], [true, true, true, true]);
  assert.deepEqual(pressed, [['w/T1', 'reply'], ['w/T1', 'build'], ['w/P1', 'reply'], ['w/P1', 'hold']]);
  await b.change({ board: boardOf([workCard('T1', { lane: 'progress' }), workCard('P1', { lane: 'progress' })]) });
  const moved = b.root.querySelector('details.item[data-key="w/T1"]');
  assert.equal(moved.open, false, 'a card that changed lane comes back closed');
  moved.open = true;
  b.page.fire(b.root, 'toggle', { target: moved });
  assert.deepEqual(buttons('w/T1'), [[null, 'Block⌥↵'], ['reply', 'Reply↵']]);
  b.view.unmount();
});

// docs/adr/2026-11-05-1918-done-shows-only-in-in-review-beside-reply.md
test("a thread box's row holds only Grill, Prototype and Visual, with the attach icon inside the text box, and the send pair below", async () => {
  const b = boardOnDom({ open: ['w/T1', 'w/P1'], board: boardOf([workCard('T1'), workCard('P1', { lane: 'progress' })]), threads: { 'w/T1': [], 'w/P1': [] } });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const row = (key) => [...form(key).querySelector('.row').children].map((el) => el.matches('.request-row') ? 'request-row' : el.dataset.sends);
  const icons = (key) => [...form(key).querySelector('.request-row').children].map((el) => ['quick', 'proto', 'grill', 'visual', 'review', 'research'].find((k) => el.hasAttribute('data-' + k)) || (el.matches('label.attach') ? 'attach' : '?'));
  assert.deepEqual(row('w/T1'), ['request-row', 'todo']);
  assert.deepEqual(row('w/P1'), ['request-row', 'progress']);
  for (const key of ['w/T1', 'w/P1']) {
    assert.deepEqual(icons(key), ['grill', 'proto', 'visual']);
    assert.ok(form(key).querySelector('.dz .attach'));
    assert.equal(form(key).querySelector('.request-row .attach'), null);
    assert.ok(form(key).querySelector('.dz .dz-hint'));
  }
  assert.equal(b.root.querySelector('[data-bolt]'), null);
  b.view.unmount();
});

// docs/adr/2026-11-05-1918-done-shows-only-in-in-review-beside-reply.md
test("Done is in the ticket actions of a work card in every lane, right of Block, and also in an In Review card's thread actions, as Done (⌥↵) then Reply (↵)", async () => {
  const cards = [
    workCard('T1', { finishable: true, holdable: true, hasNotes: true }),
    workCard('P1', { lane: 'progress', finishable: true, holdable: true }),
    workCard('R1', { lane: 'review', finishable: true, holdable: true, action: { kind: 'close', url: '#selectedCard=w%2FR1&reply', label: 'Tap Done' } }),
    workCard('S1', { lane: 'review', stale: true, finishable: true, holdable: true }),
    // An answered ask's card waits in In Review for the owner's Done (docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md).
    { ...askCard('a1', 'review'), finishable: true, action: { kind: 'close', url: '#selectedCard=w%2Fa1&reply', label: 'Tap Done' } },
  ];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: Object.fromEntries(cards.map((c) => [c.key, []])), confirm: true });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const sends = (key) => [...form(key).querySelectorAll('button[type="submit"]')].map((el) => el.textContent);
  const actions = (key) => b.root.querySelector(`details.item[data-key="${key}"] .action-row.workflow`)?.querySelectorAll('a, button').map((el) => el.textContent.trim()) ?? [];
  assert.deepEqual(sends('w/R1'), ['Done⌥↵', 'Reply↵']);
  assert.deepEqual(sends('w/S1'), ['Done⌥↵', 'Reply↵']);
  assert.deepEqual(sends('w/a1'), ['Done⌥↵', 'Reply↵']);
  assert.deepEqual(sends('w/P1'), ['Block⌥↵', 'Reply↵']);
  assert.deepEqual(sends('w/T1'), ['Start⌥↵', 'Reply↵']);
  assert.equal(form('w/R1').querySelector('[data-confirm="finish"]').getAttribute('class'), 'closes');
  assert.equal(form('w/a1').querySelector('[data-confirm="finish"]').getAttribute('class'), 'closes');
  // A card waiting only on Done flags every Done button, in the ticket actions as in the thread actions.
  const ticketDone = (key) => b.root.querySelector(`details.item[data-key="${key}"] .action-row.workflow [data-confirm="finish"]`);
  assert.equal(ticketDone('w/R1').getAttribute('class'), 'resolves');
  assert.equal(ticketDone('w/a1').getAttribute('class'), 'resolves');
  assert.equal(ticketDone('w/S1').getAttribute('class'), null);
  for (const key of ['w/T1', 'w/P1']) assert.equal(form(key).querySelector('[data-confirm="finish"]'), null);
  assert.deepEqual(actions('w/T1'), ['Block', 'Done', 'Notes', 'Questions']);
  assert.deepEqual(actions('w/P1'), ['Block', 'Done']);
  assert.deepEqual(actions('w/R1'), ['Block', 'Done']);
  assert.deepEqual(actions('w/a1'), ['Done']);
  // Reply sends the message; Done, tapped or on ⌥↵, confirms and closes the card.
  form('w/R1').querySelector('textarea').value = 'Looks good';
  b.page.fire(b.root, 'submit', { target: form('w/R1'), submitter: form('w/R1').querySelector('button[data-intent="reply"]') });
  await b.settle();
  const pressed = [];
  form('w/R1').requestSubmit = (s) => pressed.push(s.textContent);
  const box = form('w/R1').querySelector('textarea');
  b.page.fire(b.root, 'keydown', { key: 'Enter', target: box, altKey: true });
  assert.deepEqual(pressed, ['Done⌥↵']);
  b.page.fire(b.root, 'submit', { target: form('w/R1'), submitter: form('w/R1').querySelector('[data-confirm="finish"]') });
  await b.settle();
  b.page.fire(b.root, 'click', { target: b.root.querySelector('details.item[data-key="w/T1"] .workflow [data-confirm="finish"]') });
  await b.settle();
  assert.deepEqual(b.confirms.slice(-2), ['Done R1? It moves to Done and Claude stops work on it.', 'Done T1? It moves to Done and Claude stops work on it.']);
  assert.deepEqual(sentNoIds(b), [['item-message', { key: 'w/R1', text: 'Looks good', intent: 'reply' }], ['card-done', { key: 'w/R1' }], ['card-done', { key: 'w/T1' }]]);
  // The box follows the card's lane.
  await b.change({ board: boardOf([{ ...cards[1], lane: 'review' }, ...cards.slice(2)]) });
  const moved = b.root.querySelector('details.item[data-key="w/P1"]');
  moved.open = true;
  b.page.fire(b.root, 'toggle', { target: moved });
  assert.deepEqual(sends('w/P1'), ['Done⌥↵', 'Reply↵']);
  b.view.unmount();
});

// docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
test("an In Progress card's quiet Block opens the Block sheet and its orange Unblock, while the owner's block is on, confirms the unblock; a Done card's quiet Reopen confirms and sends card-reopen; every box's other send is Reply", async () => {
  const cards = [
    workCard('P1', { lane: 'progress', holdable: true }),
    workCard('H1', { lane: 'progress', holdable: true, ownerBlock: { until: null }, blocked: true }),
    workCard('U1', { lane: 'progress', holdable: true, builder: { phase: 'building', pause: { cause: 'usage', words: 'usage limit', paused: true } } }),
    workCard('D1', { lane: 'done' }),
  ];
  const holdChoices = [{ value: '1h', label: '1h', ms: 3_600_000 }];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: { ...boardOf(cards), holdChoices }, threads: Object.fromEntries(cards.map((c) => [c.key, []])), confirm: true });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const sends = (key) => [...form(key).querySelectorAll('button[type="submit"]')].map((el) => [el.textContent, el.getAttribute('class') || '', el.dataset.confirm ?? el.dataset.intent]);
  assert.deepEqual(sends('w/P1'), [['Block⌥↵', '', 'hold'], ['Reply↵', 'primary', 'reply']]);
  assert.deepEqual(sends('w/H1'), [['Unblock⌥↵', 'unblock', 'resume'], ['Reply↵', 'primary', 'reply']]);
  assert.deepEqual(sends('w/U1'), [['Block⌥↵', '', 'hold'], ['Reply↵', 'primary', 'reply']], 'a usage pause is no block of yours');
  assert.deepEqual(sends('w/D1'), [['Reopen⌥↵', '', 'reopen'], ['Reply↵', 'primary', 'reply']]);
  b.page.fire(b.root, 'submit', { target: form('w/P1'), submitter: form('w/P1').querySelector('[data-confirm="hold"]') });
  await b.settle();
  assert.equal(b.root.querySelector('#holdSheet').open, true);
  b.page.fire(b.root.querySelector('#holdClose'), 'click');
  for (const key of ['w/H1', 'w/D1']) {
    b.page.fire(b.root, 'submit', { target: form(key), submitter: form(key).querySelector('[data-confirm]') });
    await b.settle();
    await openAgain(b, key);
  }
  assert.deepEqual(b.confirms.slice(-2), ['Unblock H1? It can start again once nothing else blocks it.', 'Reopen D1? It moves back to In Review.']);
  assert.deepEqual(sentNoIds(b), [['card-hold', { key: 'w/H1', hold: false }], ['card-reopen', { key: 'w/D1' }]]);
  form('w/D1').querySelector('textarea').value = 'One more thing';
  b.page.fire(b.root, 'submit', { target: form('w/D1'), submitter: form('w/D1').querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['item-message', { key: 'w/D1', text: 'One more thing', intent: 'reply' }]);
  b.view.unmount();
});

// docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md
test("a Block, Unblock, Done, Reopen or Cancel under the thread box sends the box's text with its tap and empties the box; an empty box sends the tap alone, and a No on the confirm keeps the text", async () => {
  const cards = [
    workCard('P1', { lane: 'progress', holdable: true }),
    workCard('H1', { lane: 'progress', holdable: true, ownerBlock: { until: null }, blocked: true }),
    workCard('R1', { lane: 'review' }),
    workCard('D1', { lane: 'done' }),
    workCard('S1', { lane: 'todo', phase: 'staging', staging: true }),
  ];
  const holdChoices = [{ value: '1h', label: '1h', ms: 3_600_000 }];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: { ...boardOf(cards), holdChoices }, threads: Object.fromEntries(cards.map((c) => [c.key, []])), confirm: true });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const type = (key, text) => { form(key).querySelector('textarea').value = text; };
  const tap = async (key) => {
    b.page.fire(b.root, 'submit', { target: form(key), submitter: form(key).querySelector('[data-confirm]') });
    await b.settle();
    await openAgain(b, key);
  };
  // Done and Unblock, Reopen and Cancel: the text rides in the same entry as the tap.
  for (const [key, text] of [['w/R1', 'ship it'], ['w/H1', 'back on'], ['w/D1', 'one more'], ['w/S1', 'not yet']]) {
    type(key, text);
    await tap(key);
    assert.equal(form(key).querySelector('textarea').value, '', `${key}'s box empties`);
  }
  assert.deepEqual(sentNoIds(b), [
    ['card-done', { key: 'w/R1', text: 'ship it' }],
    ['card-hold', { key: 'w/H1', text: 'back on', hold: false }],
    ['card-reopen', { key: 'w/D1', text: 'one more' }],
    ['card-cancel', { key: 'w/S1', text: 'not yet' }],
  ]);
  // Block: through its sheet.
  type('w/P1', 'pausing');
  await tap('w/P1');
  assert.equal(form('w/P1').querySelector('textarea').value, 'pausing', 'the sheet is open and the box untouched');
  b.page.fire(b.root.querySelector('#holdSheet'), 'click', { target: b.root.querySelector('#holdSheet [data-hold-for]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-hold', { key: 'w/P1', text: 'pausing', hold: true, for: '1h' }]);
  assert.equal(form('w/P1').querySelector('textarea').value, '');
  // An empty box sends the tap alone.
  const before = sentNoIds(b).length;
  await tap('w/D1');
  assert.deepEqual(sentNoIds(b).slice(before), [['card-reopen', { key: 'w/D1' }]]);
  // A No on the confirm sends nothing and keeps the text.
  b.answers.confirm = false;
  type('w/R1', 'wait');
  await tap('w/R1');
  assert.equal(sentNoIds(b).length, before + 1);
  assert.equal(form('w/R1').querySelector('textarea').value, 'wait');
  b.view.unmount();
});

// An output from the byte `line` on, as shared/run-log.mjs readTail answers a page whose copy's last line begins there.
const outputFrom = (text, line) => ({ text: text.slice(line ?? 0), start: line ?? 0, line: text.lastIndexOf('\n') + 1, size: text.length });

// The build sheet's output, a line a row, without the counting row.
const buildText = (sheet) => [...sheet.querySelectorAll('.build-log .tl-row:not(.build-now)')].map((el) => el.textContent).join('\n');

// docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md
// A board whose card's builds post to posts, answered by answer.of, with its output read from answer.log.
async function buildBoardOn(kind, change = {}) {
  const card = workCard('R1', { ref: 'INT-41', lane: 'progress', holdable: true, try: { kind, script: true, changes: true, ...change } });
  const b = boardOnDom({ open: ['w/R1'], board: boardOf([card]), threads: {}, confirm: true });
  const original = b.page.win.fetch;
  const posts = [], sendIds = [];
  const answer = /** @type {any} */ ({ of: { status: 'started' }, log: 'npm ci\n', reads: 0 });
  b.page.win.fetch = async (url, opts = {}) => {
    if (/\/api\/try(\/kill)?$/.test(url)) { posts.push([url.replace('https://mac.ts.net/board-a', ''), JSON.parse(opts.body)]); sendIds.push(opts.headers['x-kickflip-send']); return { ok: !answer.of.error, status: answer.of.status_code ?? (answer.of.error ? 409 : 200), json: async () => answer.of }; }
    return original(url, opts);
  };
  // The whole output each time, as for a build that began again; reads counts the asks.
  b.server.logs = ({ builds, scripts }) => { if (builds.length) answer.reads++; return { runs: [], scripts, builds: builds.map(() => ({ ...outputFrom(answer.log, null), ...answer.timed })) }; };
  await b.settle();
  const sheet = b.root.querySelector('#buildSheet');
  return { ...b, sheet, posts, sendIds, answer, card, read: b.grew, shows: (next) => b.change({ board: boardOf([{ ...card, try: { ...card.try, ...next } }]) }),
    tap: async (host, selector) => { b.page.fire(host, 'click', { target: b.root.querySelector(selector) }); await b.settle(); } };
}

// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
test('a Build the hub is out of reach for goes again by itself under one send id, its button waiting, and a Kill takes a Build still on its way back', async () => {
  const b = await buildBoardOn('web');
  const button = () => b.root.querySelector('[data-build]');
  b.answer.of = { error: 'Could not start the build: fetch failed', status_code: 502 };
  await b.tap(b.root, '[data-build]');
  assert.deepEqual([unsentTaps(b, 'w/R1').map(([words, how]) => [words, how]), button().disabled], [[['Build started', 'retrying']], true]);
  await retried(b);
  b.answer.of = { status: 'started' };
  await retried(b);
  assert.deepEqual([b.posts.length, new Set(b.sendIds).size, unsentTaps(b, 'w/R1')], [3, 1, []]);

  b.answer.of = { error: 'The hub is restarting', status_code: 503 };
  const { soloTap, soloSends } = b.view.B;
  soloTap('w/R1', 'build');
  await b.settle();
  b.answer.of = { status: 'stopped' };
  soloTap('w/R1', 'kill');
  await b.settle();
  await retried(b);
  assert.deepEqual([b.posts.slice(3).map(([url]) => url), soloSends().length], [['/api/try', '/api/try/kill'], 0]);
  assert.deepEqual(b.sent.map(([kind, data]) => [kind, data.tap.kind]), [['take-back', 'build']]);
  b.view.unmount();
});

// [A Kill names the build it was tapped on](../docs/adr/2026-12-31-1611-a-kill-names-the-build-it-was-tapped-on.md)
test('a Kill the hub did nothing with, its build replaced, leaves no line and frees its button', async () => {
  const b = await buildBoardOn('web', { state: 'ready', id: 'b1', port: 8500, sha: 'abcdef1' });
  await b.tap(b.root, '[data-build-open]');
  b.answer.of = { status: 'gone' };
  await b.tap(b.sheet, '[data-build-kill]');
  assert.deepEqual(b.posts.at(-1), ['/api/try/kill', { key: 'w/R1', build: 'b1' }]);
  assert.deepEqual([unsentTaps(b, 'w/R1'), b.view.B.soloSends().length], [[], 0]);
  assert.equal(b.sheet.querySelector('[data-build-kill]').getAttribute('aria-busy'), null);
  assert.doesNotMatch(b.root.querySelector('[data-thread="w/R1"]').textContent, /Build killed/);
  b.view.unmount();
});

test('Build starts at once with no question, and a refusal reads on its line', async () => {
  for (const kind of ['web', 'app']) {
    const b = await buildBoardOn(kind);
    assert.equal(b.root.querySelector('.workflow').children.at(-1).textContent, 'Build');
    b.answer.of = { error: 'Already running' };
    await b.tap(b.root, '[data-build]');
    assert.deepEqual([b.confirms, b.notices, b.posts, b.sheet.open], [[], [], [['/api/try', { key: 'w/R1' }]], false]);
    assert.match(b.root.querySelector('[data-thread="w/R1"]').textContent, /Build started.*refused: Already running/);
    b.view.unmount();
  }
});

// docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md
test('each line of the output has its time into the build, and the last row counts on by the host’s clock until the build ends', async () => {
  // The host's clock is a day behind the device's.
  const HOST = NOW - 86_400_000;
  const b = await buildBoardOn('app', { state: 'running', since: 's1' });
  const times = () => [...b.sheet.querySelectorAll('.tl-row:not(.build-now) .tl-at')].map((el) => el.dataset.at);
  const row = () => { const el = b.sheet.querySelector('.build-now'); return !el || el.hidden ? null : [el.querySelector('.tl-at').dataset.at, el.querySelector('.build-words').dataset.words]; };
  const text = () => buildText(b.sheet);
  // The next answer: the build started ago seconds ago on the host, and last printed quiet seconds ago.
  const answers = (log, at, ago, quiet) => { b.answer.log = log; b.answer.timed = { times: at, started: HOST - ago * 1000, last: quiet === null ? null : HOST - quiet * 1000, now: HOST }; };
  const { read } = b;
  const passes = (seconds) => { b.page.advance(seconds * 1000); b.page.runTimers(1000); };

  answers('', [], 20, null);
  await read();
  await b.tap(b.root, '[data-build-open]');
  assert.deepEqual([times(), row(), text()], [[], ['0:20', 'No output yet'], '']);
  passes(115);
  assert.deepEqual(row(), ['2:15', 'No output yet (2m)']);
  answers('npm ci\n\n<b>done</b>\n', [3000, 370_000, 3_723_000], 3780, 57);
  await read();
  assert.deepEqual([times(), row(), text()], [['0:03', '6:10', '1:02:03'], ['1:03:00', 'building…'], 'npm ci\n\n<b>done</b>']);
  passes(187);
  assert.deepEqual(row(), ['1:06:07', 'no new output (4m)'], 'it counts on between the reads');

  // The build ends: the row goes at once, and the times stay.
  await b.shows({ state: 'failed', failedAt: 'f1' });
  assert.deepEqual([times(), row()], [['0:03', '6:10', '1:02:03'], null]);

  // A rebuild waits its turn, then starts both again.
  answers('', [], 90, null);
  await b.shows({ state: 'running', since: 's2', waits: 'next, after T-9’s tests' });
  assert.deepEqual([times(), row(), text()], [[], null, 'No output yet.']);
  answers('go\n', [1000], 2, 1);
  await b.shows({ state: 'running', since: 's3', waits: undefined });
  assert.deepEqual([times(), row()], [['0:01'], ['0:02', 'building…']]);

  // Output from before the times were kept has none, and no counting row.
  b.answer.timed = {};
  await b.shows({ state: 'running', since: 's4' });
  assert.deepEqual([times(), row(), text()], [[], null, 'go']);
  b.view.unmount();
});

test('the build sheet follows its build from its output to Visit or Install, and only Kill asks', async () => {
  for (const [kind, word, up, ask] of [['web', 'Visit', { port: 8500 }, 'Its server stops'], ['app', 'Install', { url: 'https://m/app.apk' }, 'Its install link stops working']]) {
    const b = await buildBoardOn(kind, { state: 'running', since: 's1', sha: 'abcdef1234' });
    const foot = () => b.sheet.querySelector('.build-foot').textContent;
    await b.tap(b.root, '[data-build-open]');
    assert.equal(b.sheet.open, true);
    assert.equal(b.sheet.querySelector('.reader-ref').textContent, 'INT-41 · abcdef1');
    assert.equal(buildText(b.sheet), 'npm ci');
    assert.equal(foot(), `Kill${word}`);
    b.answer.log = 'npm ci\n<b>done</b>\n';
    await b.read();
    assert.equal(buildText(b.sheet), 'npm ci\n<b>done</b>', 'its output grows with its log');

    // It fails: the output is read once more, Rebuild takes Kill's place, and starts with no question.
    b.answer.log = 'npm ci\nboom\n';
    await b.shows({ state: 'failed', failedAt: 'f1' });
    assert.equal(buildText(b.sheet), 'npm ci\nboom');
    assert.equal(foot(), `Rebuild${word}`);
    const { reads } = b.answer;
    await b.read();
    assert.equal(b.answer.reads, reads, 'an ended build is not read again');
    await b.tap(b.sheet, '[data-build-rebuild]');
    assert.deepEqual([b.posts.at(-1), b.confirms], [['/api/try', { key: 'w/R1' }], []]);
    assert.equal(b.sheet.querySelector('[data-build-rebuild]').getAttribute('aria-busy'), 'true', 'it spins until the board shows the new build');
    await b.shows({ state: 'running', since: 's2', id: 'b2' });
    assert.equal(b.sheet.querySelector('[data-build-kill]').disabled, false);

    await b.shows({ state: 'ready', since: 's2', id: 'b2', ...up });
    assert.equal(b.sheet.querySelector('a.primary').textContent, word);
    b.answers.confirm = false;
    await b.tap(b.sheet, '[data-build-kill]');
    assert.equal(b.confirms.at(-1), `Kill INT-41’s build? ${ask} until you tap Build.`);
    assert.notEqual(b.posts.at(-1)[0], '/api/try/kill', 'a No kills nothing');
    b.answers.confirm = true;
    b.answer.of = { status: 'stopped' };
    await b.tap(b.sheet, '[data-build-kill]');
    assert.deepEqual(b.posts.at(-1), ['/api/try/kill', { key: 'w/R1', build: 'b2' }]);
    assert.equal(b.sheet.open, true);
    await b.shows({ state: null });
    b.page.runTimers(200);
    assert.equal(b.sheet.open, false, 'killed, the sheet closes');
    assert.equal(b.root.querySelector('[data-build]').textContent, 'Build');
    b.view.unmount();
  }
});

test("on the host's own page, served over http while the tailnet is off, Visit opens the try port at 127.0.0.1", async () => {
  const b = await buildBoardOn('web', { state: 'ready', since: 's1', port: 8500 });
  Object.assign(b.page.win.location, { protocol: 'http:', hostname: 'localhost', href: 'http://localhost:4500/' });
  await b.tap(b.root, '[data-build-open]');
  assert.equal(b.sheet.querySelector('a.primary').getAttribute('href'), 'http://127.0.0.1:8500/');
  b.view.unmount();
});

// [The base branch's build has a task's Build button and sheet](../docs/adr/2026-12-30-2240-the-base-branchs-build-has-a-tasks-button-and-sheet.md)
test("the base branch's button over the lanes opens the build sheet on its own build, live, with Bump, Rebuild and Visit", async () => {
  const b = await buildBoardOn('web');
  const main = { kind: 'web', state: 'running', since: 's1', slug: 'o/r', branch: 'develop', sha: 'abcdef1', at: new Date(NOW).toISOString(), url: null, port: 8500, serving: { sha: '1234567', at: new Date(NOW).toISOString() }, waits: null, tap: false, newest: true, pull: null };
  const shows = (change) => b.change({ board: { ...boardOf([b.card]), main: { ...main, ...change } } });
  const foot = () => [...b.sheet.querySelectorAll('.send-actions > *')].map((el) => el.textContent);
  const note = () => b.sheet.querySelector('.build-note')?.textContent;
  await shows({});
  assert.ok(b.root.innerHTML.indexOf('id="tryMain"') < b.root.innerHTML.indexOf('id="lanes"'));
  await b.tap(b.root, '#tryMain [data-build-open]');
  assert.equal(b.sheet.open, true);
  assert.deepEqual([b.sheet.querySelector('#buildTitle').textContent, b.sheet.querySelector('.reader-ref').textContent], ['develop', 'abcdef1 · 1234567 still up']);
  assert.deepEqual([buildText(b.sheet), foot()], ['npm ci', ['Bump', 'Visit (stale)']]);
  b.answer.log = 'npm ci\n<b>done</b>\n';
  await b.read();
  assert.equal(buildText(b.sheet), 'npm ci\n<b>done</b>', 'its output grows with its log');

  // A refusal reads in the sheet, and the next tap clears it.
  b.answer.of = { error: 'The hub is stopping. Try again after it restarts.' };
  await b.tap(b.sheet, '[data-build-bump]');
  assert.deepEqual([b.posts.at(-1), b.confirms], [['/api/try', { key: 'main' }], []]);
  assert.match(note(), /^The hub is stopping\. Try again after it restarts\. Visit opens 1234567/);
  assert.equal(b.sheet.querySelector('[data-build-bump]').disabled, false);
  b.answer.of = { status: 'started' };
  await b.tap(b.sheet, '[data-build-bump]');
  assert.equal(note(), 'Visit opens 1234567, the version from before this build.');
  assert.equal(b.sheet.querySelector('[data-build-bump]').getAttribute('aria-busy'), 'true', 'it spins until the board shows the build is the owner’s');
  await shows({ tap: true });
  assert.deepEqual(foot(), ['Visit (stale)']);

  // It waits its turn again, then a newer commit lands while it builds.
  await shows({ since: 's2', waits: 'next, after T-9’s tests' });
  assert.equal(b.root.querySelector('#tryMain [data-build-open]').textContent, 'Waiting…');
  assert.match(note(), /^Next, after T-9’s tests\. /);
  await shows({ since: 's3', newest: false });
  assert.deepEqual(foot(), ['Rebuild', 'Visit (stale)']);

  // It fails: the output is read once more, and Rebuild starts it over with no question.
  b.answer.log = 'npm ci\nboom\n';
  await shows({ since: 's3', state: 'failed', newest: false });
  assert.deepEqual([buildText(b.sheet), foot()], ['npm ci\nboom', ['Rebuild', 'Visit (stale)']]);
  await b.tap(b.sheet, '[data-build-rebuild]');
  assert.deepEqual([b.posts.at(-1), b.confirms], [['/api/try', { key: 'main' }], []]);
  await shows({ since: 's4', tap: true });
  await shows({ since: 's4', state: 'ready', serving: null, newest: false });
  assert.deepEqual([b.sheet.open, foot(), b.sheet.querySelector('.reader-ref').textContent], [true, ['Visit'], 'abcdef1']);
  assert.equal(b.sheet.querySelector('a.primary').getAttribute('href'), 'https://mac.ts.net:8500/');

  // A task's build in the same sheet has the sheet's own title.
  b.page.fire(b.sheet, 'cancel');
  b.page.runTimers(200);
  await b.shows({ state: 'failed', since: 's1' });
  await b.tap(b.root, 'details.item [data-build-open]');
  assert.equal(b.sheet.querySelector('#buildTitle').textContent, 'Build');
  b.view.unmount();
});

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test("the base branch's Bump and Rebuild tapped with no signal are marked, go once back in reach, and say a refusal over the board once their sheet is closed", async () => {
  const b = await buildBoardOn('web');
  const main = { kind: 'web', state: 'running', since: 's1', slug: 'o/r', branch: 'develop', sha: 'abcdef1', at: new Date(NOW).toISOString(), url: null, port: 8500, waits: null, tap: false, newest: true, pull: null };
  const shows = (change) => b.change({ board: { ...boardOf([b.card]), main: { ...main, ...change } } });
  const tried = () => b.posts.filter(([url]) => url === '/api/try');
  const win = /** @type {any} */ (b.page.win);
  const online = win.fetch;
  let down = true;
  win.fetch = async (url, opts) => { if (down && url.endsWith('/api/try')) throw new TypeError('Failed to fetch'); return online(url, opts); };
  await shows({});
  await b.tap(b.root, '#tryMain [data-build-open]');
  await b.tap(b.sheet, '[data-build-bump]');
  const bump = () => b.sheet.querySelector('[data-build-bump]');
  assert.deepEqual([bump().classList.contains('retrying'), bump().getAttribute('title'), tried()], [true, 'Not sent, retrying', []]);
  assert.equal(b.sheet.querySelector('.build-note').textContent, 'Visit opens the version from before this build.', 'no signal is no refusal');
  down = false;
  await windClock(b.page);
  await windClock(b.page);
  assert.deepEqual(tried(), [['/api/try', { key: 'main' }]]);

  await shows({ since: 's2', state: 'failed', newest: false });
  down = true;
  await b.tap(b.sheet, '[data-build-rebuild]');
  b.page.fire(b.sheet, 'cancel');
  b.page.runTimers(200);
  const said = [];
  win.BoardToasts.create =() => ({ toast: (text) => said.push(text), destroy() {} });
  b.answer.of = { error: 'The hub is stopping.' };
  down = false;
  await windClock(b.page);
  await windClock(b.page);
  assert.deepEqual([tried().length, said], [2, ['Main wasn’t built: The hub is stopping.']]);
  b.view.unmount();
});

test("Main's refresh icon pulls now and spins only itself until a board shows Main moved, or the answer says nothing was pulled; a tap pulls again after a failure on any device, and a failed pull opens its reason", async () => {
  const main = { kind: 'web', state: 'ready', slug: 'o/r', branch: 'main', sha: 'abcdef1', at: new Date(NOW).toISOString(), url: null, port: 8500, pull: { running: false, error: null } };
  const data = { ...boardOf([]), main };
  const b = boardOnDom({ board: data, threads: {} });
  await b.settle();
  const original = b.page.win.fetch;
  const posts = [];
  let answer, down = false;
  b.page.win.fetch = async (url, opts = {}) => {
    if (url.endsWith('/api/try/main/pull')) {
      posts.push([url, opts.body]);
      if (down) throw new TypeError('Failed to fetch');
      return new Promise((resolve) => { answer = (out, ok = true) => resolve({ ok, status: ok ? 200 : 409, json: async () => out }); });
    }
    return original(url, opts);
  };
  const icon = () => b.root.querySelector('#tryMain [data-main-pull]');
  b.page.fire(b.root, 'click', { target: icon() });
  await b.settle();
  assert.deepEqual(posts, [['https://mac.ts.net/board-a/api/try/main/pull', '{}']]);
  assert.deepEqual(waitState(icon()), WAITING);
  assert.match(b.root.querySelector('#tryMain').textContent, /Built/);
  answer({ commits: 0 });
  await b.settle();
  assert.deepEqual(waitState(icon()), IDLE, 'a pull that brought no commits changes nothing a board shows, so its answer ends the spinner');

  // A pull that brought commits keeps the spinner past its answer, through a board that still shows nothing, until Main moves.
  b.page.fire(b.root, 'click', { target: icon() });
  await b.settle();
  answer({ commits: 2 });
  await b.settle();
  assert.deepEqual(waitState(icon()), WAITING);
  await b.change({ board: data });
  assert.deepEqual(waitState(icon()), WAITING);
  await b.change({ board: { ...data, main: { ...main, sha: '1234567', state: 'running' } } });
  assert.deepEqual(waitState(icon()), IDLE);
  await b.change({ board: data });
  posts.length = 1;

  const failed = { ...data, main: { ...main, pull: { running: false, error: 'can’t pull: local changes' } } };
  b.page.win.innerWidth = 390;
  await b.change({ board: failed });
  assert.match(icon().getAttribute('class'), /failed/);
  const why = () => b.root.querySelector('#tryMain .main-pull-why');
  assert.equal(why().textContent, 'can’t pull: local changes');
  assert.doesNotMatch(why().getAttribute('class'), /open/);
  // A tap pulls on every device, hover or not; the reason opens on its own only when that pull fails.
  const noHover = b.page.win.matchMedia;
  const tapAndAnswer = async (out, ok = true) => {
    b.page.fire(b.root, 'click', { target: icon() });
    await b.settle();
    answer(out, ok);
    await b.settle();
  };
  await tapAndAnswer({ commits: 0, error: 'can’t pull: local changes' });
  assert.equal(posts.length, 2);
  assert.match(why().getAttribute('class'), /open/);
  assert.equal(why().popoverOpen, true, 'the open reason is a popup');
  b.page.fire(b.page.win.document, 'click', { target: b.root.querySelector('#lanes') });
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#lanes') });
  await b.settle();
  assert.doesNotMatch(why().getAttribute('class'), /open/);

  b.page.win.matchMedia = (query) => ({ ...noHover(query), matches: query === '(hover: hover)' || noHover(query).matches });
  await tapAndAnswer({ commits: 0, error: 'can’t pull: local changes' });
  assert.equal(posts.length, 3);
  assert.match(why().getAttribute('class'), /open/);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#lanes') });
  await b.settle();
  b.page.win.matchMedia = noHover;

  await tapAndAnswer({ commits: 0 });
  assert.equal(posts.length, 4);
  assert.doesNotMatch(why().getAttribute('class'), /open/);
  await tapAndAnswer({ error: 'The hub is stopping.' }, false);
  assert.equal(posts.length, 5);
  assert.match(b.root.textContent, /Main wasn’t pulled: The hub is stopping\./);
  assert.doesNotMatch(why().getAttribute('class'), /open/);

  // [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
  down = true;
  posts.length = 0;
  await b.change({ board: data });
  const back = () => b.root.querySelector('#tryMain [data-main-pull-back]');
  assert.equal(back(), null);
  b.page.fire(b.root, 'click', { target: icon() });
  await b.settle();
  assert.match(icon().getAttribute('class'), /changing retrying/);
  assert.equal(icon().getAttribute('aria-label'), 'Pull main: not sent, retrying');
  b.page.fire(b.root, 'click', { target: back() });
  await b.settle();
  assert.deepEqual([back(), waitState(icon())], [null, IDLE], 'taken back, it rests');
  down = false;
  const tried = posts.length;
  // The retry clock's looks over the next while, each short of a try's own time limit.
  const wind = async () => { for (let i = 0; i < 4; i++) { b.page.advance(5000); b.page.runTimers(5000); await b.settle(); } };
  await wind();
  assert.equal(posts.length, tried, 'and never goes');

  down = true;
  b.page.fire(b.root, 'click', { target: icon() });
  await b.settle();
  down = false;
  await wind();
  const landed = posts.length;
  answer({ commits: 0 });
  await b.settle();
  await wind();
  assert.deepEqual([back(), waitState(icon()), posts.length], [null, IDLE, landed], 'back in reach, it goes once');
  b.view.unmount();
});

// docs/adr/2026-12-08-0030-confirmations-are-the-pages-own.md: a card's Done asks in the page's own card, never the
// browser's window.confirm, and sends only on its OK.
test("a card's Done asks in the page's own confirm card, never the browser's, and sends card-done only on its OK", async () => {
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1', { finishable: true, holdable: true })]), threads: { 'w/T1': [] }, realDialogs: true });
  b.page.win.confirm = () => assert.fail('the browser’s confirm is never asked');
  await b.settle();
  const done = () => b.root.querySelector('details.item[data-key="w/T1"] .workflow [data-confirm="finish"]');
  const card = () => b.doc.body.querySelector('dialog.confirm-modal');
  const tap = async (selector) => { b.page.fire(card(), 'click', { target: card().querySelector(selector) }); await b.settle(); };
  done().focus();
  b.page.fire(b.root, 'click', { target: done() });
  await b.settle();
  assert.equal(card().open, true);
  assert.equal(card().querySelector('.confirm-message').textContent, 'Done T1? It moves to Done and Claude stops work on it.');
  assert.equal(b.doc.activeElement, card().querySelector('[data-confirm-yes]'), 'the card focuses its OK');
  await tap('[data-confirm-no]');
  assert.equal(card(), null, 'Cancel closes it');
  assert.equal(b.doc.activeElement, done(), 'and gives the focus back to Done');
  assert.deepEqual(sentNoIds(b), [], 'Cancel sends nothing');
  b.page.fire(b.root, 'click', { target: done() });
  await b.settle();
  await tap('[data-confirm-yes]');
  assert.equal(card(), null);
  assert.deepEqual(sentNoIds(b), [['card-done', { key: 'w/T1' }]]);
  b.view.unmount();
});

// docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md: the bump sits in the card's "…" menu.
test("every bumpable card, closed or open, carries the \"…\" at its top right and no bump in its button rows; its menu's Bump sends card-bump with no confirm, and a bumped card's up arrow or its menu's Unbump sends card-unbump without opening the card", async () => {
  const cards = [
    workCard('T1', { bumpable: true, bumpedAt: '2026-10-30T09:00:00.000Z' }),
    workCard('T2', { bumpable: true, bumpedAt: '2026-10-30T08:00:00.000Z' }),
    workCard('T3', { bumpable: true, holdable: true }),
    workCard('P1', { lane: 'progress', bumpable: true, bumpedAt: '2026-10-30T07:00:00.000Z', holdable: true }),
    workCard('H1', { bumpable: false, ownerBlock: { until: null }, holdable: true }),
  ];
  const b = boardOnDom({ open: ['w/T1', 'w/T3', 'w/H1'], board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const card = (key) => b.root.querySelector(`details.item[data-key="${key}"]`);
  const more = (key) => card(key).querySelector('summary .ask-actions button[data-card-menu]');
  const icon = (key) => bumpItem(b, key);
  const arrow = (key) => card(key).querySelector('summary .ask-actions button.card-bump');
  assert.deepEqual(Object.fromEntries(cards.map((c) => [c.key, more(c.key) ? [icon(c.key)?.textContent ?? null, Boolean(arrow(c.key))] : null])), {
    'w/T1': ['Unbump', true], 'w/T2': ['Unbump', true], 'w/T3': ['Bump', false], 'w/P1': ['Unbump', true], 'w/H1': [null, false],
  });
  for (const key of ['w/T1', 'w/T3', 'w/H1']) assert.equal(card(key).querySelector('.detail .actions [data-card-bump]'), null, key);
  assert.deepEqual(['w/T1', 'w/T3'].map((key) => card(key).querySelector('.detail .action-row.workflow')?.textContent.trim() ?? null), ['Questions', 'BlockQuestions']);

  b.page.fire(b.root, 'click', { target: icon('w/T3') });
  await b.settle();
  b.page.fire(b.root, 'click', { target: icon('w/T2') });
  await b.settle();
  const wasOpen = card('w/P1').open;
  b.page.fire(b.root, 'click', { target: arrow('w/P1') });
  await b.settle();
  assert.equal(card('w/P1').open, wasOpen, 'the arrow does not open the card');
  assert.deepEqual(b.confirms, []);
  assert.deepEqual(sentNoIds(b), [['card-bump', { key: 'w/T3' }], ['card-unbump', { key: 'w/T2' }], ['card-unbump', { key: 'w/P1' }]]);
});

// docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md
test("an open card's + Add tag turns into a search field in its Tags row, a Done card's too; a hit's tap, or Enter for the first, puts the tag on with no confirm and closes the field, and opening + Add link closes it", async () => {
  const cards = [workCard('D1', { lane: 'done', bumpable: false, tags: ['phone'] }), workCard('T1', { bumpable: false, tags: ['phone', 'perf'] })];
  const b = boardOnDom({ open: ['w/D1'], board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const detail = () => b.root.querySelector('details.item[data-key="w/D1"] .detail');
  const field = (row = 'tags') => detail().querySelector(`[data-add-field="${row}"]`);
  const add = (row = 'tags') => b.page.fire(b.root, 'click', { target: detail().querySelector(`button[data-add-open="${row}"]`) });
  const type = (words) => { field().value = words; b.page.fire(b.root, 'input', { target: field() }); };
  const picks = () => [...detail().querySelectorAll('[data-add-pick]')].map((h) => h.dataset.addPick);
  assert.equal(b.root.querySelector('#tagPicker'), null, 'there is no tag popup');
  add();
  assert.ok(field(), 'the add chip became the field');
  assert.deepEqual(picks(), ['perf'], "the card's own tag is its chip");
  b.page.fire(b.root, 'click', { target: detail().querySelector('[data-add-pick="perf"]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-tag', { key: 'w/D1', tag: 'perf', on: true }]);
  assert.equal(field(), null, 'a pick closes the field');
  add();
  type(' dark  mode');
  assert.deepEqual(picks(), ['dark mode']);
  b.page.fire(b.root, 'keydown', { key: 'Enter', target: field() });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-tag', { key: 'w/D1', tag: 'dark mode', on: true }]);
  add();
  type('a,b');
  b.page.fire(b.root, 'keydown', { key: 'Enter', target: field() });
  assert.ok(field(), 'Enter with no hit does nothing');
  add('related');
  assert.deepEqual([field(), Boolean(field('related'))], [null, true], 'one search is open at a time');
  b.page.fire(b.root, 'keydown', { key: 'Escape', target: field('related') });
  assert.equal(field('related'), null);
  assert.equal(sentNoIds(b).length, 2);
  assert.deepEqual(b.confirms, []);
});

// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
test("an open card's + Add blocker, on any lane, takes a task, a typed pull request once the board has checked it, or a condition; each × takes its own off", async () => {
  const cards = [workCard('T1', { bumpable: false, blockers: [{ key: 'w/T2', ref: 'T2', lane: 'todo' }], condition: 'Apple approves build 214' }), workCard('T2', { bumpable: false }),
    workCard('T3', { bumpable: false, title: 'Third card' }), workCard('D4', { lane: 'done', bumpable: false, title: 'Done one' })];
  // The board applies each card-block to the card it answers with.
  const send = (kind, data, server) => {
    const it = server.board.items.find((i) => i.key === data.key);
    if (data.until !== undefined) it.condition = data.on ? data.until : null;
    else it.blockers = data.on ? [...it.blockers, { key: data.dep, ref: data.dep }] : it.blockers.filter((x) => x.key !== data.dep);
    return { id: 'e1', board: structuredClone(server.board) };
  };
  const b = boardOnDom({ open: ['w/T1', 'w/D4'], board: boardOf(cards), threads: {}, confirm: true, send });
  const checked = [];
  b.server.blocker = (params) => { checked.push([params.get('key'), params.get('dep')]); return { name: 'orch:w/A7', ref: 'Orch #7', url: '/orch/#selectedCard=w%2FA7', kind: 'task', route: 'orch', ended: null }; };
  await b.settle();
  const detail = (key = 'w/T1') => b.root.querySelector(`details.item[data-key="${key}"] .detail`);
  const field = () => detail().querySelector('[data-add-field="blocked"]');
  const type = (words) => { field().value = words; b.page.fire(b.root, 'input', { target: field() }); };
  const enter = async () => { b.page.fire(b.root, 'keydown', { key: 'Enter', target: field() }); await b.settle(); };
  const open = () => b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="blocked"]') });
  assert.ok(detail('w/D4').querySelector('button[data-add-open="blocked"]'), 'a Done task has the row too');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-chip-remove="w/T2"]') });
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-chip-remove="until Apple approves build 214"]') });
  await b.settle();
  assert.deepEqual([b.confirms, sentNoIds(b)], [[], []], 'neither asks, and neither is sent yet');
  await undoTimePasses(b);
  assert.deepEqual(sentNoIds(b), [['card-block', { key: 'w/T1', dep: 'w/T2', on: false }], ['card-block', { key: 'w/T1', until: 'Apple approves build 214', on: false }]]);
  assert.equal(detail().querySelector('[data-chip-remove]'), null, 'both chips go');
  open();
  type('third');
  await enter();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-block', { key: 'w/T1', dep: 'w/T3', on: true }], 'Enter takes the task');
  open();
  type('the API ships');
  await enter();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-block', { key: 'w/T1', until: 'the API ships', on: true }], 'Enter takes words that match no task as the condition');
  assert.match(detail().querySelector('.add-chip.cond').textContent, /until the API ships/);
  open();
  type('orch:w/A7');
  assert.equal(detail().querySelector('[data-add-pick=""]').hasAttribute('disabled'), true, 'checking');
  await enter();
  assert.equal(sentNoIds(b).length, 4, 'Enter does nothing while it is checked');
  b.page.runTimers(300);
  await b.settle();
  assert.deepEqual(checked, [['w/T1', 'orch:w/A7']], 'asked once typing rests');
  assert.match(detail().querySelector('[data-add-pick="orch:w/A7"]').textContent, /^Orch #7/, "another board's task reads by its board's name and number");
  b.page.fire(b.root, 'click', { target: detail().querySelector('[data-add-pick="orch:w/A7"]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-block', { key: 'w/T1', dep: 'orch:w/A7', ref: 'Orch #7', url: '/orch/#selectedCard=w%2FA7', on: true }], 'the pick carries the name and link its chip draws while it sends');
  assert.equal(field(), null, 'a pick closes the field');
});

test("an open card's Blocks adds and takes off a task as that task's Blocked by does, and both rows draw it at once", async () => {
  const cards = [workCard('T1', { bumpable: false, blockers: [], blocks: [] }), workCard('T2', { bumpable: false, title: 'Second card', blockers: [], blocks: [] })];
  // The board keeps one link, on the blocked card, and derives Blocks from it.
  const send = (kind, data, server) => {
    const card = (key) => server.board.items.find((i) => i.key === key);
    const [it, dep] = [card(data.key), card(data.dep)];
    const link = (of) => ({ key: of.key, ref: of.ref, lane: of.lane });
    it.blockers = data.on ? [...it.blockers, link(dep)] : it.blockers.filter((x) => x.key !== dep.key);
    dep.blocks = data.on ? [...dep.blocks, link(it)] : dep.blocks.filter((x) => x.key !== it.key);
    return { id: 'e1', board: structuredClone(server.board) };
  };
  const b = boardOnDom({ open: ['w/T1', 'w/T2'], board: boardOf(cards), threads: {}, confirm: true, send });
  await b.settle();
  const detail = (key) => b.root.querySelector(`details.item[data-key="${key}"] .detail`);
  const chips = (key, row) => detail(key).querySelectorAll(`[data-add-row="${row}"]`).map((x) => x.dataset.chipRemove);
  const both = () => [chips('w/T1', 'blocks'), chips('w/T2', 'blocked')];
  b.page.fire(b.root, 'click', { target: detail('w/T1').querySelector('button[data-add-open="blocks"]') });
  const field = () => detail('w/T1').querySelector('[data-add-field="blocks"]');
  field().value = 'second';
  b.page.fire(b.root, 'input', { target: field() });
  b.page.fire(b.root, 'keydown', { key: 'Enter', target: field() });
  assert.deepEqual(both(), [['w/T2'], ['w/T1']], 'drawn before the board answers');
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['card-block', { key: 'w/T2', dep: 'w/T1', on: true }]]);
  b.page.fire(b.root, 'click', { target: detail('w/T1').querySelector('button[data-chip-remove="w/T2"]') });
  await undoTimePasses(b);
  assert.deepEqual(sentNoIds(b).at(-1), ['card-block', { key: 'w/T2', dep: 'w/T1', on: false }]);
  assert.deepEqual(both(), [[], []]);
});

test("an open card's Tags row sits above its Related to: its × turns the tag red, a tap on it brings it back with nothing sent, and left alone it goes and is sent", async () => {
  const cards = [workCard('T1', { bumpable: false, tags: ['phone', 'perf'], related: [{ key: 'w/T2', ref: 'T2', lane: 'todo' }] }), workCard('T2', { bumpable: false })];
  const b = boardOnDom({ open: ['w/T1'], board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const detail = () => b.root.querySelector('details.item[data-key="w/T1"] .detail');
  assert.deepEqual(detail().querySelectorAll('dt').map((dt) => dt.textContent).slice(0, 2), ['Tags', 'Related to']);
  const remove = () => b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-chip-remove="perf"]') });
  const red = () => detail().querySelectorAll('.add-chip.leaving').map((c) => c.dataset.chip);
  const said = () => b.root.querySelector('#chipSaid').textContent;
  const outbox = () => structuredClone(b.view.B.store.get('outbox', []));
  remove();
  assert.deepEqual([red(), outbox().length, threadLines(b, 'w/T1')], [['perf'], 1, []], 'held in the stored outbox, with no line in the thread');
  assert.equal(detail().querySelector('button[data-chip-remove="perf"]').getAttribute('aria-label'), 'Undo removing the tag perf');
  assert.match(said(), /^Removed the tag perf\. Undo button\./);
  b.page.advance(399);
  remove();
  assert.deepEqual(red(), ['perf'], 'the second tap of a double tap leaves it removed');
  b.page.advance(1);
  b.page.fire(b.root, 'click', { target: detail().querySelector('.add-chip.leaving') });
  assert.deepEqual([red(), outbox(), said()], [[], [], 'Brought back the tag perf.']);
  await undoTimePasses(b);
  assert.deepEqual([sentNoIds(b), b.confirms], [[], []], 'undone, it sends nothing');
  remove();
  await undoTimePasses(b, 2900);
  assert.deepEqual([red(), sentNoIds(b)], [['perf'], []], 'red until its time is up');
  await undoTimePasses(b, 100);
  assert.deepEqual(sentNoIds(b), [['card-tag', { key: 'w/T1', tag: 'perf', on: false }]]);
  b.view.unmount();
});

// [A removed chip turns red with an undo, and is sent as it goes](../docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)
test('closing the card or leaving the board sends every red chip at once, each side by side', async () => {
  const leave = {
    'the card closes': (b) => { const el = b.root.querySelector('details.item[data-key="w/T1"]'); el.open = false; b.page.fire(b.root, 'toggle', { target: el }); },
    'the board unmounts': (b) => b.view.unmount(),
  };
  for (const [how, go] of Object.entries(leave)) {
    // No send is ever answered, so one waiting on another would never go. drawn: the thread's lines as each is sent.
    const drawn = [];
    const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1', { bumpable: false, tags: ['one', 'two', 'three'] })]), threads: {}, send: () => { drawn.push(threadLines(b, 'w/T1').length); return new Promise(() => {}); } });
    await b.settle();
    for (const tag of ['one', 'three']) b.page.fire(b.root, 'click', { target: b.root.querySelector(`button[data-chip-remove="${tag}"]`) });
    assert.deepEqual(b.sent, [], how);
    go(b);
    assert.deepEqual(sentNoIds(b), ['one', 'three'].map((tag) => ['card-tag', { key: 'w/T1', tag, on: false }]), how);
    assert.deepEqual(drawn, [0, 0], `${how}: sent before anything is drawn, as a page being left is soon ended`);
    b.view.unmount();
  }
});

test("a red chip another device took off meanwhile sends nothing, and picking a red chip's value in its search brings it back", async () => {
  const T1 = workCard('T1', { bumpable: false, tags: ['one', 'two'] });
  const b = boardOnDom({ open: ['w/T1'], board: { ...boardOf([T1]), version: 'v1' }, threads: {} });
  await b.settle();
  const remove = (tag) => b.page.fire(b.root, 'click', { target: b.root.querySelector(`button[data-chip-remove="${tag}"]`) });
  remove('one');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('button[data-add-open="tags"]') });
  const picks = () => b.root.querySelectorAll('[data-add-pick]').map((h) => h.dataset.addPick);
  assert.deepEqual(picks(), ['one'], 'offered again while it is red');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-add-pick="one"]') });
  assert.equal(b.root.querySelector('.add-chip.leaving'), null);
  await undoTimePasses(b);
  assert.deepEqual(b.sent, [], 'brought back, with nothing sent');
  remove('two');
  await b.change({ board: { ...boardOf([{ ...T1, tags: ['one'] }]), version: 'v2' } });
  await undoTimePasses(b);
  assert.deepEqual([b.sent, structuredClone(b.view.B.store.get('outbox', []))], [[], []]);
  b.view.unmount();
});

test("a removal another page holds stays held as the board loads, and goes once its time has passed", async () => {
  const held = (tag, ms) => ({ sendId: `s-${tag}`, key: 'w/T1', kind: 'card-tag', text: '', files: [], fields: { tag, on: false }, ts: '2026-10-30T10:00:00.000Z', heldUntil: NOW + ms });
  const b = boardOnDom({ open: ['w/T1'], stored: [[OUTBOX, JSON.stringify([held('one', -1), held('two', 8000)])]], board: boardOf([workCard('T1', { bumpable: false, tags: ['one', 'two'] })]), threads: {} });
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['card-tag', { key: 'w/T1', tag: 'one', on: false }]], 'one whose page is gone goes as the board loads');
  assert.ok(b.root.querySelector('button[data-chip-remove="two"]'), 'the one still held draws as the board has it');
  assert.equal(b.root.querySelector('.add-chip.leaving'), null, "another page's undo isn't this one's");
  b.page.advance(8000);
  b.page.runTimers(8000);
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-tag', { key: 'w/T1', tag: 'two', on: false }]);
  b.view.unmount();
});

// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
test("a card's menu offers Add reviewer, which opens the card on its Reviewers row's search; a hit adds that person, and an extra's × removes them", async () => {
  const extra = { reviewers: ['Ann', 'Zoe'], extraReviewers: [{ id: 'rzoe', name: 'Zoe' }] };
  const cards = [workCard('T1', { bumpable: false, ...extra }), workCard('T2', { bumpable: false, reviewers: [], extraReviewers: null }), workCard('D1', { lane: 'done', bumpable: false, ...extra })];
  const reviewers = [{ id: 'rann', name: 'Ann', github: 'ann', picked: true }, { id: 'rbob', name: 'Bob', github: 'bobby', picked: false }, { id: 'rzoe', name: 'Zoe', github: 'zoe', picked: false }];
  const b = boardOnDom({ open: ['w/T2', 'w/D1'], board: { ...boardOf(cards), reviewers }, threads: {}, confirm: true });
  await b.settle();
  const card = (key) => b.root.querySelector(`details.item[data-key="${key}"]`);
  const menu = () => b.root.querySelector('#cardMenu');
  const more = (key) => b.page.fire(b.root, 'click', { target: card(key).querySelector('button[data-card-menu]') });
  const labels = (key) => card(key).querySelectorAll('.detail dt').map((dt) => dt.textContent);
  assert.equal(labels('w/T2').includes('Reviewers'), false, 'a board that opens no PRs has no Reviewers row');
  assert.equal(labels('w/D1').includes('Reviewers'), false, 'nor has a Done card');
  more('w/T2');
  assert.equal(menu().querySelector('button[data-card-reviewers]'), null);
  more('w/T1');
  b.page.fire(b.root, 'click', { target: menu().querySelector('button[data-card-reviewers="w/T1"]') });
  await b.settle();
  const field = () => card('w/T1').querySelector('[data-add-field="reviewers"]');
  assert.deepEqual([card('w/T1').open, Boolean(field()), menu().hidden], [true, true, true]);
  assert.deepEqual(labels('w/T1').slice(0, 3), ['Tags', 'Reviewers', 'Related to']);
  const picks = () => [...card('w/T1').querySelectorAll('[data-add-pick]')].map((h) => h.dataset.addPick);
  assert.deepEqual(picks(), ['rbob'], "neither the board's pick nor the card's extra is offered");
  field().value = 'bobby';
  b.page.fire(b.root, 'input', { target: field() });
  assert.deepEqual(picks(), ['rbob'], 'a GitHub login finds them');
  b.page.fire(b.root, 'click', { target: card('w/T1').querySelector('[data-add-pick="rbob"]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-reviewer', { key: 'w/T1', reviewer: 'rbob', name: 'Bob', on: true }]);
  const removes = () => card('w/T1').querySelectorAll('button[data-add-row="reviewers"]').map((x) => x.dataset.chipRemove);
  assert.equal(removes().includes('rann'), false, "the board's own pick has no ×");
  b.page.fire(b.root, 'click', { target: card('w/T1').querySelector('button[data-chip-remove="rzoe"]') });
  await undoTimePasses(b);
  assert.deepEqual([b.confirms, sentNoIds(b).at(-1)], [[], ['card-reviewer', { key: 'w/T1', reviewer: 'rzoe', name: 'Zoe', on: false }]]);
});

// [A pull request with no reviewer asks the owner for one](../docs/adr/2026-12-31-0244-a-pull-request-with-no-reviewer-asks-the-owner-for-one.md)
test("a task asking for a reviewer offers Add reviewer on its summary and before its Merge, each opening its Reviewers row's search, and a pick takes both off at once", async () => {
  const pr = { url: 'https://github.com/o/r/pull/7', number: 7, state: 'OPEN', status: 'open', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', checks: { state: 'pass' } };
  const asking = (id) => workCard(id, { lane: 'review', bumpable: false, pr, prs: [pr], reviewers: [], extraReviewers: [], review: {}, mergeWait: 'Waiting for a review',
    action: { kind: 'reviewer', url: `#selectedCard=w%2F${id}`, label: 'Add reviewer' }, next: 'Add reviewer', ownerNext: 'Add reviewer' });
  const reviewers = [{ id: 'rbob', name: 'Bob', github: 'bobby', picked: false }];
  for (const from of ['summary', '.detail .actions']) {
    // The send never lands, so what the page draws is its own.
    const b = boardOnDom({ open: from === 'summary' ? [] : ['w/T1'], board: { ...boardOf([asking('T1')]), reviewers }, threads: {}, send: () => new Promise(() => {}) });
    await b.settle();
    const card = () => b.root.querySelector('details.item[data-key="w/T1"]');
    if (from !== 'summary') assert.deepEqual(card().querySelectorAll('.action-row.workflow button').map((x) => x.textContent).slice(-2), ['Add reviewer', 'Merge']);
    const click = b.page.fire(b.root, 'click', { target: card().querySelector(`${from} button[data-card-reviewers="w/T1"]`) });
    await b.settle();
    assert.equal(click.defaultPrevented, true, from);
    assert.deepEqual([card().open, Boolean(card().querySelector('[data-add-field="reviewers"]'))], [true, true], from);
    b.page.fire(b.root, 'click', { target: card().querySelector('[data-add-pick="rbob"]') });
    await b.settle();
    assert.deepEqual(sentNoIds(b).at(-1), ['card-reviewer', { key: 'w/T1', reviewer: 'rbob', name: 'Bob', on: true }]);
    assert.equal(card().querySelector('button[data-card-reviewers]'), null, from);
    b.view.unmount();
  }
});

// docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md
test("an open card's + Add link turns into a search field in its Related to row; a hit's tap links the card and closes the field, a link's × unlinks it, Esc or a tap away closes the field with no confirm", async () => {
  const cards = [workCard('T1', { bumpable: false, related: [{ key: 'w/T2', ref: 'T2', lane: 'todo' }] }), workCard('T2', { bumpable: false }), workCard('T3', { bumpable: false, title: 'Third card' }), workCard('D4', { lane: 'done', bumpable: false, title: 'Third done' })];
  const b = boardOnDom({ open: ['w/T1'], board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const detail = () => b.root.querySelector('details.item[data-key="w/T1"] .detail');
  const field = () => detail().querySelector('[data-add-field="related"]');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-chip-remove="w/T2"]') });
  await undoTimePasses(b);
  assert.deepEqual(sentNoIds(b), [['card-relate', { key: 'w/T1', other: 'w/T2', on: false }]]);
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="related"]') });
  assert.ok(field(), 'the add chip became the field');
  assert.equal(detail().querySelector('button[data-add-open="related"]'), null);
  field().value = 'third';
  b.page.fire(b.root, 'input', { target: field() });
  assert.deepEqual([...detail().querySelectorAll('[data-add-pick]')].map((h) => h.dataset.addPick), ['w/T3', 'w/D4']);
  b.page.fire(b.root, 'click', { target: detail().querySelector('[data-add-pick="w/D4"]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b).at(-1), ['card-relate', { key: 'w/T1', other: 'w/D4', on: true }]);
  assert.equal(field(), null, 'a pick closes the field');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="related"]') });
  field().value = 'third';
  b.page.fire(b.root, 'input', { target: field() });
  const enter = b.page.fire(b.root, 'keydown', { key: 'Enter', target: field() });
  await b.settle();
  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(sentNoIds(b).at(-1), ['card-relate', { key: 'w/T1', other: 'w/T3', on: true }], 'Enter picks the first hit');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="related"]') });
  b.page.fire(b.root, 'keydown', { key: 'Escape', target: field() });
  assert.equal(field(), null, 'Esc closes the field');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="related"]') });
  b.page.fire(b.root, 'click', { target: detail().querySelector('dt') });
  assert.equal(field(), null, 'a tap away closes the field');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="related"]') });
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-cancel]') });
  assert.equal(field(), null, 'its × closes the field');
  assert.equal(sentNoIds(b).length, 3);
  assert.deepEqual(b.confirms, []);
});

// docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md
// A send that waits for the test: answer() settles the oldest, with the server's board, or refuses it with reason.
// What a board sent, without the send id the outbox gives each thread message.
function sentNoIds(b) {
  return JSON.parse(JSON.stringify(b.sent)).map(([kind, { sendId, ...data }]) => [kind, data]);
}
// ms of a removed chip's 3 s undo time (app-chip-undo.js), whose clock ticks every 100 ms.
async function undoTimePasses(b, ms = 3000) {
  b.page.advance(ms);
  b.page.runTimers(100);
  // The shrink.
  b.page.runTimers(240);
  await b.settle();
}
function heldSends() {
  const waiting = [];
  const send = (kind, data, server) => new Promise((resolve, reject) => {
    waiting.push({ ok: (more) => resolve({ id: 'e1', board: structuredClone(server.board), ...more }), fail: (status, reason) => reject(Object.assign(new Error(`send failed: ${status}`), { status, reason })) });
  });
  return { send, waiting,
    // The oldest POST out answers: the board, with more on it as a take-back's {taken, why}; an error, which retries; or
    // a refusal, which doesn't.
    answer: (ok = true, more = {}) => (ok ? waiting.shift().ok(more) : waiting.shift().fail(500, '')), refuse: (reason) => waiting.shift().fail(409, reason) };
}
// ms pass, and the retries due by then go.
async function retried(b, ms = 5000) {
  b.page.advance(ms);
  b.page.runTimers(250);
  await b.settle();
}
// Where each send in the browser's outbox is, as its line reads it.
const outboxStates = (b, box = OUTBOX) => JSON.parse(b.storage.get(box) || '[]').map((m) => b.page.win.BoardUI.stateOf(m)).map((s) => `${s.back ? 'back ' : ''}${s.state}`);
const boardGets = (b) => b.gets.filter((p) => p.endsWith('/api/board')).length;
// docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md: a card's Bump or Unbump, in its "…" menu,
// which this opens unless it is open on the card already.
function bumpItem(b, key) {
  const menu = b.root.querySelector('#cardMenu');
  if (menu.hidden || menu.dataset.key !== key) b.page.fire(b.root, 'click', { target: b.root.querySelector(`details.item[data-key="${key}"] button[data-card-menu]`) });
  return menu.querySelector('button[data-card-bump]');
}
// Opens card key where it is shut, as a card that changed lane is.
async function openAgain(b, key) {
  const el = b.root.querySelector(`details.item[data-key="${key}"]`);
  if (el.open) return;
  el.open = true;
  b.page.fire(b.root, 'toggle', { target: el });
  await b.settle();
}
const laneOfCard = (b, key) => b.root.querySelector(`details.item[data-key="${key}"]`).closest('.lane').dataset.lane;
// A waiting button is disabled, marked busy, and keeps its content, which page.css hides behind a spinner.
const waitState = (el) => [el.disabled, el.classList.contains('tap-waiting'), el.getAttribute('aria-busy')];
const WAITING = [true, true, 'true'];
const IDLE = [false, false, null];
const REFUSED = 'Couldn’t write t/T1 to its item file: EACCES: permission denied';

test("waitOn keeps a button waiting through a repaint that replaces it, found again by its data attributes, and settling gives it back the disabled state of its latest markup", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  const { setHTML, waitOn } = page.win.BoardUI;
  const root = page.win.document.body.appendChild(new Element('div'));
  const row = (lead, disabled) => `<div data-lead="${lead}"><button class="primary" data-confirm="hold" data-key="w/T1"${disabled ? ' disabled' : ''}>Hold</button><button>Other</button></div>`;
  setHTML(root, row('span', false));
  const hold = () => root.querySelector('[data-confirm="hold"]');
  let answer;
  const first = hold();
  const sent = waitOn(first, new Promise((resolve) => { answer = resolve; }));
  assert.deepEqual([waitState(hold()), hold().getAttribute('class')], [WAITING, 'primary tap-waiting']);
  setHTML(root, `<p></p>${row('em', true)}`);
  assert.notEqual(hold(), first);
  assert.deepEqual([waitState(hold()), hold().textContent, waitState(root.querySelector('button:not([data-key])'))], [WAITING, 'Hold', IDLE]);
  answer('ok');
  assert.equal(await sent, 'ok');
  assert.deepEqual([hold().disabled, hold().classList.contains('tap-waiting'), hold().getAttribute('aria-busy')], [true, false, null]);
});

// docs/adr/2026-11-03-1915-every-pending-control-waits-in-one-style.md
test("waitOn with a group disables every choice of the setting while one saves, the spinner only in the tapped one, through a repaint, and settling gives each back its own disabled state", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  const { setHTML, waitOn } = page.win.BoardUI;
  const root = page.win.document.body.appendChild(new Element('div'));
  const seg = (off) => `<div role="group"><button data-pick="a">A</button><button data-pick="b">B</button><button data-pick="c"${off ? ' disabled' : ''}>C</button></div>`;
  setHTML(root, seg(true));
  const pick = (v) => root.querySelector(`[data-pick="${v}"]`);
  let answer;
  const sent = waitOn(pick('b'), new Promise((resolve) => { answer = resolve; }), { group: root.querySelectorAll('button') });
  const looks = () => ['a', 'b', 'c'].map((v) => [pick(v).disabled, pick(v).getAttribute('aria-busy'), pick(v).classList.contains('tap-blocked')]);
  assert.deepEqual(looks(), [[true, null, true], [true, 'true', false], [true, null, true]]);
  setHTML(root, `<p></p>${seg(false)}`);
  assert.deepEqual(looks(), [[true, null, true], [true, 'true', false], [true, null, true]], 'a repaint keeps the whole group waiting');
  answer();
  await sent;
  assert.deepEqual(looks(), [[false, null, false], [false, null, false], [false, null, false]]);
});

test("waitOn on a toggle, select or field keeps its face, disabled, with a spinner just before it, or after its caption in a .tk-field, and a button drawn busy in its markup stays busy once the tap settles", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  const { waitOn, BUSY } = page.win.BoardUI;
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = '<label class="who"><span>Auto-merge</span><input type="checkbox" class="toggle" id="autoMerge"></label>'
    + `<label class="tk-field"><span>Team</span><select data-tk="team"><option>ENG</option></select></label><button data-confirm="merge"${BUSY}>Merge</button>`;
  const toggle = root.querySelector('#autoMerge');
  const select = root.querySelector('select');
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  const saves = Promise.all([waitOn(toggle, held), waitOn(select, held)]);
  const spinners = () => root.querySelectorAll('.tap-beside').map((s) => s.parentNode.tagName + (s.nextSibling === toggle ? ' before the toggle' : ''));
  assert.deepEqual([toggle.disabled, toggle.getAttribute('aria-busy'), select.disabled, spinners()], [true, 'true', true, ['LABEL before the toggle', 'SPAN']]);
  assert.equal(root.querySelector('.tk-field > span').textContent, 'Team');
  const merge = root.querySelector('[data-confirm="merge"]');
  const merging = waitOn(merge, held);
  answer();
  await Promise.all([saves, merging]);
  assert.deepEqual([toggle.disabled, toggle.getAttribute('aria-busy'), select.disabled, spinners()], [false, null, false, []]);
  assert.deepEqual([merge.disabled, merge.getAttribute('aria-busy'), merge.classList.contains('tap-waiting')], [true, 'true', false]);
});

// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
test("a bump or unbump goes through the card's outbox: its card moves and its arrow pulses at once, and its line's icon pulses in the card's thread until the POST's board lands with no reload of its own; one that failed stays drawn as it retries, and a refusal says why on the card and draws it as the board has it", async () => {
  const T1 = workCard('T1', { bumpable: true, bumpedAt: '2026-10-30T09:00:00.000Z', sortAt: '2026-10-01T00:00:00.000Z', order: 0 });
  const T2 = workCard('T2', { bumpable: true, sortAt: '2026-10-03T00:00:00.000Z', order: 1 });
  const T3 = workCard('T3', { bumpable: true, sortAt: '2026-10-02T00:00:00.000Z', order: 2 });
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1', 'w/T3'], board: boardOf([T1, T2, T3]), threads: { 'w/T1': [], 'w/T3': [] }, send: sends.send, confirm: true });
  await b.settle();
  const order = () => b.root.querySelectorAll('.lane[data-lane="todo"] details.item').map((el) => el.dataset.key);
  const icon = (key) => b.root.querySelector(`details.item[data-key="${key}"] button[data-card-menu]`);
  // docs/adr/2026-12-14-1240-a-bumped-card-shows-an-orange-double-chevron.md
  const arrow = (key) => b.root.querySelector(`details.item[data-key="${key}"] summary button.card-bump`);
  const rows = () => ['w/T3', 'w/T1'].flatMap((key) => unsentTaps(b, key).map(([words, state]) => `${key} ${words} ${state}`));
  assert.deepEqual(order(), ['w/T1', 'w/T2', 'w/T3']);

  b.page.fire(b.root, 'click', { target: bumpItem(b, 'w/T3') });
  await b.settle();
  const marks = (key) => ['trying', 'retrying', 'off'].filter((c) => arrow(key).classList.contains(c));
  assert.deepEqual([order(), marks('w/T3'), rows()], [['w/T1', 'w/T3', 'w/T2'], ['trying'], ['w/T3 Bumped to top of lane sending']], 'it moves at once');
  assert.equal(b.root.querySelectorAll('#newStrip .new-entry[data-send]').length, 0, 'no New strip row');
  assert.match(bumpItem(b, 'w/T3').textContent, /Unbump/);
  b.page.fire(b.root, 'click', { target: icon('w/T3') });
  const loads = boardGets(b);
  b.server.board = boardOf([{ ...T3, bumpedAt: '2026-10-30T10:00:00.000Z' }, T1, T2]);
  sends.answer();
  await b.settle();
  assert.deepEqual([order(), marks('w/T3'), rows()], [['w/T3', 'w/T1', 'w/T2'], [], []]);
  assert.equal(boardGets(b), loads);

  b.page.fire(b.root, 'click', { target: bumpItem(b, 'w/T1') });
  await b.settle();
  assert.deepEqual([waitState(icon('w/T1')), marks('w/T1')], [IDLE, ['trying', 'off']], 'the arrow stays while its unbump sends');
  sends.answer(false);
  await b.settle();
  assert.deepEqual([marks('w/T1'), rows()], [['trying', 'retrying', 'off'], ['w/T1 Unbumped retrying']]);
  await retried(b);
  sends.refuse('It moved on.');
  await b.settle();
  assert.deepEqual([order(), marks('w/T1'), rows()], [['w/T3', 'w/T1', 'w/T2'], [], ['w/T1 Unbumped refused: It moved on.']]);
  assert.match(b.root.querySelector('details.item[data-key="w/T1"] .sub.refused').textContent, /^Not unbumped: It moved on\./);
  assert.match(bumpItem(b, 'w/T1').textContent, /Unbump/, 'a refusal brings the menu item back');
  b.page.fire(b.root, 'click', { target: icon('w/T1') });
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-thread="w/T1"] button[data-unsend]') });
  await b.settle();
  assert.deepEqual([b.confirms, Boolean(arrow('w/T1')), rows()], [[], true, []]);
  assert.deepEqual(sentNoIds(b), [['card-bump', { key: 'w/T3' }], ['card-unbump', { key: 'w/T1' }], ['card-unbump', { key: 'w/T1' }]]);
  b.view.unmount();
});

// [Force run is a group of its own, one step above a bump](../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
test('a tap on Force run moves its card above the bumped ones at once, and one that turns it off moves it back', async () => {
  const T1 = workCard('T1', { bumpable: true, bumpedAt: '2026-10-30T09:00:00.000Z', sortAt: '2026-10-01T00:00:00.000Z', order: 0 });
  const T2 = workCard('T2', { bumpable: true, sortAt: '2026-10-02T00:00:00.000Z', order: 1 });
  const T3 = workCard('T3', { bumpable: true, sortAt: '2026-10-03T00:00:00.000Z', order: 2 });
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([T1, T2, T3]), threads: {}, send: sends.send });
  await b.settle();
  const order = () => b.root.querySelectorAll('.lane[data-lane="todo"] details.item').map((el) => el.dataset.key);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('details.item[data-key="w/T3"] button[data-card-menu]') });
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#cardMenu button[data-card-force]') });
  await b.settle();
  assert.deepEqual(order(), ['w/T3', 'w/T1', 'w/T2']);
  b.server.board = boardOf([{ ...T3, forcedAt: '2026-10-30T10:00:00.000Z' }, T1, T2]);
  sends.answer();
  await b.settle();
  assert.deepEqual(order(), ['w/T3', 'w/T1', 'w/T2']);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('details.item[data-key="w/T3"] summary button.card-force') });
  await b.settle();
  assert.deepEqual(order(), ['w/T1', 'w/T2', 'w/T3']);
  b.view.unmount();
});

// docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md
const newAsk =(id, at, state = 'waiting', text = `Task ${id}`) => ({ ...askCard(id, 'todo'), isNew: true, created: at, sortAt: at, ask: { eventId: id, askedAt: at, since: at, state, text, canEdit: true } });
test("a sent ask sits in the New strip above the lanes, never in Todo, reading waiting… then thinking…; once ingested it links to its ticket or the card it was added to, with Dismiss in place of Edit and Delete, until it is dismissed or that card is read", async () => {
  const waiting = newAsk('a1', '2026-10-30T09:00:00.000Z', 'waiting', 'Fix the header\nIt jumps on scroll');
  const working = newAsk('a2', '2026-10-30T09:10:00.000Z', 'working', 'Dark mode');
  const made = { ...askCard('a3', 'todo'), id: 'T-7', key: 'w/T-7', ref: 'T-7', title: 'feat: rate limits', phase: 'discussing', turn: 'owner', created: '2026-10-30T08:00:00.000Z', ingested: { at: '2026-10-30T09:20:00.000Z', text: 'Rate limits per API key' } };
  const readAlready = { ...made, id: 'T-8', key: 'w/T-8', ref: 'T-8', fromAsk: 'a5', ingested: { at: '2026-10-30T07:00:00.000Z', text: 'Old' } };
  const into = workCard('T-2', { title: 'Header polish' });
  const merges = [{ key: 'w/T-2', ref: 'T-2', text: 'Also the footer', at: '2026-10-30T09:30:00.000Z', id: 'a4', askedAt: '2026-10-30T09:15:00.000Z', message: 'Also the footer\nand the nav' }];
  const seen = { 'w/T-7': '2026-10-30T09:00:00.000Z', 'w/T-8': '2026-10-30T08:00:00.000Z', 'w/T-2': '2026-10-30T09:00:00.000Z' };
  const b = boardOnDom({ board: { ...boardOf([waiting, working, made, readAlready, into]), merges }, seen, threads: {}, width: 1280 });
  await b.settle();
  const strip = () => b.root.querySelector('#newStrip');
  const afterClick = async () => { b.page.runTimers(0); await b.settle(); };
  const entries = () => strip().querySelectorAll('.new-entry');
  const entry = (id) => strip().querySelector(`.new-entry[data-new="${id}"]`);
  // Above the lanes, titled New with its count; its entries are the asks, oldest sent first.
  assert.equal(strip().hidden, false);
  const ids = strip().parentNode.childNodes.filter((n) => n.nodeType === 1).map((n) => n.getAttribute('id'));
  assert.equal(ids.indexOf('newStrip') + 1, ids.indexOf('lanes'), 'the strip sits directly above the lanes');
  assert.deepEqual([strip().querySelector('summary .lane-name').textContent, strip().querySelector('summary .count').textContent], ['New', '4']);
  assert.deepEqual(entries().map((el) => el.dataset.new), ['a3', 'a1', 'a2', 'a4']);
  assert.deepEqual(entries().map((el) => el.querySelector('.new-msg').innerHTML), ['<p>Rate limits per API key</p>', '<p>Fix the header<br>It jumps on scroll</p>', '<p>Dark mode</p>', '<p>Also the footer<br>and the nav</p>']);
  assert.deepEqual(entries().map((el) => el.querySelector('.new-line').textContent.trim().replace(/^.*?\d{1,2}:\d{2}\s?[AP]M · /i, '').replace(/… \(\d.*\)$/, '… (age)')), ['Ticket created: T-7', 'waiting… (age)', 'thinking… (age)', 'Added to T-2']);
  assert.equal(entry('a1').querySelector('.new-line .pickup-wait').dataset.word, 'waiting…', 'grey, counting up in place');
  assert.equal(b.root.querySelector('#lanes [data-key="w/a1"], #lanes [data-key="w/a2"]'), null);
  assert.deepEqual(b.root.querySelectorAll('.lane[data-lane="todo"] details.item').map((el) => el.dataset.key), ['w/T-7', 'w/T-8', 'w/T-2']);
  // Waiting and thinking entries delete their ask and have no Edit; ingested ones link to the card and dismiss.
  assert.deepEqual(['a1', 'a2'].map((id) => [entry(id).querySelector('button[data-edit]'), entry(id).querySelector('button[data-withdraw]')?.dataset.withdraw, entry(id).querySelector('[data-dismiss-new]')]), [[null, 'a1', null], [null, 'a2', null]]);
  assert.deepEqual(['a3', 'a4'].map((id) => [entry(id).querySelector('a.new-link').getAttribute('href'), entry(id).querySelector('button[data-edit], button[data-withdraw]'), entry(id).querySelector('button[data-dismiss-new]').getAttribute('aria-label') + '|' + entry(id).querySelector('button[data-dismiss-new]').textContent]),
    [['#selectedCard=w%2FT-7', null, 'Dismiss|'], ['#selectedCard=w%2FT-2', null, 'Dismiss|']]);
  // Dismiss asks nothing and marks the card read at the ingest, on every device.
  b.page.fire(b.root, 'click', { target: entry('a3').querySelector('button[data-dismiss-new]') });
  b.page.fire(b.root, 'click', { target: entry('a4').querySelector('button[data-dismiss-new]') });
  await afterClick();
  assert.deepEqual(b.confirms, []);
  assert.deepEqual(b.posts.filter(([p]) => p.endsWith('/api/read')).map(([, body]) => body), [{ marks: { 'w/T-7': '2026-10-30T09:20:00.000Z' } }, { marks: { 'w/T-2': '2026-10-30T09:30:00.000Z' } }]);
  assert.deepEqual(entries().map((el) => el.dataset.new), ['a1', 'a2']);
  // With nothing in it, the strip hides.
  await b.change({ board: { ...boardOf([made, into]), merges } });
  assert.equal(strip().hidden, true);
  b.view.unmount();
});

// docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md
// docs/adr/2026-11-16-0946-a-link-onto-a-card-awaiting-a-reply-needs-that-reply-first.md
test("a link to a task still in New opens its row in the New strip, tinted, and opens no card; once triaged the same link opens its card", async () => {
  const b = boardOnDom({ board: boardOf([newAsk('a1', '2026-10-30T09:00:00.000Z'), workCard('T1')]), threads: {}, width: 1280 });
  await b.settle();
  const scrolled = [];
  b.root.constructor.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.dataset.new ? `new:${this.dataset.new}` : this.dataset.key); };
  const follow = async (hash) => { b.page.win.location.hash = hash; b.page.fire(vm.runInContext('window', b.page.win), 'hashchange'); await b.settle(); };
  await follow('#selectedCard=w%2Fa1');
  const row = b.root.querySelector('#newStrip .new-entry[data-new="a1"]');
  assert.deepEqual([scrolled, row.classList.contains('tint')], [['new:a1'], true]);
  assert.equal(b.view.B.state.openItems.has('w/a1'), false, 'no card opens for it');
  await b.change({ board: boardOf([{ ...newAsk('a1', '2026-10-30T09:00:00.000Z'), isNew: false, phase: 'discussing' }, workCard('T1')]) });
  scrolled.length = 0;
  await follow('#selectedCard=w%2FT1');
  await follow('#selectedCard=w%2Fa1');
  assert.deepEqual(scrolled, ['w/T1', 'w/a1']);
  b.view.unmount();
});

test('a New task waiting for pick-up counts its waiting… up from when it was asked, through the shared duration', async () => {
  const askedAt = new Date(NOW - 12 * 60000 - 5000).toISOString();
  const waiting = newAsk('a1', askedAt);
  waiting.ask.askedAt = askedAt;
  const b = boardOnDom({ board: boardOf([waiting]), seen: {}, threads: {}, width: 1280 });
  await b.settle();
  const status = b.root.querySelector('#newStrip .new-entry[data-new="a1"] .pickup-wait');
  assert.equal(status.textContent.trim(), 'waiting… (12m)');
  assert.equal(status.dataset.since, askedAt);
  b.view.unmount();
});

test("a New strip link still names its ticket when the browser follows it: the strip repaints after the click, and the clicked entry is removed, not reused for the next", async () => {
  const mk = (n, ask, at) => ({ ...askCard(ask, 'todo'), id: `T-${n}`, key: `w/T-${n}`, ref: `T-${n}`, title: `feat: ticket ${n}`, phase: 'discussing', turn: 'owner', created: '2026-10-30T08:00:00.000Z', ingested: { at, text: `Ask ${n}` } });
  const b = boardOnDom({ board: boardOf([mk(7, 'a3', '2026-10-30T09:20:00.000Z'), mk(8, 'a5', '2026-10-30T09:25:00.000Z')]), seen: {}, threads: {}, width: 1280 });
  await b.settle();
  const links = () => b.root.querySelectorAll('#newStrip a.new-link');
  const [first, second] = links();
  assert.deepEqual([first.getAttribute('href'), second.getAttribute('href')], ['#selectedCard=w%2FT-7', '#selectedCard=w%2FT-8']);
  b.page.fire(b.root, 'click', { target: first });
  assert.equal(first.getAttribute('href'), '#selectedCard=w%2FT-7', 'the link the browser follows is unchanged by the click');
  b.page.runTimers(0);
  await b.settle();
  assert.deepEqual(links().map((a) => a.getAttribute('href')), ['#selectedCard=w%2FT-8']);
  assert.equal(links()[0], second, 'the second entry keeps its own node');
  b.page.fire(b.root, 'click', { target: second });
  assert.equal(second.getAttribute('href'), '#selectedCard=w%2FT-8', 'a lone entry keeps its link through its click');
  b.page.runTimers(0);
  await b.settle();
  b.view.unmount();
});

// docs/adr/2026-11-18-2330-deleting-a-new-ask-reads-deleting-on-its-own-row.md
test("deleting an ask from the New strip is one events POST through the outbox that marks the ask's own row: its trash goes and it reads <time> · deleting…, with no row of its own, until the board stops listing the ask; a refusal says why, and its X gives the row its Delete back", async () => {
  const a1 = newAsk('a1', '2026-10-30T09:00:00.000Z');
  const a2 = newAsk('a2', '2026-10-30T09:10:00.000Z');
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([a1, a2]), threads: {}, send: sends.send, confirm: true });
  await b.settle();
  const rows = () => b.root.querySelectorAll('#newStrip .new-entry').map((el) => el.dataset.new);
  const row = (id) => b.root.querySelector(`#newStrip .new-entry[data-new="${id}"]`);
  const trash = (id) => row(id).querySelector('button[data-withdraw]');
  const foot = (id) => askFoot(row(id)).slice(1).join(' · ');
  b.page.fire(b.root, 'click', { target: trash('a1') });
  await b.settle();
  assert.deepEqual([rows(), trash('a1'), foot('a1'), waitState(trash('a2'))], [['a1', 'a2'], null, 'deleting…', IDLE]);
  // The board's answer still lists the ask: the row stays deleting…, its trash never back in between.
  sends.answer();
  await b.settle();
  assert.deepEqual([rows(), trash('a1'), foot('a1')], [['a1', 'a2'], null, 'deleting…']);
  await b.change({ board: boardOf([a2]) });
  assert.deepEqual(rows(), ['a2']);

  b.page.fire(b.root, 'click', { target: trash('a2') });
  await b.settle();
  sends.answer(false);
  await b.settle();
  const [withdrawal] = JSON.parse(b.storage.get(OUTBOX));
  assert.deepEqual([rows(), trash('a2'), foot('a2'), Boolean(row('a2').querySelector('button[data-unsend]'))], [['a2'], null, 'deleting…', true], 'retrying, it can be taken back');
  b.page.fire(b.root, 'click', { target: row('a2').querySelector(`button[data-try="${withdrawal.sendId}"]`) });
  await b.settle();
  sends.refuse('A build has already started on T-a2.');
  await b.settle();
  assert.equal(foot('a2'), 'refused: A build has already started on T-a2.');
  b.page.fire(b.root, 'click', { target: row('a2').querySelector(`button[data-unsend="${withdrawal.sendId}"]`) });
  await b.settle();
  assert.deepEqual([rows(), Boolean(trash('a2')), JSON.parse(b.storage.get(OUTBOX))], [['a2'], true, []]);
  assert.match(foot('a2'), /^waiting…/);
  assert.deepEqual(sentNoIds(b), [['ask-withdrawn', { id: 'a1', key: 'w/a1' }], ['ask-withdrawn', { id: 'a2', key: 'w/a2' }], ['ask-withdrawn', { id: 'a2', key: 'w/a2' }]]);
  assert.deepEqual(b.posts, [], 'nothing posts besides the events POSTs');
  b.view.unmount();
});

test("a New task deleted before the board has it sends its withdrawal under its send id behind it, the one row reading deleting… until the board stops listing the ask; one whose own send failed reads retrying…, and its X drops the withdrawal too", async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send, confirm: true });
  await b.settle();
  await askTap(b, 'Fix the header', 'quick');
  const [{ sendId }] = JSON.parse(b.storage.get(OUTBOX));
  const rows = () => b.root.querySelectorAll('#newStrip .new-entry').map((el) => el.dataset.new);
  const row = () => b.root.querySelector(`#newStrip .new-entry[data-new="${sendId}"]`);
  b.page.fire(b.root, 'click', { target: row().querySelector('button[data-withdraw]') });
  await b.settle();
  assert.deepEqual([rows(), row().querySelector('button[data-withdraw]'), askFoot(row()).slice(1).join(' · ')], [[sendId], null, 'deleting…']);
  // The board stores the ask under its send id, so the withdrawal names it before the board has answered.
  b.server.board = boardOf([recorded(sendId, '2026-11-13T09:00:00.000Z', 'Fix the header', sendId)]);
  sends.answer();
  await b.settle();
  assert.deepEqual([rows(), askFoot(row()).slice(1).join(' · ')], [[sendId], 'deleting…']);
  b.server.board = boardOf([]);
  sends.answer();
  await b.settle();
  assert.deepEqual(rows(), []);
  assert.deepEqual(sentNoIds(b), [['ask', { text: 'Fix the header', quick: true }], ['ask-withdrawn', { id: sendId }]]);

  await askTap(b, 'Dark mode', 'quick');
  const [second] = JSON.parse(b.storage.get(OUTBOX));
  const again = () => b.root.querySelector(`#newStrip .new-entry[data-new="${second.sendId}"]`);
  b.page.fire(b.root, 'click', { target: again().querySelector('button[data-withdraw]') });
  await b.settle();
  sends.answer(false);
  await b.settle();
  assert.equal(askFoot(again()).slice(1).join(' · '), 'retrying…');
  b.page.fire(b.root, 'click', { target: again().querySelector(`button[data-unsend="${second.sendId}"]`) });
  await b.settle();
  sends.answer(true, { taken: 'never' });
  await b.settle();
  assert.deepEqual([rows(), JSON.parse(b.storage.get(OUTBOX))], [[], []]);
  b.view.unmount();
});

// [A new ask has a Start while it waits](../docs/adr/2026-12-23-2347-a-new-ask-has-a-start-while-it-waits.md)
const askStartOf = (row) => row.querySelector('button.ask-start');
const startShows = (row) => { const b = askStartOf(row); return b && [b.classList.contains('owner-done') ? 'orange' : 'gray', b.getAttribute('aria-label'), b.disabled]; };
const GRAY = ['gray', 'Start', false];
const SENT = ['orange', 'Start', true];
const GIVEN = ['orange', 'Start given', false];
const stripRow = (b, id) => b.root.querySelector(`#newStrip .new-entry[data-new="${id}"]`);

test("a waiting ask has a gray Start left of its trash: a tap confirms, sends the owner's Start on the ask and turns it orange, and only the board's stored start keeps it orange; Cancel sends nothing", async () => {
  const a1 = newAsk('a1', '2026-10-30T09:00:00.000Z');
  a1.ask.start = false;
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([a1]), threads: {}, send: sends.send, confirm: false });
  await b.settle();
  const row = () => stripRow(b, 'a1');
  assert.deepEqual(row().querySelectorAll('.ask-actions button').map((el) => el.getAttribute('aria-label')), ['Start', 'Delete']);
  assert.deepEqual(startShows(row()), GRAY);
  const tap = async () => { b.page.fire(b.root, 'click', { target: askStartOf(row()) }); await b.settle(); };
  await tap();
  assert.deepEqual([b.confirms, b.sent], [['Start this task? Claude takes it from here and stages it for the orchestrator\'s review.'], []]);
  b.answers.confirm = true;
  await tap();
  assert.deepEqual(startShows(row()), SENT);
  assert.deepEqual(sentNoIds(b), [['item-message', { intent: 'build', key: 'ask:a1' }]]);
  b.server.board = boardOf([{ ...a1, ask: { ...a1.ask, start: true } }]);
  sends.answer();
  await b.settle();
  assert.deepEqual(startShows(row()), GIVEN);
  assert.equal(askStartOf(row()).getAttribute('aria-disabled'), 'true');
  const asked = b.confirms.length;
  await tap();
  assert.deepEqual([b.confirms.length, b.sent.length], [asked, 1]);
  b.view.unmount();
});

test("a Start that failed stays orange as it retries, and its X, once the board says it is gone, turns it gray again; a New task sent with Start is orange from the first, and a Start tapped while it still sends goes once the task has", async () => {
  const a1 = newAsk('a1', '2026-10-30T09:00:00.000Z');
  a1.ask.start = false;
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([a1]), threads: {}, send: sends.send, confirm: true });
  await b.settle();
  const row = () => stripRow(b, 'a1');
  const tap = async (el) => { b.page.fire(b.root, 'click', { target: el }); await b.settle(); };
  await tap(askStartOf(row()));
  sends.answer(false);
  await b.settle();
  assert.deepEqual([askFoot(row()).slice(1).join(' · '), startShows(row())], ['retrying…', SENT]);
  const [{ sendId }] = JSON.parse(b.storage.get(OUTBOX));
  await tap(row().querySelector(`button[data-unsend="${sendId}"]`));
  assert.equal(askFoot(row()).slice(1).join(' · '), 'undoing…');
  sends.answer(true, { taken: 'never' });
  await b.settle();
  assert.deepEqual([startShows(row()), JSON.parse(b.storage.get(OUTBOX))], [GRAY, []]);
  b.sent.length = 0;

  await askTap(b, 'Dark mode', 'quick');
  const quick = JSON.parse(b.storage.get(OUTBOX)).at(-1).sendId;
  assert.deepEqual(startShows(stripRow(b, quick)), GIVEN);
  await askTap(b, 'Fix the header', 'discuss');
  const id = JSON.parse(b.storage.get(OUTBOX)).at(-1).sendId;
  assert.deepEqual(startShows(stripRow(b, id)), GRAY);
  await tap(askStartOf(stripRow(b, id)));
  assert.deepEqual(startShows(stripRow(b, id)), SENT);
  sends.answer();
  await b.settle();
  // The ask's send fails: its row reads retrying…, and the Start waits for it rather than going ahead.
  sends.answer(false);
  await b.settle();
  assert.deepEqual(sentNoIds(b).map(([kind]) => kind), ['ask', 'ask']);
  await tap(stripRow(b, id).querySelector(`button[data-try="${id}"]`));
  sends.answer();
  await b.settle();
  assert.deepEqual(sentNoIds(b).map(([kind]) => kind), ['ask', 'ask', 'ask', 'item-message']);
  assert.equal(sentNoIds(b).at(-1)[1].key, `ask:${id}`);
  b.view.unmount();
});

test("a Ticket created row has the Start left of its X: a tap asks with the task's own words and sends the task's own Start, keeping the row; it is orange once the task is staged, ready or past Todo, and a Done task's row and an Added to row have none", async () => {
  const made = (n, extra) => ({ ...askCard(`a${n}`, 'todo'), id: `T-${n}`, key: `w/T-${n}`, ref: `T-${n}`, storedPhase: 'discussing', version: 'todo/discussing', created: `2026-10-30T08:0${n}:00.000Z`, ingested: { at: '2026-10-30T09:20:00.000Z', text: `Ask ${n}` }, ...extra });
  const into = workCard('T-9', { title: 'Header polish' });
  const merges = [{ key: 'w/T-9', ref: 'T-9', at: '2026-10-30T09:30:00.000Z', id: 'a8', askedAt: '2026-10-30T08:30:00.000Z', message: 'Also' }];
  const cards = [made(1), made(2, { storedPhase: 'staging' }), made(3, { storedPhase: 'ready' }), made(4, { lane: 'progress' }), made(5, { lane: 'done' })];
  const sends = heldSends();
  const b = boardOnDom({ board: { ...boardOf([...cards, into]), merges }, threads: {}, send: sends.send, confirm: true });
  await b.settle();
  const row = (n) => stripRow(b, `a${n}`);
  assert.deepEqual(row(1).querySelectorAll('.ask-actions button').map((el) => el.getAttribute('aria-label')), ['Start', 'Dismiss']);
  assert.deepEqual([1, 2, 3, 4].map((n) => startShows(row(n))), [GRAY, GIVEN, GIVEN, GIVEN]);
  assert.deepEqual([askStartOf(row(5)), askStartOf(row(8))], [null, null]);
  b.page.fire(b.root, 'click', { target: askStartOf(row(1)) });
  await b.settle();
  assert.match(b.confirms.at(-1), /^Start T-1\? Claude takes it from here/);
  assert.deepEqual(sentNoIds(b), [['item-message', { key: 'w/T-1', text: '', intent: 'build', version: 'todo/discussing' }]]);
  assert.deepEqual([startShows(row(1)), Boolean(row(1).querySelector('a.new-link'))], [SENT, true]);
  b.server.board = { ...boardOf([made(1, { storedPhase: 'staging' }), ...cards.slice(1), into]), merges };
  sends.answer();
  await b.settle();
  assert.deepEqual(startShows(row(1)), GIVEN);
  assert.deepEqual(b.posts, [], 'the row is not dismissed');
  b.view.unmount();
});

// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md: each tap on a card's face or action row, the
// card it sits on, the event it sends, and its line while unsent: a card tap's in its thread, a bump's in the New strip.
// Each one's button waiting while it sends is SENDING_TAPS's.
const HOLD_CHOICES = [{ value: '1h', label: '1h', ms: 3_600_000 }];
const CARD_TAPS = [
  { name: 'Unblock', card: workCard('H1', { ownerBlock: { until: null }, holdable: true }), act: 'resume', kind: 'card-hold', line: 'Unblocked' },
  { name: 'a Block sheet chip', card: workCard('T1', { holdable: true }), act: 'hold', sheet: true, kind: 'card-hold', line: 'Blocked' },
  { name: 'a bump', card: workCard('B1', { bumpable: true, sortAt: '2026-10-01T00:00:00.000Z', order: 0 }), kind: 'card-bump', line: 'Bumped to top of lane' },
  { name: 'Merge', card: workCard('M1', { lane: 'review', action: { kind: 'merge', url: '#selectedCard=w%2FM1', label: 'Merge' } }), act: 'merge', kind: 'card-merge', line: 'Merge requested' },
  { name: 'Ready', card: workCard('R7', { lane: 'review', prs: [{ url: 'https://github.com/o/r/pull/7', number: 7, status: 'draft' }] }), act: 'ready', kind: 'card-ready', line: 'Marked ready' },
  { name: 'Merge anyway', card: workCard('M2', { lane: 'review', action: { kind: 'merge', url: '#selectedCard=w%2FM2', label: 'Merge' }, mergeAnyway: 'commits after the approval' }), act: 'merge', kind: 'card-merge', line: 'Merge anyway requested', fields: { anyway: true } },
];

// A board holding the row's card open, its button tapped (and the Block sheet's chip after it), its POST held.
async function tapCard(row) {
  const sends = heldSends();
  const b = boardOnDom({ open: [row.card.key], board: { ...boardOf([row.card]), holdChoices: HOLD_CHOICES }, threads: {}, send: sends.send, confirm: true });
  await b.settle();
  const card = () => b.root.querySelector(`details.item[data-key="${row.card.key}"]`);
  const button = () => (row.act ? card().querySelector(`[data-confirm="${row.act}"]`) : bumpItem(b, row.card.key));
  const before = { label: button().textContent, lane: card().closest('.lane').dataset.lane };
  b.page.fire(b.root, 'click', { target: button() });
  if (row.sheet) b.page.fire(b.root.querySelector('#holdSheet'), 'click', { target: b.root.querySelector('#holdSheet [data-hold-for]') });
  await b.settle();
  return { b, sends, card, button, before };
}

for (const row of CARD_TAPS) {
  test(`${row.name} goes through the outbox: its line shows at once in its thread, its icon pulsing, the card staying where it was, and a refusal says why`, async () => {
    const { b, sends, card, before } = await tapCard(row);
    const lines = () => unsentTaps(b, row.card.key);
    assert.deepEqual([lines(), card().closest('.lane').dataset.lane], [[[row.line, 'sending']], before.lane]);
    sends.refuse(REFUSED);
    await b.settle();
    assert.deepEqual(lines(), [[row.line, `refused: ${REFUSED}`]]);
    assert.deepEqual(JSON.parse(JSON.stringify(b.sent)).map(([kind]) => kind), [row.kind]);
    if (row.fields) assert.deepEqual(JSON.parse(JSON.stringify(b.sent))[0][1], { key: row.card.key, sendId: b.sent[0][1].sendId, ...row.fields });
    b.view.unmount();
  });
}

// docs/adr/2026-12-26-0530-one-button-says-ready-on-a-draft-and-merge-after.md
test("a tap on a Merge that can't happen yet toasts what it waits for and sends nothing", async () => {
  const wait = 'Waiting for a review and 2 checks';
  const b = boardOnDom({ open: ['w/M1'], board: boardOf([workCard('M1', { lane: 'review', prs: [{ url: 'https://github.com/o/r/pull/7', number: 7, status: 'open' }], mergeWait: wait })]), threads: {}, confirm: true });
  await b.settle();
  const merge = b.root.querySelector('.actions [data-tip]');
  assert.equal(merge.textContent, 'Merge');
  assert.equal(b.root.textContent.includes(wait), false);
  b.page.fire(b.root, 'click', { target: merge });
  await b.settle();
  assert.equal(b.root.textContent.includes(wait), true);
  assert.equal(b.sent.length, 0);
  b.view.unmount();
});

// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md):
// while a tap is in the outbox its card draws as it leaves it, in the lane it goes to (to), shut there, with the button
// that now stands for its state (next) disabled and with no spinner, its thread shows the tap's line, and the Action needed that tap
// resolves clears at once; a refused tap (409) brings it all back and says why on the card.
const CLOSE = { kind: 'close', url: '#selectedCard=w%2FR1', label: 'Done' };
const REOPEN = 'form[data-reply] [data-confirm="reopen"]';
/** @type {{name: string, card: any, button: string, submit?: boolean, sheet?: boolean, clears?: boolean, to?: string, next?: string, not?: string}[]} */
const SENDING_TAPS = [
  { name: "the thread box's Done", card: workCard('R1', { lane: 'review', finishable: true, action: CLOSE }), button: 'form[data-reply] [data-confirm="finish"]', submit: true, clears: true, to: 'done', next: REOPEN, not: 'Not done' },
  { name: "the ticket actions' Done", card: workCard('R1', { lane: 'review', finishable: true, action: CLOSE }), button: '.detail .actions [data-confirm="finish"]', clears: true, to: 'done', next: REOPEN, not: 'Not done' },
  { name: 'the owner check', card: workCard('R1', { lane: 'review', finishable: true, action: { ...CLOSE, label: 'Deploy it', step: 'Deploy it' } }), button: '.owner-done', clears: true, to: 'done', next: REOPEN, not: 'Not done' },
  { name: 'Start', card: workCard('T1', { action: { kind: 'implement', url: '#selectedCard=w%2FT1', label: 'Start' } }), button: 'form[data-reply] [data-intent="build"]', submit: true, clears: true, next: 'form[data-reply] [data-confirm="cancel"]', not: 'Not started' },
  { name: 'Cancel', card: workCard('S1', { staging: true }), button: 'form[data-reply] [data-confirm="cancel"]', submit: true, next: 'form[data-reply] [data-intent="build"]', not: 'Not cancelled' },
  { name: 'Block', card: workCard('P1', { lane: 'progress', holdable: true }), button: 'form[data-reply] [data-confirm="hold"]', submit: true, sheet: true, next: 'form[data-reply] [data-confirm="resume"]', not: 'Not blocked' },
  { name: 'Unblock', card: workCard('H1', { lane: 'progress', holdable: true, ownerBlock: { until: null }, blocked: true }), button: '.detail .actions [data-confirm="resume"]', next: '.detail .actions [data-confirm="hold"]', not: 'Not unblocked' },
  { name: 'Reopen', card: workCard('D1', { lane: 'done' }), button: 'form[data-reply] [data-confirm="reopen"]', submit: true, to: 'review', next: 'form[data-reply] [data-confirm="finish"]', not: 'Not reopened' },
  { name: 'Merge', card: workCard('M1', { lane: 'review', action: { kind: 'merge', url: '#selectedCard=w%2FM1', label: 'Merge' } }), button: '[data-confirm="merge"]', clears: true, not: 'Not merged' },
  { name: 'Ready', card: workCard('M1', { lane: 'review', prs: [{ url: 'https://github.com/o/r/pull/7', number: 7, status: 'draft' }], action: { kind: 'ready', url: 'https://github.com/o/r/pull/7', label: 'Review draft PR #7' } }), button: '[data-confirm="ready"]', clears: true, not: 'Not marked ready' },
  ...[['Grill', 'grill'], ['Prototype', 'proto'], ['Visual', 'visual']].map(([name, attr]) => ({ name, card: workCard('A1'), button: `form[data-reply] button[data-${attr}]` })),
];
const PENDING = [true, false, null];
for (const row of SENDING_TAPS) {
  test(`${row.name} draws its card as the tap leaves it at once${row.to ? `, in ${row.to}` : ''}${row.clears ? ', its Action needed cleared' : ''}, its button disabled, not spinning, while the tap's line sends in its thread, and a refused tap (409) brings it all back`, async () => {
    let refuse;
    const send = () => new Promise((resolve, reject) => { refuse = () => reject(Object.assign(new Error('send failed: 409'), { status: 409, reason: 'It moved on.' })); });
    const other = workCard('Z9', { lane: row.card.lane, bumpable: true, sortAt: '2026-09-01T00:00:00.000Z', order: 0 });
    const cards = [other, row.card];
    const b = boardOnDom({ open: [row.card.key], board: { ...boardOf(cards), holdChoices: HOLD_CHOICES }, threads: { [row.card.key]: [] }, send, confirm: true });
    await b.settle();
    const card = () => b.root.querySelector(`details.item[data-key="${row.card.key}"]`);
    const button = () => card().querySelector(row.button);
    const face = () => [card().closest('.lane').dataset.lane, card().open, Boolean(card().querySelector('.card-action'))];
    const before = face();
    assert.deepEqual(waitState(button()), IDLE);
    const tapped = button();
    if (row.submit) b.page.fire(b.root, 'submit', { target: tapped.closest('form'), submitter: tapped });
    else b.page.fire(b.root, 'click', { target: tapped });
    if (row.sheet) b.page.fire(b.root.querySelector('#holdSheet'), 'click', { target: b.root.querySelector('#holdSheet [data-hold-for]') });
    await b.settle();
    assert.equal(b.sent.length, 1);
    assert.deepEqual(face(), [row.to ?? before[0], !row.to, row.clears ? false : before[2]], 'the card as the tap leaves it');
    await openAgain(b, row.card.key);
    const next = card().querySelector(row.next ?? row.button);
    assert.deepEqual(waitState(next), PENDING, 'the button is disabled, with no spinner');
    assert.equal(next.outerHTML.includes('it-spinner'), false);
    assert.deepEqual(unsentTaps(b, row.card.key).map(([, state]) => state), ['sending'], "the tap's one line, its icon pulsing");
    assert.equal(card().querySelectorAll('.thread .msg[data-send] .it-pulse').length, 0, 'and no dot beside it');
    refuse();
    await b.settle();
    assert.equal(card().querySelector('.sub.refused')?.textContent.startsWith(`${row.not}: It moved on.`) ?? null, row.not ? true : null, 'why, on the card');
    await openAgain(b, row.card.key);
    assert.deepEqual(waitState(button()), IDLE, 'a refused tap brings the button back');
    assert.deepEqual(face(), before);
    b.view.unmount();
  });
}

// docs/adr/2026-12-24-1157-every-header-icon-pulses-while-its-tap-sends.md
for (const row of [
  { name: "a Bump's arrow shows at once", card: workCard('B1', { bumpable: true }), cls: 'card-bump', tap: (b) => bumpItem(b, 'w/B1'), before: null },
  { name: "a Notify me's bell shows at once", card: workCard('B1', {}), cls: 'card-bell', tap: (b) => { bumpItem(b, 'w/B1'); return b.root.querySelector('#cardMenu button[data-card-bell]'); }, before: null },
  { name: "a lit bell taken off stays", card: workCard('B1', { bell: true }), cls: 'card-bell', tap: (b) => b.root.querySelector('details.item[data-key="w/B1"] summary button.card-bell'), before: '' },
]) {
  test(`${row.name} in the card's header, pulsing while its tap sends and retries, a second tap taking it back, and a refusal draws it as the board has it`, async () => {
    const sends = heldSends();
    const b = boardOnDom({ board: boardOf([row.card]), threads: {}, send: sends.send, confirm: true });
    await b.settle();
    const button = () => b.root.querySelector(`details.item[data-key="w/B1"] summary .ask-actions button.${row.cls}`);
    const icon = () => (button() ? ['trying', 'retrying', 'off'].filter((c) => button().classList.contains(c)).join(' ') : null);
    const off = row.before === null ? '' : ' off';
    assert.equal(icon(), row.before);
    b.page.fire(b.root, 'click', { target: row.tap(b) });
    await b.settle();
    assert.equal(icon(), `trying${off}`);
    sends.answer(false);
    await b.settle();
    assert.equal(icon(), `trying retrying${off}`, 'still on its way');
    await retried(b);
    sends.refuse(REFUSED);
    await b.settle();
    assert.equal(icon(), row.before);
    b.page.fire(b.root, 'click', { target: row.tap(b) });
    await b.settle();
    assert.equal(b.root.querySelector('.sub.refused'), null, 'another tap answers the refusal');
    b.page.fire(b.root, 'click', { target: button() });
    await b.settle();
    assert.deepEqual([icon(), b.sent.at(-1)[0]], [`trying${off ? '' : ' off'}`, 'take-back'], 'it goes the other way at once');
    b.view.unmount();
  });
}


// docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md
test("a Merge tap stays disabled, with no spinner, until a board shows the card left In Review or the merge refused, with no idle Merge in between, even when a reload races the POST", async () => {
  const merge = { kind: 'merge', url: '#selectedCard=w%2FM1', label: 'Merge' };
  const at = (s) => `2026-10-30T10:00:0${s}.000Z`;
  const boardAt = (s, cards) => ({ ...boardOf(cards), generatedAt: at(s), version: `v${s}` });
  const idle = (id) => workCard(id, { lane: 'review', action: { ...merge, url: `#selectedCard=w%2F${id}` } });
  const merging = (id) => workCard(id, { lane: 'review', merging: true, action: null, next: 'Merging' });
  let answer;
  const send = () => new Promise((resolve) => { answer = resolve; });
  const b = boardOnDom({ open: ['w/M1', 'w/M2'], board: boardAt(0, [idle('M1'), idle('M2')]), threads: {}, send, confirm: true });
  await b.settle();
  const button = (id) => b.root.querySelector(`details.item[data-key="w/${id}"] [data-confirm="merge"]`);
  const busy = (id) => [button(id).disabled, button(id).getAttribute('aria-busy')];
  const BUSY = [true, null];
  // Board reloads wait at the gate until the test opens it.
  const fetch = b.page.win.fetch;
  let open = null;
  let gate = null;
  b.page.win.fetch = (url, opts) => (gate && String(url).includes('api/board') ? gate.then(() => fetch(url, opts)) : fetch(url, opts));

  b.page.fire(b.root, 'click', { target: button('M1') });
  await b.settle();
  assert.deepEqual(busy('M1'), BUSY);
  // A reload lands mid-POST, so the POST's patch no longer fits the board on screen; its own reload is slow.
  await b.change({ board: boardAt(1, [idle('M1'), idle('M2')]) });
  assert.deepEqual(busy('M1'), BUSY, 'a board from before the tap keeps it disabled');
  gate = new Promise((r) => { open = r; });
  b.server.board = boardAt(2, [merging('M1'), idle('M2')]);
  answer({ id: 'e1', board: { since: 'v0', version: 'v2', generatedAt: at(2), set: {}, unset: [], lists: {} } });
  await b.settle();
  assert.deepEqual(busy('M1'), BUSY, 'the POST answered but its board has not landed');
  gate = null;
  open();
  await b.settle();
  assert.deepEqual(busy('M1'), BUSY);
  await b.change({ board: boardAt(3, [merging('M1'), idle('M2')]) });
  assert.deepEqual(busy('M1'), BUSY, 'a status line keeps it merging');
  await b.change({ board: boardAt(4, [workCard('M1', { lane: 'done', storedLane: 'done' }), idle('M2')]) });
  assert.equal(button('M1'), null);
  assert.equal(b.root.querySelector('details.item[data-key="w/M1"]').closest('.lane').dataset.lane, 'done');

  // A refusal: the board after the tap shows the card still In Review and no longer merging.
  b.page.fire(b.root, 'click', { target: button('M2') });
  await b.settle();
  b.server.board = boardAt(5, [workCard('M1', { lane: 'done', storedLane: 'done' }), merging('M2')]);
  answer({ id: 'e2', board: structuredClone(b.server.board) });
  await b.settle();
  assert.deepEqual(busy('M2'), BUSY);
  await b.change({ board: boardAt(6, [workCard('M1', { lane: 'done', storedLane: 'done' }), idle('M2')]) });
  assert.deepEqual(busy('M2'), [false, null]);
  b.view.unmount();
});

// docs/adr/2026-11-03-1915-every-pending-control-waits-in-one-style.md
// docs/adr/2026-11-14-2350-a-new-task-shows-at-once-in-the-new-strip-as-sending.md
test("a thread's Reply and the New task box's buttons never wait: each send shows at once and its button is free for the next", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const send = () => form().querySelector('button[data-intent="reply"]');
  form().querySelector('textarea').value = 'Ship it';
  b.page.fire(b.root, 'submit', { target: form(), submitter: send() });
  await b.settle();
  assert.deepEqual([...waitState(send()), send().textContent], [...IDLE, 'Reply↵']);
  sends.answer();
  await b.settle();

  const askSend = await askTap(b, 'A new task', 'quick');
  assert.deepEqual(waitState(askSend), IDLE);
  sends.answer();
  await b.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(b.sent)).map(([kind]) => kind), ['item-message', 'ask']);
  b.view.unmount();
});

test("Done lands from the events POST's board in one round trip, with no reload of its own, and the change signal after it reloads the board once", async () => {
  const b = boardOnDom({ open: ['w/D1'], board: boardOf([workCard('D1', { finishable: true })]), threads: {}, confirm: true });
  await b.settle();
  const loads = boardGets(b);
  b.server.board = boardOf([workCard('D1', { lane: 'done' })]);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('button[data-confirm="finish"]') });
  await b.settle();
  assert.ok(b.root.querySelector('.lane[data-lane="done"] details.item[data-key="w/D1"]'));
  assert.equal(boardGets(b), loads);
  await b.change({});
  assert.equal(boardGets(b), loads + 1);
  assert.deepEqual(sentNoIds(b), [['card-done', { key: 'w/D1' }]]);
  b.view.unmount();
});

// #137: every text box the owner sends from attaches through attach.js: its button inside the box (#256), a file list, and a drop zone round the box.
const composerParts = (form) => form && {
  composer: Boolean(form.closest('[data-composer]')),
  button: Boolean(form.querySelector('.attach input[type="file"][data-attach]')),
  files: Boolean(form.querySelector('[data-files]')),
  drop: Boolean(form.querySelector('.dz > textarea') && form.querySelector('.dz > .dz-hint')),
};
const EVERY_PART = { composer: true, button: true, files: true, drop: true };

test("every text box on a board the owner sends from, the new task and a thread reply, takes attachments the same way", async () => {
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1'), newAsk('a1', '2026-10-30T09:00:00.000Z', 'waiting', 'Fix the header')]), threads: { 'w/T1': [] } });
  await b.settle();
  assert.equal(b.root.querySelector('#newStrip button[data-edit], #newStrip .edit-form'), null, 'a New ask has no Edit');
  assert.deepEqual([b.root.querySelector('#askForm'), b.root.querySelector('form[data-reply="w/T1"]')].map(composerParts), [EVERY_PART, EVERY_PART]);
  b.view.unmount();
});

test("a question's note in the questions sheet takes attachments the same way as the board's text boxes", async () => {
  const question = { id: 'q1', topic: 'item:w/T1', source: '', question: 'Question?', context: '', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'INT-1: Search' }], questions: [question], at: 'q1' });
  await v.settle();
  assert.deepEqual(composerParts(v.root.querySelector('section.q[data-q="q1"] [data-composer="q:q1"]')), EVERY_PART);
  v.unmount();
});

test("the questions sheet names a card's topic from its card, since the board sends that topic with no title", async () => {
  const question = { id: 'q1', topic: 'item:w/T1', source: '', question: 'Question?', context: '', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', card: 'w/T1' }], items: [workCard('T1', { ref: 'INT-1', title: 'Search' })], questions: [question], at: 'q1' });
  await v.settle();
  assert.equal(v.sheet().querySelector('.reader-ref').textContent, 'INT-1 · Search');
  v.unmount();
});

test('Block opens a sheet of the shared duration picker in place of a confirm, whose chip sends card-hold with that choice, and Unblock confirms naming the time', async () => {
  const until = new Date(NOW + 2 * 86_400_000).toISOString();
  const holdChoices = [['1h', '1h', 3_600_000], ['3h', '3h', 10_800_000], ['6h', '6h', 21_600_000], ['1d', '1d', 86_400_000], ['forever', 'Forever', null]].map(([value, label, ms]) => ({ value, label, ms }));
  const cards = [workCard('T1', { ref: 'INT-41', holdable: true }), workCard('P1', { ref: 'INT-43', lane: 'progress', holdable: true }), workCard('H1', { ref: 'INT-42', ownerBlock: { until }, holdable: true })];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: { ...boardOf(cards), holdChoices }, threads: {}, confirm: true });
  await b.settle();
  const button = (key, act) => b.root.querySelector(`details.item[data-key="${key}"] [data-confirm="${act}"]`);
  const sheet = b.root.querySelector('#holdSheet');
  b.page.fire(b.root, 'click', { target: button('w/P1', 'hold') });
  await b.settle();
  assert.deepEqual([sheet.open, sheet.querySelector('#holdTitle').textContent, sheet.querySelector('#holdLede').textContent],
    [true, 'Block INT-43', 'Claude stops work on it until then. Forever asks what it waits on.']);
  b.page.fire(sheet.querySelector('#holdClose'), 'click');
  b.page.runTimers();
  assert.equal(sheet.open, false);
  b.page.fire(b.root, 'click', { target: button('w/T1', 'hold') });
  await b.settle();
  assert.deepEqual(b.confirms, []);
  assert.deepEqual([sheet.open, sheet.querySelector('#holdTitle').textContent, sheet.querySelector('#holdLede').textContent],
    [true, 'Block INT-41', 'It won’t start until then. Forever asks what it waits on.']);
  const chips = sheet.querySelectorAll('[data-hold-for]');
  // The page words each chip's end from its length when the sheet opens.
  const words = (ms) => (ms === null ? 'until what you type next' : `until ${b.page.win.BoardUI.heldUntilWords(new Date(NOW + ms))}`);
  assert.deepEqual(chips.map((c) => [c.textContent, c.getAttribute('aria-label')]), holdChoices.map((c) => [c.label, `${c.label}, ${words(c.ms)}`]));
  assert.ok(sheet.querySelector('.dur-custom [data-hold-at]'));
  // A window switch says focusout with the picker still focused.
  const custom = sheet.querySelector('.dur-custom [data-hold-at]');
  Object.assign(custom, { value: '2026-11-14T12:00', checkValidity: () => true });
  custom.focus();
  b.page.fire(sheet, 'focusout', { target: custom });
  await b.settle();
  assert.deepEqual([sheet.open, sentNoIds(b)], [true, []], 'switching away blocks nothing');
  custom.blur();
  b.page.fire(sheet, 'click', { target: chips[1] });
  await b.settle();
  b.page.runTimers();
  assert.equal(sheet.open, false);
  assert.deepEqual(sentNoIds(b), [['card-hold', { key: 'w/T1', hold: true, for: '3h' }]]);
  b.page.fire(b.root, 'click', { target: button('w/H1', 'resume') });
  await b.settle();
  assert.deepEqual(b.confirms, [`Unblock INT-42? It's blocked until ${b.page.win.BoardUI.heldUntilWords(until)}. It can start again once nothing else blocks it.`]);
  assert.deepEqual(sentNoIds(b).at(-1), ['card-hold', { key: 'w/H1', hold: false }]);
});

// [A block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)
// A board of cards, its Block sheet's Forever among the chips, and what a test taps and reads on it.
async function foreverBoard(cards, options = {}) {
  const holdChoices = [...HOLD_CHOICES, { value: 'forever', label: 'Forever', ms: null }];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: { ...boardOf(cards), holdChoices }, threads: Object.fromEntries(cards.map((c) => [c.key, []])), confirm: true, ...options });
  await b.settle();
  const at = (selector) => b.root.querySelector(selector);
  const row = (key) => at(`details.item[data-key="${key}"] .detail .actions`).querySelectorAll('[data-confirm]').map((el) => el.dataset.confirm);
  const form = (key) => at(`form[data-reply="${key}"]`);
  const fromRow = async (key, act) => { b.page.fire(b.root, 'click', { target: at(`details.item[data-key="${key}"] .detail .actions [data-confirm="${act}"]`) }); await b.settle(); };
  const fromBox = async (key) => { b.page.fire(b.root, 'submit', { target: form(key), submitter: form(key).querySelector('[data-confirm]') }); await b.settle(); };
  const forever = () => b.page.fire(at('#holdSheet'), 'click', { target: at('#holdPicker [value="forever"]') });
  const type = (words) => { at('#holdWords').value = words; b.page.fire(at('#holdWords'), 'input', { target: at('#holdWords') }); };
  const block = async () => { b.page.fire(at('#holdForm'), 'submit', { target: at('#holdForm') }); await b.settle(); b.page.runTimers(); };
  // Whether the field is open, its words, and whether Block takes them.
  const field = () => [!at('#holdUntil').hidden, at('#holdWords').value, !at('#holdSend').disabled];
  return { b, at, row, form, fromRow, fromBox, forever, type, block, field };
}

test('Forever opens a "Blocked until…" field, sending nothing; Block takes it once it holds words, and sends them as the condition', async () => {
  const { b, at, row, fromRow, forever, type, block, field } = await foreverBoard([workCard('T1', { holdable: true })]);
  assert.deepEqual(row('w/T1'), ['hold']);
  await fromRow('w/T1', 'hold');
  assert.deepEqual(field(), [false, '', false]);
  forever();
  await b.settle();
  assert.deepEqual([at('#holdSheet').open, sentNoIds(b), field()], [true, [], [true, '', false]]);
  assert.equal(at('#holdPicker [value="forever"]').getAttribute('aria-expanded'), 'true');
  type('   ');
  assert.equal(field()[2], false);
  type(' the API  ships ');
  assert.equal(field()[2], true);
  await block();
  assert.equal(at('#holdSheet').open, false);
  assert.deepEqual(sentNoIds(b), [['card-block', { key: 'w/T1', until: 'the API ships', on: true }]]);
  await fromRow('w/T1', 'hold');
  assert.equal(field()[0], false, 'the sheet opens on its chips again');
  b.view.unmount();
});

test("the reply box's text fills Forever's field and leaves the box on Block, said once in the block's line; a timed chip still sends it as a message", async () => {
  const sends = heldSends();
  const { b, form, fromBox, forever, block, field } = await foreverBoard([workCard('P1', { lane: 'progress', holdable: true })], { send: sends.send });
  form('w/P1').querySelector('textarea').value = 'the API ships';
  await fromBox('w/P1');
  forever();
  await b.settle();
  assert.deepEqual([field(), form('w/P1').querySelector('textarea').value], [[true, 'the API ships', true], 'the API ships']);
  await block();
  assert.equal(form('w/P1').querySelector('textarea').value, '');
  assert.deepEqual(sentNoIds(b), [['card-block', { key: 'w/P1', until: 'the API ships', on: true }]]);
  assert.deepEqual(unsentTaps(b, 'w/P1'), [['Blocked until the API ships', 'sending']]);
  const button = form('w/P1').querySelector('[data-confirm]');
  assert.deepEqual([button.dataset.confirm, waitState(button)], ['resume', PENDING]);
  b.view.unmount();
});

test("a condition's card has a quiet Unblock that clears it, in its actions beside Block and in its thread box, and Forever's field opens with the condition", async () => {
  const until = { holdable: true, condition: 'the API ships', blocked: true };
  const sends = heldSends();
  const { b, at, row, form, fromRow, fromBox, forever, type, field } = await foreverBoard([workCard('T1', until), workCard('P1', { ...until, lane: 'progress' }), workCard('T2', { ...until, condition: 'Fri 9:00 AM', blockedUntilAt: '2026-11-06T17:00:00.000Z' })], { send: sends.send });
  assert.deepEqual([row('w/T1'), row('w/P1')], [['hold', 'resume'], ['hold', 'resume']]);
  const boxed = () => form('w/P1').querySelector('[data-confirm]');
  assert.deepEqual([boxed().textContent.startsWith('Unblock'), boxed().classList.contains('unblock')], [true, false]);
  await fromRow('w/T1', 'hold');
  forever();
  assert.deepEqual(field(), [true, 'the API ships', false], 'the same condition changes nothing');
  type('the API ships and is tested');
  assert.equal(field()[2], true);
  b.page.fire(at('#holdClose'), 'click');
  b.page.runTimers();
  await fromRow('w/T2', 'hold');
  forever();
  assert.deepEqual(field(), [true, '', false], "a time the orchestrator set isn't words to edit");
  b.page.fire(at('#holdClose'), 'click');
  b.page.runTimers();
  await fromRow('w/T1', 'resume');
  assert.deepEqual(b.confirms, ["Unblock T1? It's blocked until the API ships. It can start again once nothing else blocks it."]);
  assert.deepEqual([row('w/T1'), waitState(at('details.item[data-key="w/T1"] .detail .actions [data-confirm="hold"]'))], [['hold'], PENDING]);
  form('w/P1').querySelector('textarea').value = 'it shipped';
  await fromBox('w/P1');
  assert.deepEqual(waitState(boxed()), PENDING);
  assert.deepEqual(sentNoIds(b), [['card-block', { key: 'w/T1', until: '', on: false }], ['card-block', { key: 'w/P1', text: 'it shipped', until: '', on: false }]]);
  b.view.unmount();
});

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
test("a stale card's status line is no button, closed or open, and a stalled card's Send is the orange control that clears its Action needed", async () => {
  for (const open of [[], ['w/S1']]) {
    const item = workCard('S1', { lane: 'progress', stale: true, builder: { stale: true, progress: 'Running tests', words: 'Running tests', at: null } });
    const b = boardOnDom({ open, board: boardOf([item]), threads: { 'w/S1': [] } });
    await b.settle();
    const line = b.root.querySelector('summary .line3.agent');
    assert.deepEqual([line.tagName.toLowerCase(), line.classList.contains('stale'), line.textContent], ['div', false, 'Running tests']);
    assert.equal(b.root.querySelector('[data-confirm="nudge"]'), null);
    b.view.unmount();
  }
  const stalled = workCard('S1', { lane: 'progress', stalled: 'Crashed twice', action: { kind: 'stalled', url: '#selectedCard=w%2FS1', label: 'stalled: Crashed twice' } });
  const b = boardOnDom({ open: ['w/S1'], board: boardOf([stalled]), threads: { 'w/S1': [] } });
  await b.settle();
  const send = b.root.querySelector('form[data-reply="w/S1"] button[data-intent="reply"]');
  assert.deepEqual([send.textContent, send.classList.contains('resolves')], ['Reply↵', true]);
  await b.change({ board: boardOf([workCard('S1', { lane: 'progress' })]) });
  assert.equal(b.root.querySelector('form[data-reply="w/S1"] button[data-intent="reply"]').classList.contains('resolves'), false);
  b.view.unmount();
});

test("every owner action kind the board derives makes exactly one of the open card's buttons orange, besides a Merge shown beside the manual steps, every action button the board names draws, and the board and the page share one frozen enum of buttons and one of action kinds, each value its name", async () => {
  const question = (id, url = null) => ({ id: `q${id}`, topic: `item:w/${id}`, question: 'Which?', options: [{ id: 'A', label: 'One' }], url });
  const draft = { state: 'OPEN', isDraft: true, checks: { state: 'pass' }, reviews: {} };
  const approved = { state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: { state: 'pass' }, reviews: {} };
  const unasked = { ...approved, reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' };
  const built = buildBoard({
    fromWaves: false, now: Date.parse('2026-10-30T10:00:00Z'), reviewers: [], hubReviewers: [],
    prs: { 'o/r#1': draft, 'o/r#2': approved, 'o/r#3': approved, 'o/r#4': unasked },
    owner: { items: [question('P', 'prototype-x.html?q=qP'), question('Q')] },
    files: [{ slug: 'w', itemFile: { repo: 'o/r', items: [
      { id: 'P', title: 'Pick' }, { id: 'Q', title: 'Questions' }, { id: 'R', title: 'Ready', prs: [{ number: 1 }] },
      { id: 'S', title: 'Steps', prs: [{ number: 2 }], manual_steps: ['Run the backfill'] }, { id: 'M', title: 'Merge', prs: [{ number: 3 }] }, { id: 'G', title: 'Grill' },
      { id: 'V', title: 'Reviewer', prs: [{ number: 4 }] },
      { id: 'X', title: 'Stalled', lane: 'progress', stalled: { reason: 'Crashed twice', at: '2026-10-30T09:00:00Z' } },
      { id: 'I', title: 'Start', phase: 'discussing', waits_on_owner: { on: 'implement', at: '2026-10-30T09:00:00Z', phase: 'discussing', lane: 'todo' } },
      { id: 'C', title: 'Close', waits_on_owner: { on: 'close', at: '2026-10-30T09:00:00Z', phase: 'new', lane: 'todo' } },
      { id: 'Z', title: 'Script', lane: 'progress' },
      { id: 'Y', title: 'Respond', recommends: [{ id: 'r1', source: 'slack', at: '2026-10-30T09:00:00Z', url: 'https://acme.slack.com/x', message: 's1', channel: 'D2', thread_ts: '1.1' }] },
    ] } }],
    threads: { 'w/Z': [{ ts: '2026-10-30T09:00:00Z', who: 'claude', text: 'Kills the stuck builder.', script: { id: 's1', body: 'kill 1', sha: 'abc', host: 'mac', user: 'love' } }] },
  });
  assert.deepEqual(built.items.filter((i) => i.action).map((i) => i.action.kind).sort(), Object.values(ACTION_KIND).sort());
  for (const i of built.items) {
    assert.ok(Object.values(BUTTON).includes(resolvedByOf(i.action)) === Boolean(i.action), i.key);
  }

  const mounted = async (items) => {
    const b = boardOnDom({ open: items.map((i) => i.key), board: { ...built, items, title: 'A', generatedAt: '2026-10-30T10:00:00.000Z' }, threads: { 'w/Z': built.threadViews['w/Z'] } });
    await b.settle();
    const row = (key) => b.root.querySelector(`details.item[data-key="${key}"] .detail`);
    const counts = Object.fromEntries(items.map((i) => [i.key, [row(i.key)?.querySelectorAll('.action-row.workflow a, .action-row.workflow button').length ?? 0, row(i.key)?.querySelectorAll('.actions .resolves, .actions .asks, .external-links .resolves, form[data-reply] .resolves, [data-thread] .script-run.resolves').length ?? 0]]));
    return { counts, ui: b.page.win.BoardUI };
  };
  const shown = await mounted(built.items);
  const without = await mounted(built.items.map((i) => ({ ...i, questions: undefined, action: i.action?.kind === ACTION_KIND.questions ? null : i.action })));
  for (const i of built.items) {
    const [controls, orange] = shown.counts[i.key];
    // A Merge that waits on something is orange too, so it counts beside another action.
    assert.deepEqual([controls - without.counts[i.key][0], orange], [i.questions && !(i.lane === 'todo' && i.kind === 'work') ? 1 : 0, (i.action ? 1 : 0) + (i.action?.merge ? 1 : 0) + (i.mergeWait ? 1 : 0)], `${i.key}: ${i.action?.kind}`);
    assert.equal(Boolean(i.prototypes?.open), i.action?.kind === ACTION_KIND.pick, i.key);
  }

  for (const [name, values] of Object.entries({ BUTTON, ACTION_KIND })) {
    assert.deepEqual({ ...shown.ui[name] }, { ...values }, name);
    for (const e of [values, shown.ui[name]]) {
      assert.ok(Object.isFrozen(e), name);
      assert.deepEqual(Object.entries(e).filter(([k, v]) => k !== v), [], name);
    }
  }
  assert.throws(() => { BUTTON.merge = 'done'; }, TypeError);
});

// docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md
test("a script offer's Run sends only after a full hold, naming the script and its sha; letting go sooner sends nothing, and Decline confirms first", async () => {
  const offer = { ts: '2026-11-13T10:00:00Z', who: 'claude', text: 'Kills the stuck builder.', script: { id: 's1', body: 'kill 1', sha: 'abc', host: 'mac', user: 'love', state: 'waiting' } };
  const b = boardOnDom({ open: ['w/Z'], board: boardOf([workCard('Z', { lane: 'progress' })]), threads: { 'w/Z': [offer] } });
  await b.settle();
  const run = () => b.root.querySelector('[data-thread="w/Z"] button[data-script-run]');
  b.page.fire(b.root, 'pointerdown', { target: run(), button: 0 });
  assert.equal(run().classList.contains('holding'), true);
  b.page.fire(b.page.win.document, 'pointerup', { target: run() });
  b.page.runTimers(900);
  await b.settle();
  assert.deepEqual([b.sent, run().classList.contains('holding')], [[], false]);

  b.page.fire(b.root, 'pointerdown', { target: run(), button: 0 });
  b.page.runTimers(900);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['script-run', { key: 'w/Z', id: 's1', sha: 'abc' }]]);

  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-thread="w/Z"] button[data-script-decline]'), detail: 1 });
  await b.settle();
  assert.deepEqual([b.confirms, b.sent.length], [['Decline this script? Nothing runs.'], 1]);
  b.view.unmount();
});

// docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md
// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
test("a recommended reply's send asks once, then pulses on its own button and goes again by itself under one send id; a refusal frees it with why in a toast", async () => {
  const line = { ts: '2026-11-13T10:00:00Z', who: 'claude', text: 'Friday.', recommend: { id: 'r1', source: 'github', url: 'https://github.com/o/r/pull/5', state: 'open', by: 'Ann' } };
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/Z'], board: boardOf([workCard('Z', { lane: 'progress' })]), threads: { 'w/Z': [line] }, send: sends.send, confirm: true });
  await b.settle();
  const button = () => b.root.querySelector('[data-thread="w/Z"] button[data-recommend-send]');
  const look = () => ['trying', 'retrying'].filter((c) => button().classList.contains(c));
  const tap = async () => { b.page.fire(b.root, 'click', { target: button(), detail: 1 }); await b.settle(); };
  await tap();
  assert.deepEqual([b.confirms.length, sentNoIds(b), look(), button().getAttribute('title')], [1, [['recommend-send', { key: 'w/Z', id: 'r1' }]], ['trying'], 'Send reply: sending']);
  await tap();
  assert.deepEqual([b.confirms.length, b.sent.length], [1, 1], 'a tap while it is on its way asks and sends nothing');
  sends.answer(false);
  await b.settle();
  assert.deepEqual(look(), ['trying', 'retrying']);
  await tap();
  assert.deepEqual([b.confirms.length, b.sent.length], [1, 2], 'a tap on the red one tries at once');
  sends.answer(false);
  await b.settle();
  await retried(b);
  assert.deepEqual([b.sent.length, new Set(b.sent.map(([, data]) => data.sendId)).size], [3, 1]);
  sends.refuse('GitHub: this conversation is locked');
  await b.settle();
  assert.deepEqual([look(), button().getAttribute('title')], [[], null]);
  assert.match(b.root.textContent, /Not sent: GitHub: this conversation is locked/);
  b.view.unmount();
});

test("an open recommended reply's skip turns it down with no confirm, pulsing until the board answers", async () => {
  const line = { ts: '2026-11-13T10:00:00Z', who: 'claude', text: 'Friday.', recommend: { id: 'r1', source: 'slack', url: 'https://acme.slack.com/archives/D2/p2000', state: 'open' } };
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/Z'], board: boardOf([workCard('Z', { lane: 'progress' })]), threads: { 'w/Z': [line] }, send: sends.send });
  await b.settle();
  const tap = () => b.root.querySelector('[data-thread="w/Z"] button[data-recommend-dismiss]');
  b.page.fire(b.root, 'click', { target: tap(), detail: 1 });
  await b.settle();
  assert.deepEqual([sentNoIds(b), b.confirms, tap().classList.contains('trying')], [[['recommend-dismiss', { key: 'w/Z', id: 'r1' }]], [], true]);
  sends.answer();
  await b.settle();
  b.view.unmount();
});

// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
test('Stop on tests past their limit confirms first, then sends once, pulsing until the board answers', async () => {
  const line = { ts: '2026-12-22T07:00:00Z', who: 'claude', kind: 'hub', line: 'tests-past-limit', tone: 'orange', text: 'Tests past their 5 minute limit, still running: orchestrator asked' };
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/Z'], board: boardOf([workCard('Z', { lane: 'progress' })]), threads: { 'w/Z': [line] }, send: sends.send, confirm: true });
  await b.settle();
  const tap = () => b.root.querySelector('[data-thread="w/Z"] button[data-tests-stop]');
  b.page.fire(b.root, 'click', { target: tap(), detail: 1 });
  await b.settle();
  assert.deepEqual([b.confirms, sentNoIds(b), tap().classList.contains('trying')], [['Stop these tests? The merge or hand-back they are for fails, and the builder picks it up.'], [['tests-stop', { key: 'w/Z' }]], true]);
  sends.answer();
  await b.settle();
  b.view.unmount();
});

// docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: a card tap that isn't kept in
// the outbox (a script's Run or Decline, a Serve or Kill) shows its line in the card's thread, its icon pulsing, while its
// request is out, and its button is disabled with no spinner of its own.
test("a script's Run and Decline and a card's Build each show their line in the thread, its icon pulsing, while their button is disabled, not spinning", async () => {
  const offer = { ts: '2026-11-13T10:00:00Z', who: 'claude', text: 'Kills the stuck builder.', script: { id: 's1', body: 'kill 1', sha: 'abc', host: 'mac', user: 'love', state: 'waiting' } };
  const sends = heldSends();
  const card = workCard('Z', { lane: 'progress', holdable: true, try: { kind: 'web', script: true, changes: true } });
  const b = boardOnDom({ open: ['w/Z'], board: boardOf([card]), threads: { 'w/Z': [offer] }, send: sends.send, confirm: true });
  await b.settle();
  const thread = () => b.root.querySelector('[data-thread="w/Z"]');
  const sending = () => unsentTaps(b, 'w/Z');
  const quiet = (button) => [button.disabled, button.getAttribute('aria-busy'), button.outerHTML.includes('it-spinner')];
  b.page.fire(b.root, 'click', { target: thread().querySelector('button[data-script-run]'), detail: 0 });
  await b.settle();
  assert.deepEqual(sending(), [['Ran the script', 'sending']]);
  assert.deepEqual(quiet(thread().querySelector('button[data-script-run]')), [true, null, false]);
  sends.answer();
  await b.settle();
  assert.deepEqual(sending(), []);
  b.page.fire(b.root, 'click', { target: thread().querySelector('button[data-script-decline]'), detail: 1 });
  await b.settle();
  assert.deepEqual(sending(), [['Declined the script', 'sending']]);
  assert.deepEqual(quiet(thread().querySelector('button[data-script-decline]')), [true, null, false]);
  sends.answer();
  await b.settle();

  const original = b.page.win.fetch;
  let answer;
  b.page.win.fetch = (url, opts = {}) => (/\/api\/try$/.test(url) ? new Promise((resolve) => { answer = () => resolve({ ok: true, json: async () => ({ status: 'started' }) }); }) : original(url, opts));
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-build]') });
  await b.settle();
  assert.deepEqual(sending(), [['Build started', 'sending']]);
  assert.deepEqual(quiet(b.root.querySelector('[data-build]')), [true, null, false]);
  answer();
  await b.change({ board: boardOf([{ ...card, try: { ...card.try, state: 'ready', port: 8500 } }]) });
  assert.deepEqual(sending(), []);
  b.view.unmount();
});

test("a card opened with more than 3 unread messages shows them all, and once closed reopens at its newest 3; Show more adds 3 older ones, and a new message adds below without hiding any until the card closes", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const said = (n, text, extra) => ({ ts: at(n), who: 'claude', text, ...extra });
  const msgs = [said(0, 'One'), said(1, 'Plan written', { kind: 'status' }),
    said(2, 'Two?', { who: 'love', kind: 'item-message', eventId: 'e1', state: 'replied', reply: { html: 'Two.', at: at(3) } }),
    said(5, 'Three', { who: 'Sam' }), said(6, 'Four'), said(7, 'Opened #1', { kind: 'status' }), said(8, 'Five'), said(10, 'Six')];
  const othersAt = [at(0), at(3), at(6), at(8), at(10)];
  const b = boardOnDom({ open: ['w/A1'], seen: { 'w/A1': at(2) }, board: boardOf([workCard('A1', { lane: 'progress', othersAt })]), threads: { 'w/A1': msgs } });
  await b.settle();
  const card = b.root.querySelector('details.item[data-key="w/A1"]');
  const thread = () => b.root.querySelector('[data-thread="w/A1"] .msgs');
  const seen = () => [thread().querySelector('[data-thread-more]')?.textContent ?? null, thread().querySelectorAll('.msg .body').map((el) => el.textContent)];
  const toggle = async (open) => { card.open = open; b.page.fire(b.root, 'toggle', { target: card }); await b.settle(); };

  assert.deepEqual(seen(), ['Show more · 2 previous messages', ['Two.', 'Three', 'Four', 'Five', 'Six']]);
  b.page.onScreen();
  await toggle(false);
  await toggle(true);
  assert.deepEqual(seen(), ['Show more · 4 previous messages', ['Four', 'Five', 'Six']]);
  b.page.fire(b.root, 'click', { target: thread().querySelector('[data-thread-more]') });
  assert.deepEqual(seen(), ['Show more · 1 previous message', ['Two?', 'Two.', 'Three', 'Four', 'Five', 'Six']]);
  await b.change({ threads: { 'w/A1': [...msgs, said(12, 'Seven')] }, board: boardOf([workCard('A1', { lane: 'progress', othersAt: [...othersAt, at(12)] })]) });
  assert.deepEqual(seen(), ['Show more · 1 previous message', ['Two?', 'Two.', 'Three', 'Four', 'Five', 'Six', 'Seven']]);
  b.page.onScreen();
  await toggle(false);
  await toggle(true);
  assert.deepEqual(seen(), ['Show more · 5 previous messages', ['Five', 'Six', 'Seven']]);
});

test("a card's count of unread messages ends its time line and stays after the card opens until its lines have shown on screen, then takes away the count and the line it leaves empty", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const b = boardOnDom({ seen: { 'w/A1': at(2), 'w/A2': at(2) },
    board: boardOf([workCard('A1', { othersAt: [at(5), at(6)] }), workCard('A2', { othersAt: [at(5)], ownerBlock: { until: null }, laneSince: at(6) })]),
    threads: { 'w/A1': [{ ts: at(5), who: 'claude', text: 'Five' }, { ts: at(6), who: 'claude', text: 'Six' }], 'w/A2': [{ ts: at(5), who: 'claude', text: 'Five' }] } });
  await b.settle();
  const card = (key) => b.root.querySelector(`details.item[data-key="${key}"]`);
  const chips = (key) => card(key).querySelector('summary .line2')?.children.map((c) => c.textContent) ?? null;
  const last = (key) => card(key).querySelector('summary .card-time')?.textContent ?? null;
  const alert = (key) => card(key).querySelector('summary .card-alert')?.textContent ?? null;
  const time = b.page.win.BoardUI.cardTime(at(6));
  assert.deepEqual([chips('w/A1'), alert('w/A1'), chips('w/A2'), last('w/A2'), alert('w/A2')], [null, '2 new messages', null, `${time} · blocked`, '1 new message']);
  for (const key of ['w/A1', 'w/A2']) { card(key).open = true; b.page.fire(b.root, 'toggle', { target: card(key) }); }
  await b.settle();
  assert.deepEqual([alert('w/A1'), alert('w/A2'), last('w/A2')], ['2 new messages', '1 new message', `${time} · blocked`], 'opening reads nothing');
  b.page.onScreen();
  await b.settle();
  assert.deepEqual([alert('w/A1'), alert('w/A2'), last('w/A2')], [null, null, `${time} · blocked`]);
});

// docs/adr/2026-11-05-0910-read-marks-live-on-the-board.md
test("an open card reads up to the newest message that has shown on screen: opening posts nothing, then the page posts that mark to the board for every device; a redraw with nothing newer posts nothing", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const board = boardOf([workCard('A1', { othersAt: [at(5)] }), workCard('A2', { othersAt: [at(3)], questions: { askedAt: [at(7)] } })]);
  const asked = { ts: at(8), who: 'claude', kind: 'hub', line: 'questions-added', text: '1 question added', link: 'questions.html#q1', questions: ['q1'], open: true };
  const b = boardOnDom({ seen: { 'w/A1': at(2), 'w/A2': at(2) }, board, threads: { 'w/A1': [{ ts: at(5), who: 'claude', text: 'Five' }], 'w/A2': [{ ts: at(3), who: 'claude', text: 'Three' }, asked] } });
  await b.settle();
  const card = (key) => b.root.querySelector(`details.item[data-key="${key}"]`);
  const reads = () => b.posts.filter(([p]) => p.endsWith('/api/read')).map(([, body]) => body);
  card('w/A1').open = true; b.page.fire(b.root, 'toggle', { target: card('w/A1') });
  card('w/A2').open = true; b.page.fire(b.root, 'toggle', { target: card('w/A2') });
  await b.settle();
  assert.deepEqual(reads(), [], 'opening reads nothing');
  b.page.onScreen();
  await b.settle();
  assert.deepEqual(reads(), [{ marks: { 'w/A1': at(5) } }, { marks: { 'w/A2': at(8) } }], "a question reads as its line shows");
  await b.change({ board: { ...board, version: 'v2' } });
  assert.equal(reads().length, 2);
  assert.deepEqual([...b.storage.keys()].filter((k) => /seenThreads|dismissedAnswers/.test(k)), []);
});

test("a mark made on another device reaches the page with the board, taking away the card's unread count; old browser marks are dropped", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const board = boardOf([workCard('A1', { othersAt: [at(5)] })]);
  const b = boardOnDom({ seen: { 'w/A1': at(2) }, stored: [['site:board-a:seenThreads', JSON.stringify({ 'w/A1': at(9) })], ['site:board-a:dismissedAnswers', '{}'], ['seenThreads', '{}']], board, threads: {} });
  await b.settle();
  const last = () => b.root.querySelector('details.item[data-key="w/A1"] summary .card-alert')?.textContent ?? null;
  assert.equal(last(), '1 new message', 'the board\'s mark counts, not the browser\'s');
  assert.deepEqual([...b.storage.keys()].filter((k) => /seenThreads|dismissedAnswers/.test(k)), []);
  await b.change({ board: { ...board, items: [{ ...board.items[0], readAt: at(5) }], version: 'v2' } });
  assert.equal(last(), null);
  assert.deepEqual(b.posts.filter(([p]) => p.endsWith('/api/read')), []);
});

test("opening a building card keeps its unread count until its lines show, and keeps the phase bars, which then end its time line", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const b = boardOnDom({ seen: { 'w/A1': at(2) },
    board: boardOf([workCard('A1', { lane: 'progress', laneSince: at(6), othersAt: [at(5)], builder: { progress: 'Working · the limiter', phase: 'working', at: null } })]) });
  await b.settle();
  const card = b.root.querySelector('details.item[data-key="w/A1"]');
  const row = () => card.querySelector('summary .card-time');
  const time = b.page.win.BoardUI.cardTime(at(6));
  const lastChild = () => row().children[row().children.length - 1];
  const alert = () => card.querySelector('summary .card-alert');
  assert.equal(row().textContent, `${time} · `);
  assert.equal(alert().textContent, '1 new message');
  assert.equal(row().querySelector('.phase-bars').getAttribute('aria-label'), 'Working, step 2 of 3');
  card.open = true; b.page.fire(b.root, 'toggle', { target: card });
  await b.settle();
  assert.equal(row().textContent, `${time} · `);
  assert.equal(alert().textContent, '1 new message');
  assert.equal(lastChild().getAttribute('class'), 'phase-bars');
});

// → the window's scroll, which the board reads and sets: scrollY, and in scrolls how far each of the board's own went.
function pageScroll({ win }) {
  const view = { scrolls: [], get scrollY() { return win.scrollY; }, set scrollY(y) { win.scrollY = y; } };
  win.scrollTo = (x, y) => { view.scrolls.push(y - view.scrollY); view.scrollY = y; };
  return view;
}

// Lays out elements alone, so no word has a place to be read at (ui-turn.js readingLine).
function layOut(b) {
  const view = pageScroll(b.page);
  b.page.win.BoardUI.readingLine = () => null;
  const all = () => { const out = []; const walk = (n) => { for (const c of n.children) { out.push(c); walk(c); } }; walk(b.doc.body); return out; };
  Object.getPrototypeOf(b.root).getBoundingClientRect = function () {
    const i = all().indexOf(this);
    return { top: i * 2 - view.scrollY, bottom: (i + this.querySelectorAll('*').length + 1) * 2 - view.scrollY };
  };
  return view;
}

function focusMoves(doc) {
  const moves = [];
  let active = doc.activeElement;
  Object.defineProperty(doc, 'activeElement', { configurable: true, get: () => active, set: (v) => { if (v !== active) moves.push(v); active = v; } });
  return moves;
}

test("a lane repaint while the owner types in a card's reply box moves the other cards and its own card at once, never takes focus off the reply, keeps its text, cursor and place on screen, scrolls for no change below it, and leaves the + sheet's text alone; with no box focused the open card's title row keeps its place", async () => {
  const b = boardOnDom({ open: ['w/a1'], board: boardOf([askCard('a1', 'progress'), askCard('b1', 'todo')]),
    threads: { 'w/a1': [{ ts: '2026-10-30T10:00:00.000Z', who: 'claude', text: 'Started' }] } });
  await b.settle();
  const view = layOut(b);
  const moves = focusMoves(b.doc);
  const ta = b.root.querySelector('form[data-reply="w/a1"] textarea');
  ta.focus();
  ta.value = 'Half a reply';
  ta.setSelectionRange(4, 6);
  b.page.fire(b.root, 'input', { target: ta });
  b.root.querySelector('#askText').value = 'A new task';
  moves.length = 0;
  const lane = (id) => b.root.querySelector(`details.item[data-key="w/${id}"]`)?.closest('details.lane').dataset.lane;
  const top = (sel) => b.root.querySelector(sel).getBoundingClientRect().top;
  const BOX = 'form[data-reply="w/a1"] textarea';
  const boxTop = top(BOX);
  const kept = () => [b.root.querySelector(BOX) === ta, ta.value, ta.selectionStart, ta.selectionEnd, b.doc.activeElement === ta, moves.length, top(BOX)];

  await b.change({ board: boardOf([askCard('b1', 'progress'), askCard('a1', 'progress')]) });
  assert.deepEqual([lane('b1'), lane('a1')], ['progress', 'progress']);
  assert.deepEqual(kept(), [true, 'Half a reply', 4, 6, true, 0, boxTop]);
  assert.equal(view.scrolls.length, 1);

  await b.change({ board: boardOf([askCard('b1', 'progress'), askCard('a1', 'progress'), askCard('c1', 'todo')]) });
  assert.deepEqual([view.scrolls.length, top(BOX)], [1, boxTop]);

  await b.change({ board: boardOf([askCard('d1', 'review'), askCard('a1', 'progress'), askCard('b1', 'done'), askCard('c1', 'todo')]) });
  assert.deepEqual([lane('d1'), lane('a1'), lane('b1')], ['review', 'progress', 'done']);
  assert.deepEqual(kept(), [true, 'Half a reply', 4, 6, true, 0, boxTop]);
  assert.equal(b.root.querySelector('#askText').value, 'A new task');

  ta.blur();
  const TITLE = 'details.item[data-key="w/a1"] > summary';
  const titleTop = top(TITLE);
  await b.change({ board: boardOf([askCard('e1', 'review'), askCard('d1', 'review'), askCard('a1', 'progress'), askCard('b1', 'done'), askCard('c1', 'todo')]) });
  assert.deepEqual([lane('e1'), top(TITLE)], ['review', titleTop]);
});

test("with nothing open and no box focused, a card leaving a lane above the screen leaves the cards on screen where they were, skipping a card that moved itself", async () => {
  const b = boardOnDom({ board: boardOf([askCard('r1', 'review'), askCard('r2', 'review'), askCard('p1', 'progress'), askCard('p2', 'progress'), askCard('t1', 'todo')]), threads: {} });
  await b.settle();
  const view = layOut(b);
  const top = (id) => b.root.querySelector(`details.item[data-key="w/${id}"]`).getBoundingClientRect().top;
  view.scrollY = top('p1');
  const [p1, p2] = [top('p1'), top('p2')];
  await b.change({ board: boardOf([askCard('r2', 'review'), askCard('p1', 'progress'), askCard('p2', 'progress'), askCard('t1', 'todo'), askCard('r1', 'todo')]) });
  assert.deepEqual([top('p1'), top('p2')], [p1, p2]);
  assert.equal(view.scrolls.length, 1);

  // The first card on screen moves itself, so the next one anchors.
  const t1 = top('t1');
  await b.change({ board: boardOf([askCard('r2', 'review'), askCard('p2', 'progress'), askCard('t1', 'todo'), askCard('r1', 'todo'), askCard('p1', 'done')]) });
  assert.equal(top('t1'), t1);
});

// A block layout of the page: each element 2px tall, or its height in sizes, then its children below it; a closed
// details shows only its summary, and what it hides has an empty box at 0, as in a browser. scrollY scrolls it.
function flowOut(b, sizes = new Map()) {
  const view = pageScroll(b.page);
  const boxes = () => {
    const out = new Map();
    let y = 0;
    const walk = (el) => {
      const top = y;
      y += sizes.get(el) ?? 2;
      const closed = el.matches('details') && !el.open;
      for (const c of el.children) if (!closed || c.matches('summary')) walk(c);
      out.set(el, { top, bottom: y });
    };
    walk(b.doc.body);
    return out;
  };
  Object.getPrototypeOf(b.root).getBoundingClientRect = function () {
    const r = boxes().get(this);
    return r ? { top: r.top - view.scrollY, bottom: r.bottom - view.scrollY, height: r.bottom - r.top } : { top: 0, bottom: 0, height: 0 };
  };
  return view;
}

// docs/adr/2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md
test("the topmost card on screen keeps its place through a filter change, a card below it changing lane, a size change above it and a card above it collapsing, and the page follows the only card on screen when it moves", async () => {
  // Each card has an action, so the filter's Action needed box keeps it on the board.
  const actedCard = (id, lane) => ({ ...askCard(id, lane), action: { kind: 'merge', label: 'Merge', url: '#' } });
  const cards = [actedCard('r1', 'review'), actedCard('p1', 'progress'), actedCard('p2', 'progress'), workCard('D1', { phase: 'discussing', blocked: true }), workCard('R1', { phase: 'ready', ready: true }), workCard('R2', { phase: 'ready', ready: true })];
  const b = boardOnDom({ open: ['w/r1'], board: boardOf(cards), threads: {} });
  await b.settle();
  const sizes = new Map();
  const view = flowOut(b, sizes);
  const card = (id) => b.root.querySelector(`details.item[data-key="w/${id}"]`);
  const top = (id) => card(id).getBoundingClientRect().top;
  const scrollTo = (id) => { view.scrollY += top(id); b.page.fire(vm.runInContext('window', b.page.win), 'scroll'); };
  const tap = async (el) => { b.page.fire(b.root, 'click', { target: el }); await b.settle(); };

  // The filter hides a Todo card above the one at the top of the screen.
  scrollTo('R1');
  let at = top('R1');
  b.view.B.showOnly(['action', 'questions', 'ready']);
  await b.settle();
  assert.equal(card('D1'), null);
  assert.equal(top('R1'), at, 'a filter change');

  // A card below the top one changes lane, and one above it does: the top card holds.
  scrollTo('p1');
  at = top('p1');
  await b.change({ board: boardOf([actedCard('r1', 'review'), actedCard('p2', 'review'), actedCard('p1', 'progress'), cards[3], cards[4], cards[5]]) });
  assert.equal(top('p1'), at, 'a card below it changing lane');

  // A size change above the top card outside a render, such as an image loading in the open card above it.
  // A scroll event that scrolled nothing, arriving between the change and the resize, keeps the anchor.
  sizes.set(card('r1').querySelector('summary'), 40);
  b.page.fire(vm.runInContext('window', b.page.win), 'scroll');
  b.page.resized();
  assert.equal(top('p1'), at, 'a size change above');

  // The open card above it collapses.
  card('r1').open = false;
  b.page.resized();
  assert.equal(top('p1'), at, 'a card above collapsing');

  // The owner's own scroll takes a new anchor, which the next resize keeps.
  scrollTo('R1');
  at = top('R1');
  sizes.set(card('p2').querySelector('summary'), 30);
  b.page.resized();
  assert.equal(top('R1'), at, 'a scroll re-takes the anchor');

  // With one card on screen, the page follows it when it moves.
  b.page.win.innerHeight = 3;
  scrollTo('p1');
  at = top('p1');
  await b.change({ board: boardOf([actedCard('r1', 'review'), actedCard('p2', 'review'), actedCard('p1', 'todo'), cards[3], cards[4], cards[5]]) });
  assert.equal(card('p1').closest('details.lane').dataset.lane, 'todo');
  assert.equal(top('p1'), at, 'the only card on screen moving');
});

test("a lane or card opening or shutting by a tap leaves its title where it was, even when it hides the top card, and a fold opening in a thread keeps its summary in place through the resize that follows", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const calls = { ts: at(2), who: 'claude', kind: 'calls', text: 'Builder', calls: ['Step 1', 'Step 2', 'Step 3'], verified: null };
  const msgs = [{ ts: at(0), who: 'claude', text: 'One' }, calls, { ts: at(4), who: 'claude', text: 'Two' }];
  const b = boardOnDom({ open: ['w/p1'], board: boardOf([askCard('r1', 'review'), askCard('r2', 'review'), askCard('p1', 'progress')]), threads: { 'w/p1': msgs } });
  await b.settle();
  const view = flowOut(b);
  const top = (el) => el.getBoundingClientRect().top;
  const lane = b.root.querySelector('details.lane[data-lane="review"]');
  view.scrollY = top(lane);
  b.page.fire(vm.runInContext('window', b.page.win), 'scroll');
  // The lane holding the top card shuts, and opens again: its title stays where it was tapped.
  const laneAt = top(lane);
  b.page.fire(b.root, 'click', { target: lane.querySelector('summary') });
  lane.open = false;
  b.page.resized();
  assert.equal(top(lane), laneAt);
  lane.open = true;
  b.page.resized();
  assert.equal(top(lane), laneAt);
  const r2 = b.root.querySelector('details.item[data-key="w/r2"]');
  const r2At = top(r2);
  b.page.fire(b.root, 'click', { target: r2.querySelector('summary') });
  r2.open = true;
  b.page.resized();
  assert.equal(top(r2), r2At);

  // The fold's summary stays where it was tapped through the resize that follows.
  const fold = b.root.querySelector('[data-thread="w/p1"] details.calls');
  const summaryAt = top(fold.querySelector('summary'));
  b.page.fire(b.root, 'click', { target: fold.querySelector('summary') });
  assert.equal(fold.open, true);
  b.page.resized();
  assert.equal(top(fold.querySelector('summary')), summaryAt);
});

test("Done closes the card as the board moves it to Done and leaves the page at the board's top, unflashed, and the owner's reply leaves its card untinted, while a card another hand moves flashes once, and a card another hand updates takes the tint in its place", async () => {
  const board = boardOf([askCard('b1', 'progress'), { ...askCard('a1', 'review'), finishable: true }, workCard('C1')]);
  const b = boardOnDom({ open: ['w/a1'], board, threads: {}, confirm: true });
  await b.settle();
  const view = layOut(b);
  const card = () => b.root.querySelector('details.item[data-key="w/a1"]');
  const tinting = () => [...b.root.querySelectorAll('details.item.tint')].map((el) => el.dataset.key);
  assert.deepEqual(tinting(), []);
  board.items[1] = { ...board.items[1], threadCount: 1 };
  const form = card().querySelector('form[data-reply="w/a1"]');
  form.querySelector('textarea').value = 'On it';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  await b.change({ board });
  assert.deepEqual([b.sent.map(([kind]) => kind), tinting()], [['item-message'], []]);
  const open = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(b.root), 'open');
  const el = card();
  Object.defineProperty(el, 'open', { get: open.get, set(v) {
    const was = this.open;
    open.set.call(this, v);
    if (was !== this.open) queueMicrotask(() => b.page.fire(b.root, 'toggle', { target: this }));
  } });
  board.items[1] = { ...board.items[1], lane: 'done', finishable: false };
  b.page.fire(b.root, 'click', { target: card().querySelector('.detail button[data-confirm="finish"]') });
  await b.settle();
  // The board is at its very top, where it stays.
  assert.deepEqual([card().closest('details.lane').dataset.lane, card().open, [...b.view.B.state.openItems], view.scrolls],
    ['done', false, [], []]);
  assert.deepEqual(tinting(), []);

  board.items[0] = { ...board.items[0], lane: 'review' };
  await b.change({ board });
  assert.deepEqual(tinting(), ['w/b1']);
  board.items[2] = { ...board.items[2], builder: { progress: 'Tests pass' } };
  await b.change({ board });
  assert.deepEqual(tinting(), ['w/b1', 'w/C1'], 'an update takes the same tint a move does');
  assert.equal(b.root.querySelectorAll('.flash').length, 0, 'no border variant is left');
  // docs/adr/2026-11-05-2345-new-todo-cards-join-the-bottom.md
  board.items.push(workCard('C2'));
  await b.change({ board });
  assert.deepEqual(tinting(), ['w/b1', 'w/C1', 'w/C2'], 'a work task that joins Todo takes the tint');
  // docs/adr/2026-11-06-0300-a-new-task-lands-at-the-bottom-of-todo-and-flashes-blue.md
  // docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md: a New task lands in the New strip, and its
  // card takes the tint once ingested into Todo.
  const n2 = { ...askCard('n2', 'todo'), isNew: true, sortAt: '2026-10-30T08:00:00.000Z', ask: { eventId: 'n2', state: 'waiting', askedAt: '2026-10-30T08:00:00.000Z', text: 'Task n2', files: [], canEdit: true } };
  board.items.push(n2);
  await b.change({ board });
  assert.deepEqual(tinting(), ['w/b1', 'w/C1', 'w/C2']);
  board.items[board.items.length - 1] = { ...n2, isNew: false, ask: null, title: 'feat: n2', phase: 'discussing', turn: 'owner', ingested: { at: '2026-10-30T09:00:00.000Z', text: 'Task n2' } };
  await b.change({ board });
  assert.deepEqual(tinting(), ['w/b1', 'w/C1', 'w/C2', 'w/n2'], 'an ingested task joining Todo takes the tint');
});

// docs/adr/2026-12-09-1340-the-page-follows-a-card-the-owner-just-acted-on.md
test("Done tapped with the card's thread field focused moves the card to Done still open, where the page follows its field", async () => {
  const board = boardOf([{ ...askCard('a1', 'review'), finishable: true }, workCard('C1')]);
  const b = boardOnDom({ open: ['w/a1'], board, threads: {}, confirm: true });
  await b.settle();
  layOut(b);
  const card = () => b.root.querySelector('details.item[data-key="w/a1"]');
  const field = card().querySelector('form[data-reply="w/a1"] textarea');
  b.page.win.document.activeElement = field;
  board.items[0] = { ...board.items[0], lane: 'done', finishable: false };
  b.page.fire(b.root, 'submit', { target: card().querySelector('form[data-reply="w/a1"]'), submitter: card().querySelector('form[data-reply="w/a1"] [data-confirm="finish"]') });
  await b.settle();
  await b.change({ board });
  assert.deepEqual([card().closest('details.lane').dataset.lane, card().open, [...b.view.B.state.openItems]], ['done', true, ['w/a1']]);
});

// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
// The board with the owner's questions on topics, its questions sheet opened at `at` as a questions URL opens it
// (app-pane.js focusQuestion). server.questions answer as board/server.mjs records them; gate, once its promise settles,
// fails a send: gate.down with an error, gate.unreachable with no answer at all, gate.refuse with a 400 and its reason.
// stored: a browser's localStorage carried over from an earlier page, as a reload keeps it.
function questionsOnDom({ topics, questions, at = null, gate = null, items = [], stored = [], drafts = {} }) {
  const server = { questions: structuredClone(questions), drafts };
  const ownerTopics = () => topics.map((t) => {
    const qs = server.questions.filter((q) => q.topic === t.id);
    const count = (s) => qs.filter((q) => q.state === s).length;
    return { ...t, state: qs.every((q) => q.state === 'resolved') ? 'resolved' : 'open', questions: qs.map((q) => q.id), open: count('open'), answered: count('answered'), resolved: count('resolved') };
  }).filter((t) => t.questions.length);
  // As board/server.mjs answers: /api/board leaves resolved questions out.
  const boardBody = () => ({ ...boardOf(items), owner: server.questions.filter((q) => q.state !== 'resolved'), ownerTopics: ownerTopics(), drafts: server.drafts });
  const send = async (kind, data) => {
    const q = server.questions.find((x) => x.id === (data.id ?? data.question));
    if (kind === 'take-back') return { taken: 'never', board: structuredClone(boardBody()) };
    await gate?.promise;
    if (gate?.down) throw Object.assign(new Error('send failed'), { status: 0 });
    if (gate?.unreachable) throw Object.assign(new TypeError('Failed to fetch'), { unreachable: true });
    if (gate?.refuse) throw Object.assign(new Error('send failed: 400'), { status: 400, reason: gate.refuse });
    // A question's prototype or grill request is recorded, and reads requested; a visual request resolves it.
    if (kind === 'prototype-request' || kind === 'grill-more') {
      Object.assign(q, { state: 'requested', request: { id: 'r1', kind, ts: '2026-10-30T10:00:00.000Z', note: data.note, choice: data.choice } });
      if (kind === 'prototype-request') topics.find((t) => t.id === q.topic).round = { n: (q.round || 0) + 1, state: 'making' };
      return { id: 'e1', board: structuredClone(boardBody()) };
    }
    if (kind === 'visual-request') {
      Object.assign(q, { state: 'resolved', resolved: 'Requested', resolved_at: '2026-10-30T10:00:00.000Z' });
      return { id: 'e1', board: structuredClone(boardBody()) };
    }
    if (kind !== 'owner-answers') return { id: 'g1', board: structuredClone(boardBody()) };
    // An owner-answers batch is recorded all or none.
    for (const a of data.answers) {
      const x = server.questions.find((y) => y.id === a.id);
      Object.assign(x, { state: 'answered' });
      x.answers.push({ ts: '2026-10-30T10:00:00.000Z', choice: a.choice, note: a.note, files: [], reply: null });
    }
    return { ids: data.answers.map((_, n) => `e${n}`), board: structuredClone(boardBody()) };
  };
  const b = boardOnDom({ board: boardBody(), threads: {}, send, stored });
  Object.defineProperty(b.server, 'board', { get: boardBody });
  b.server.resolvedOf = (t) => structuredClone(server.questions.filter((q) => q.topic === t && q.state === 'resolved'));
  // moves: the history entries the questions sheet pushes and spends.
  const moves = [];
  const { replaceState } = b.page.win.history;
  b.page.win.history = { state: { idx: 1 }, replaceState, pushState(state) { moves.push('push'); this.state = state; }, back() { moves.push('back'); } };
  b.page.win.BoardAttach.paintAll = () => {};
  const sheet = () => b.root.querySelector('#questionsSheet');
  const $ = (sel) => sheet().querySelector(sel);
  // open(id): the sheet of a question or a topic, as a Questions tap opens it.
  const open = async (id) => { b.view.B.openQuestionsSheet(id); await b.settle(); };
  const answer = (id) => {
    const input = $(`section.q[data-q="${id}"] input[value="A"]`);
    input.type = 'radio';
    b.page.fire(sheet(), 'change', { target: input });
  };
  const send_ = async () => { b.page.fire(sheet(), 'submit', { target: $('form') }); await b.settle(); };
  const questionsShown = () => (sheet()?.open ? sheet().querySelectorAll('section.q').map((s) => s.dataset.q) : []);
  const toast = () => b.page.win.document.body.querySelectorAll('.toast').at(-1)?.textContent;
  // The answers each owner-answers carried, each one's sendId read as whether it has one.
  const answersSent = () => JSON.parse(JSON.stringify(b.sent.filter(([kind]) => kind === 'owner-answers').map(([, d]) => d.answers.map(({ sendId, ...a }) => ({ ...a, sendId: typeof sendId })))));
  // A question's footer line in the sheet, its words.
  const footer = (id) => $(`section.q[data-q="${id}"] .sent-line`)?.textContent.replace(/·/g, ' · ').replace(/\s+/g, ' ').trim() ?? null;
  const settle = async () => {
    await b.settle();
    if (at !== null && b.view.B.focusQuestion(at)) at = null;
    await b.settle();
  };
  return { ...b, server, settle, open, answer, send: send_, questionsShown, toast, sheet, moves, answersSent, footer, unmount: () => b.view.unmount() };
}

test("a note from another device that lands while the note box has focus is drawn as the box is left, so the next keystroke doesn't write over it", async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' };
  const v = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  v.server.drafts = {};
  await v.change({});
  await v.settle();
  const note = () => v.sheet().querySelector('section.q[data-q="q1"] textarea.note');
  const words = () => note().value ?? note().textContent;
  note().focus();
  v.server.drafts = { 'q:q1': { text: 'From the phone', files: [], at: draftAt(1) } };
  await v.change({});
  assert.equal(words(), '', 'the box being typed in is left as it is');
  const leave = () => { v.page.fire(v.sheet(), 'focusout', { target: note() }); v.page.runTimers(0); };
  leave();
  assert.equal(words(), '', 'a window switch leaves it the focused one');
  note().blur();
  leave();
  assert.equal(words(), 'From the phone');
  v.unmount();
});

/** @type {[string, (v: any, sec: any) => void][]} */
const questionSends = [
  ['Send and ⌘↵', (v) => v.page.fire(v.sheet(), 'submit', { target: v.sheet().querySelector('form') })],
  ['↵ in the note', (v, sec) => { v.page.win.matchMedia = (query) => ({ matches: query.includes('pointer: fine'), addEventListener() {}, removeEventListener() {} }); v.page.fire(v.sheet(), 'keydown', { target: sec.querySelector('textarea.note'), key: 'Enter' }); }],
  ['a request under the note', (v, sec) => v.page.fire(v.sheet(), 'click', { target: sec.querySelector(v.page.win.BoardUI.REQUEST_BUTTON) })],
];
for (const [by, act] of questionSends) {
  test(`${by} takes the words and pick the focused question shows, never another device's undrawn ones, which stay its draft`, async () => {
    const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
    const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open' };
    const v = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
    v.server.drafts = {};
    await v.change({});
    await v.settle();
    const sec = () => v.sheet().querySelector('section.q[data-q="q1"]');
    const note = sec().querySelector('textarea.note');
    note.focus();
    const pick = sec().querySelector('input[value="A"]');
    pick.type = 'radio';
    pick.checked = true;
    v.page.fire(v.sheet(), 'change', { target: pick });
    note.value = 'Phone words';
    v.page.fire(v.sheet(), 'input', { target: note });
    v.page.runTimers(1000);
    await v.settle();
    const later = '2099-01-01T00:00:00.000Z';
    v.server.drafts = { 'q:q1': { text: 'From the Mac', choice: 'B', files: [], at: later, times: { text: later, choice: later } } };
    await v.change({});
    assert.equal(note.value, 'Phone words', 'the box being typed in is left as it is');

    act(v, sec());
    await v.settle();
    const [[, sent]] = v.sent.filter(([kind]) => kind === 'owner-answers' || kind === 'prototype-request' || kind === 'grill-more' || kind === 'visual-request');
    const said = sent.answers?.[0] ?? sent;
    assert.deepEqual([said.note, said.choice], ['Phone words', 'A']);
    assert.deepEqual(JSON.parse(JSON.stringify(/** @type {any} */ (v.page.win).BoardUI.getDraft('q1'))), { choice: 'B', note: 'From the Mac' });
    assert.equal(v.toast(), "Sent what you saw. Another device's newer note or pick is kept as this question's draft.");
    v.unmount();
  });
}

// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
test("a question's unsent pick and note draw from the board's q: drafts and save there after a 1 s pause, at once as the note loses focus, never overwriting a note being typed; another device's newer draft redraws the card, an older one nothing; Send empties it", async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open' };
  const v = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  const drafted = (text, at, choice = 'B') => ({ 'q:q1': { text, files: [], choice, at } });
  v.server.drafts = drafted('From the phone', draftAt(1));
  await v.change({});
  await v.settle();
  const note = () => v.sheet().querySelector('section.q[data-q="q1"] textarea.note');
  const checked = (id) => v.sheet().querySelector(`section.q[data-q="q1"] input[value="${id}"]`)?.hasAttribute('checked');
  assert.deepEqual([note().value ?? note().textContent, checked('B')], ['From the phone', true]);

  const radio = v.sheet().querySelector('section.q[data-q="q1"] input[value="A"]');
  radio.type = 'radio';
  v.page.fire(v.sheet(), 'change', { target: radio });
  await v.settle();
  assert.deepEqual(draftPosts(v), [], 'nothing before the pause');
  v.page.runTimers(1000);
  await v.settle();
  assert.deepEqual(draftPosts(v), [{ id: 'q:q1', text: 'From the phone', files: [], choice: 'A' }]);

  note().value = 'Mac note';
  v.page.fire(v.sheet(), 'input', { target: note() });
  v.page.fire(v.root, 'focusout', { target: note() });
  await v.settle();
  assert.deepEqual(draftPosts(v).at(-1), { id: 'q:q1', text: 'Mac note', files: [], choice: 'A' });

  v.server.drafts = drafted('Phone again', draftAt(3), 'B');
  await v.change({});
  const copy = (id) => JSON.parse(JSON.stringify(v.page.win.BoardUI.getDraft(id)));
  assert.deepEqual([copy('q1'), checked('B')], [{ choice: 'B', note: 'Phone again' }, true], 'a newer draft from elsewhere redraws the card');
  v.server.drafts = drafted('Stale', draftAt(2), 'A');
  await v.change({});
  assert.equal(v.page.win.BoardUI.getDraft('q1').note, 'Phone again');

  v.page.win.BoardUI.setDraft('q1', {});
  v.page.runTimers(1000);
  await v.settle();
  assert.deepEqual(draftPosts(v).at(-1), { id: 'q:q1', text: '', files: [] });
  v.unmount();
});

test("a browser's old qdraft keys move to the board once, each where the board has no draft for its question, and their keys go", async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const mk = (id) => ({ id, topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open' });
  const stored = [['qdraft:q1', JSON.stringify({ choice: 'B', note: 'Old' })], ['qdraft:q2', JSON.stringify({ choice: 'A' })], ['qdraft:q3', '{}']];
  const v = questionsOnDom({ topics: [topic], questions: [mk('q1'), mk('q2'), mk('q3')], stored, drafts: { 'q:q2': { text: '', files: [], choice: 'B', at: draftAt(1) } } });
  await v.change({});
  await v.settle();
  v.page.runTimers(1000);
  await v.settle();
  assert.deepEqual(draftPosts(v), [{ id: 'q:q1', text: 'Old', files: [], choice: 'B' }]);
  assert.deepEqual([...v.storage.keys()].filter((k) => k.startsWith('qdraft:')), []);
  const copy = (id) => JSON.parse(JSON.stringify(v.page.win.BoardUI.getDraft(id)));
  assert.deepEqual([copy('q1'), copy('q2')], [{ choice: 'B', note: 'Old' }, { choice: 'B' }]);
  v.unmount();
});

// docs/adr/2026-11-06-0037-the-open-questions-page-shows-open-questions-only.md: a push tap on a stale page
test("a link to a question this copy of the board predates reloads the board once, then opens that question's sheet; one the new copy lacks too shows only Questions", async () => {
  const a = { id: 'item:w/A', title: 'INT-1: A' };
  const b = { id: 'item:w/B', title: 'INT-2: B' };
  const mk = (id, topic) => ({ id, topic, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' });
  const topics = [a];
  const v = questionsOnDom({ topics, questions: [mk('q1', a.id)], at: 'q1' });
  await v.settle();
  assert.deepEqual(v.questionsShown(), ['q1']);
  topics.push(b);
  v.server.questions.push(mk('q2', b.id));
  const loads = boardGets(v);
  assert.equal(v.view.B.focusQuestion('q2'), false, 'the shell asks again while the board reloads');
  await v.settle();
  assert.equal(boardGets(v), loads + 1);
  assert.equal(v.view.B.focusQuestion('q2'), true);
  assert.deepEqual(v.questionsShown(), ['q2']);
  assert.equal(v.view.B.focusQuestion('gone'), false);
  await v.settle();
  assert.equal(v.view.B.focusQuestion('gone'), true, 'the new copy lacks it too');
  assert.equal(JSON.stringify(v.view.B.state.boardFilter), JSON.stringify(['action', 'ready', 'blocked']));
  v.unmount();
});

test('tapping the marked option again clears the pick: the suggestion stays cleared, Send stays off until a note, and Space on it clears it too', async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], suggested: { option: 'A', task: '#1', answer: 'yes' }, state: 'open' };
  const v = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  await v.settle();
  const $ = (sel) => v.root.querySelector(sel);
  const radio = (id) => { const i = $(`section.q[data-q="q1"] input[value="${id}"]`); i.type = 'radio'; return i; };
  const draft = () => JSON.parse(JSON.stringify(v.page.win.BoardUI.getDraft('q1')));
  const tap = (input, was) => {
    input.checked = was; // the radio is already checked when the tap lands
    v.page.fire(v.sheet(), 'pointerdown', { target: input });
    input.checked = true; // a click leaves a radio checked
    v.page.fire(v.sheet(), 'click', { target: input });
  };
  assert.equal($('#send').disabled, false, 'the suggestion is pre-checked, so Send is on');
  tap(radio('A'), true);
  assert.deepEqual([radio('A').checked, draft()], [false, { choice: null }]);
  assert.equal($('#send').disabled, true, 'a cleared pick with no note stays unsent');

  const note = $('section.q[data-q="q1"] textarea.note');
  note.value = 'Neither';
  v.page.fire(v.sheet(), 'input', { target: note });
  assert.equal($('#send').disabled, false, 'a note alone sends');
  await v.send();
  assert.deepEqual(v.answersSent(), [[{ id: 'q1', question: 'Q?', choice: null, label: '', note: 'Neither', sendId: 'string' }]]);
});

test('a tap on an option that was not marked marks it, and Space on the marked one clears it', async () => {
  const topic = { id: 'item:w/T1', title: 'INT-1: Topic' };
  const question = { id: 'q1', topic: topic.id, source: '', question: 'Q?', context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open' };
  const v = questionsOnDom({ topics: [topic], questions: [question], at: 'q1' });
  await v.settle();
  const radio = (id) => { const i = v.root.querySelector(`section.q[data-q="q1"] input[value="${id}"]`); i.type = 'radio'; return i; };
  const draft = () => JSON.parse(JSON.stringify(v.page.win.BoardUI.getDraft('q1')));
  const a = radio('A');
  v.page.fire(v.sheet(), 'pointerdown', { target: a });
  a.checked = true;
  v.page.fire(v.sheet(), 'change', { target: a });
  v.page.fire(v.sheet(), 'click', { target: a });
  assert.deepEqual([a.checked, draft()], [true, { choice: 'A' }], 'the first tap marks');
  v.page.fire(v.sheet(), 'keydown', { target: a, key: ' ' });
  v.page.fire(v.sheet(), 'click', { target: a });
  assert.deepEqual([a.checked, draft()], [false, { choice: null }], 'Space on the marked one clears it');
});

const rowQuestion = (id, topic, extra = {}) => ({ id, topic, source: '', question: `Question ${id}?`, context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open', ...extra });
const rowTap = (kind, key, word, more = {}) => ({ kind, key, title: `${key.split('/')[1]}: Card ${key.split('/')[1]}`, word, label: `Tap ${word}`, fault: false, since: '2026-11-02T10:00:00.000Z', progress: false, ...more });
// A topic of no card, whose sheet a questions link opens over the board.
const TRIAGE = [{ id: 'triage-1', title: 'Overnight triage' }];

// docs/adr/2026-12-04-1504-the-questions-sheet-is-live-with-resolved-folded-at-the-top.md
const detailed = (id, topic, extra = {}) => rowQuestion(id, topic, { options: [{ id: 'A', label: 'Yes', detail: `Do ${id}` }, { id: 'B', label: 'No', detail: `Leave ${id}` }], ...extra });
const answeredAt = (ts, choice = 'A', note = '') => [{ ts, choice, note, files: [], reply: null }];
const questionsAsked = (v) => v.gets.filter((p) => p.endsWith('/api/questions')).length;

test("the questions sheet opens oldest first under a Resolved section at the top, collapsed with its count and last submitted time; opened, its rows go oldest first and each opens its full card; with none resolved it reads zero and doesn't open", async () => {
  const T = 'item:w/T1';
  const v = questionsOnDom({ topics: [{ id: T, title: 'T1: Search' }, { id: 'triage-1', title: 'Triage' }], questions: [
    detailed('q1', T, { state: 'resolved', answers: answeredAt('2026-11-14T09:00:00.000Z', 'B', 'Not now') }),
    detailed('q2', T, { state: 'answered', answers: answeredAt('2026-11-14T08:00:00.000Z') }),
    detailed('q3', T), detailed('q4', T), detailed('q5', 'triage-1')], at: 'q3' });
  await v.settle();
  const $ = (sel) => v.sheet().querySelector(sel);
  const ago = (ts) => v.page.win.BoardUI.ago(ts);
  assert.deepEqual(v.questionsShown(), ['q3', 'q4'], 'the open questions, oldest first, none resolved among them');
  assert.equal(questionsAsked(v), 1, "the topic's resolved questions are fetched on open");
  const head = () => $('.qs-resolved .qs-res-head');
  assert.equal(v.sheet().querySelector('.qs-body').firstElementChild, $('.qs-resolved'), 'Resolved sits at the top');
  assert.deepEqual([head().getAttribute('aria-expanded'), head().querySelector('b').textContent, head().querySelector('.when').textContent, head().disabled],
    ['false', 'Resolved (2)', `last ${ago('2026-11-14T09:00:00.000Z')}`, false], 'collapsed, its count and when the last answer was submitted');
  assert.equal($('.qs-resolved .qs-row'), null);

  v.page.fire(v.sheet(), 'click', { target: head() });
  const rows = () => v.sheet().querySelectorAll('.qs-resolved .qs-row');
  assert.deepEqual(rows().map((r) => [r.dataset.qsRow, r.querySelector('.t').textContent, r.querySelector('.when').textContent, r.querySelector('.pick').textContent]),
    [['q1', '1. Question q1?', ago('2026-11-14T09:00:00.000Z'), '→ B. No · Not now'], ['q2', '2. Question q2?', ago('2026-11-14T08:00:00.000Z'), '→ A. Yes']],
    'creation order, each corner time when its answer was submitted');
  assert.equal(head().getAttribute('aria-expanded'), 'true');
  v.page.fire(v.sheet(), 'click', { target: rows()[0].querySelector('.t') });
  const full = $('.qs-resolved section.q[data-q="q1"]');
  assert.ok(full?.classList.contains('resolved'), 'the row opens its card, resolved');
  assert.deepEqual(full.querySelectorAll('.opt .det').map((d) => d.textContent), ['Do q1', 'Leave q1'], 'with every description');
  assert.match(full.textContent, /✓ Resolved/);
  assert.deepEqual(v.questionsShown(), ['q1', 'q3', 'q4']);

  await v.open('triage-1');
  v.page.fire(v.sheet(), 'click', { target: $('[data-qs="close"]') });
  v.page.runTimers();
  await v.open('triage-1');
  assert.deepEqual([head().querySelector('b').textContent, head().disabled, questionsAsked(v)], ['Resolved (0)', true, 1], 'none resolved: zero, nothing to open, nothing fetched');
  v.unmount();
});

test("a question added while the sheet is open lands after the last open one, marked new, with nothing above it drawn again; the footer counts it until a pick on it or its note box takes its mark", async () => {
  const T = 'item:w/T1';
  const v = questionsOnDom({ topics: [{ id: T, title: 'T1: Search' }], questions: [detailed('q1', T)], at: 'q1' });
  await v.settle();
  const $ = (sel) => v.sheet().querySelector(sel);
  const first = $('section.q[data-q="q1"]');
  v.server.questions.push(detailed('q2', T), detailed('q3', T));
  await v.change({});
  assert.deepEqual(v.questionsShown(), ['q1', 'q2', 'q3']);
  assert.equal($('section.q[data-q="q1"]'), first, 'the card above is the same node');
  const marked = () => v.sheet().querySelectorAll('section.q.q-new').map((s) => s.dataset.q);
  const below = () => $('.qs-foot .qs-below')?.textContent ?? null;
  assert.deepEqual([marked(), below()], [['q2', 'q3'], '↓ 2 new below']);
  assert.match($('section.q[data-q="q2"] .row').textContent, /^new/);

  const radio = $('section.q[data-q="q2"] input[value="B"]');
  radio.type = 'radio';
  v.page.fire(v.sheet(), 'change', { target: radio });
  assert.deepEqual([marked(), below()], [['q3'], '↓ 1 new below'], 'a pick takes its mark');
  v.page.fire(v.sheet(), 'focusin', { target: $('section.q[data-q="q3"] textarea.note') });
  assert.deepEqual([marked(), below(), $('#qstatus').textContent], [[], null, '1 of 3 answered'], 'so does its note box');
  v.unmount();
});

test("a question resolved while the sheet is open stays where it is with its context, descriptions, pick and note, gaining only the resolved border and badge, and moves into Resolved at the next open", async () => {
  const T = 'item:w/T1';
  const v = questionsOnDom({ topics: [{ id: T, title: 'T1: Search' }], questions: [detailed('q1', T, { context: 'Why q1' }), detailed('q2', T)], at: 'q1' });
  await v.settle();
  const $ = (sel) => v.sheet().querySelector(sel);
  v.page.win.BoardUI.setDraft('q1', { choice: 'B', note: 'Half typed' });
  v.page.fire(v.sheet(), 'click', { target: $('[data-qs="close"]') });
  v.page.runTimers();
  await v.open('q1');
  const before = $('section.q[data-q="q1"]').outerHTML;
  const q1 = v.server.questions.find((q) => q.id === 'q1');
  Object.assign(q1, { state: 'resolved', answers: answeredAt('2026-11-14T09:00:00.000Z', 'A', 'From the phone') });
  await v.change({});
  const card = $('section.q[data-q="q1"]');
  assert.deepEqual(v.questionsShown(), ['q1', 'q2'], 'it keeps its place');
  assert.ok(card.classList.contains('resolved'));
  assert.match(card.querySelector('.row').textContent, /✓ Resolved/);
  assert.equal(card.outerHTML.replace(/ resolved"/, '"').replace(/<span class="chip[^]*?<\/span>/, '').replace(/ inert=""/g, ''),
    before.replace(/<span class="chip[^]*?<\/span>/, ''), 'nothing else about it changes');
  assert.deepEqual([card.querySelector('.ctx').textContent.trim(), card.querySelectorAll('.opt .det').length, card.querySelector('textarea.note').textContent, card.querySelector('input[value="B"]').hasAttribute('checked')],
    ['Why q1', 2, 'Half typed', true]);
  assert.equal($('.qs-res-head b').textContent, 'Resolved (0)', 'Resolved takes it at the next open');
  assert.equal(questionsAsked(v), 1, 'the resolved count changing fetches them again');

  v.page.fire(v.sheet(), 'click', { target: $('[data-qs="close"]') });
  v.page.runTimers();
  await v.open('q2');
  assert.deepEqual([v.questionsShown(), $('.qs-res-head b').textContent], [['q2'], 'Resolved (1)']);
  v.unmount();
});

test("a link to a topic of no card opens its questions sheet over the board, which closes once Send has every one sent, and ✕ closes it with nothing sent", async () => {
  const v = questionsOnDom({ topics: [{ id: 'triage-1', title: 'Overnight triage' }, { id: 'triage-2', title: 'Older triage' }],
    questions: [rowQuestion('q1', 'triage-1'), rowQuestion('q2', 'triage-1'), rowQuestion('q3', 'triage-2')], at: 'triage-1' });
  await v.settle();
  assert.deepEqual([v.sheet().open, v.sheet().modal, v.questionsShown(), v.sheet().querySelector('.reader-ref').textContent], [true, true, ['q1', 'q2'], 'Overnight triage']);
  assert.equal(v.sheet().querySelectorAll('section.q[data-q="q1"] [data-proto], section.q[data-q="q1"] [data-grill], section.q[data-q="q1"] [data-visual]').length, 3, "each question keeps the thread's Prototype, Grill and Visual");
  v.answer('q1');
  v.answer('q2');
  await v.send();
  assert.deepEqual(v.answersSent(), [[{ id: 'q1', question: 'Question q1?', choice: 'A', label: 'A. Yes', note: '', sendId: 'string' }, { id: 'q2', question: 'Question q2?', choice: 'A', label: 'A. Yes', note: '', sendId: 'string' }]]);
  v.page.runTimers();
  assert.equal(v.sheet().open, false);
  await v.open('triage-2');
  v.page.fire(v.sheet(), 'click', { target: v.sheet().querySelector('[data-qs="close"]') });
  v.page.runTimers();
  assert.deepEqual([v.sheet().open, v.sent.length], [false, 1]);
  v.unmount();
});

// docs/adr/2026-11-16-1100-a-questions-requests-go-out-through-the-answer-outbox.md
test("the sheet's Prototype, Grill, Visual and Review put their request for that question, with its note and pick, in the outbox at once: it reads its request and sending…, then leaves the sheet; a refusal says why, and its X opens the question again with its draft", async () => {
  const gate = { promise: Promise.resolve(), refuse: '' };
  const questions = ['q1', 'q2', 'q3', 'q4', 'q5'].map((id) => rowQuestion(id, 'item:w/T1'));
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'T1: Search' }], questions, at: 'q1', gate });
  await v.settle();
  assert.deepEqual(v.questionsShown(), ['q1', 'q2', 'q3', 'q4', 'q5'], "a link to an open question opens its topic's sheet");
  v.answer('q1');
  const $ = (sel) => v.sheet().querySelector(sel);
  const ask = async (id, sel) => { v.page.fire(v.sheet(), 'click', { target: $(`section.q[data-q="${id}"] ${sel}`) }); await v.settle(); };
  await ask('q1', '[data-visual]');
  assert.deepEqual(JSON.parse(JSON.stringify(v.sent.map(([kind, { sendId, ...d }]) => [kind, d, typeof sendId]))), [['visual-request', { key: 'w/T1', question: 'q1', note: '', choice: 'A' }, 'string']]);
  assert.deepEqual(v.questionsShown(), ['q2', 'q3', 'q4', 'q5'], 'the visual’s question leaves the sheet');
  let release;
  gate.promise = new Promise((r) => { release = r; });
  v.answer('q2');
  await ask('q2', '[data-proto]');
  assert.match(v.footer('q2'), /^Prototype requested\. · \S.* · sending…$/);
  assert.equal($('section.q[data-q="q2"] textarea.note'), null, 'a question being sent is locked');
  release();
  await v.settle();
  assert.deepEqual([v.sent.at(-1)[0], v.questionsShown()], ['prototype-request', ['q3', 'q4', 'q5']], 'the prototype’s too');
  v.page.fire(v.sheet(), 'click', { target: $('[data-qs="resolved"]') });
  await v.settle();
  assert.deepEqual([$('[data-qs-row="q2"] .when').textContent !== '', $('[data-qs-row="q2"] .pick')?.textContent], [true, '→ A. Yes'], 'its resolved row reads when the owner asked, and the pick');
  v.page.fire(v.sheet(), 'click', { target: $('[data-qs="resolved"]') });
  await ask('q3', '[data-grill]');
  await ask('q4', '[data-visual]');
  assert.deepEqual([v.sent.slice(-2).map(([kind]) => kind), v.questionsShown()], [['grill-more', 'visual-request'], ['q5']]);
  gate.refuse = 'board busy';
  v.answer('q5');
  await ask('q5', '[data-grill]');
  assert.match(v.footer('q5'), / · refused: board busy$/);
  await ask('q5', '[data-unsend]');
  assert.deepEqual([v.footer('q5'), v.questionsShown(), JSON.parse(JSON.stringify(v.page.win.BoardUI.getDraft('q5')))], [null, ['q5'], { choice: 'A' }]);
  v.unmount();
});

test("a request that failed reads retrying… with an X in its footer: a tap on it sends it again under its send id, and X opens the question again with its pick and note", async () => {
  const gate = { promise: Promise.resolve(), down: true };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'T1: Search' }], questions: [rowQuestion('q1', 'item:w/T1'), rowQuestion('q2', 'item:w/T1')], at: 'q1', gate });
  await v.settle();
  const $ = (sel) => v.sheet().querySelector(sel);
  const tapIn = async (sel) => { v.page.fire(v.sheet(), 'click', { target: $(sel) }); await v.settle(); };
  v.answer('q1');
  await tapIn('section.q[data-q="q1"] [data-visual]');
  assert.match(v.footer('q1'), /^Visual requested\. · \S.* · retrying…$/);
  assert.ok($('section.q[data-q="q1"] [data-try]') && $('section.q[data-q="q1"] [data-unsend]'));
  gate.down = false;
  await tapIn('section.q[data-q="q1"] [data-try]');
  assert.deepEqual([v.sent.map(([kind]) => kind), v.sent[0][1].sendId === v.sent[1][1].sendId, v.questionsShown()], [['visual-request', 'visual-request'], true, ['q2']]);
  gate.down = true;
  v.answer('q2');
  await tapIn('section.q[data-q="q2"] [data-grill]');
  assert.match(v.footer('q2'), / · retrying…$/);
  await tapIn('section.q[data-q="q2"] [data-unsend]');
  assert.deepEqual([v.footer('q2'), $('section.q[data-q="q2"] textarea.note') !== null], [null, true], 'X: open again');
  v.unmount();
});

// docs/adr/2026-11-04-2200-overnight-triage-suggests-your-earlier-answers.md
test("the questions sheet's Send sends a suggested option pre-checked, and a picked one in its place", async () => {
  const question = (id, extra = {}) => ({ id, topic: 'item:w/T1', source: '', question: `Question ${id}?`, context: '', options: [{ id: 'A', label: 'Yes' }, { id: 'B', label: 'No' }], answers: [], state: 'open', ...extra });
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'INT-1: Search' }], questions: [question('q1', { suggested: { option: 'B', task: '#186', answer: 'No.' } }), question('q2')], at: 'q1' });
  await v.settle();
  const $ = (sel) => v.root.querySelector(sel);
  assert.equal($('#send').disabled, false);
  assert.equal($('section.q[data-q="q1"] input[value="B"]').hasAttribute('checked'), true);
  await v.send();
  assert.deepEqual(v.answersSent(), [[{ id: 'q1', question: 'Question q1?', choice: 'B', label: 'B. No', note: '', sendId: 'string' }]]);
  v.unmount();
});

// docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md
test("Send sends the answered questions as one set and closes the sheet; opened again, each reads <time> · sending… in its footer while the unanswered stay open and answerable, then Sent. once the board has the set", async () => {
  const question = (id) => rowQuestion(id, 'triage-1');
  let release;
  const gate = { promise: new Promise((r) => { release = r; }) };
  const v = questionsOnDom({ topics: TRIAGE, questions: [question('q1'), question('q2'), question('q3')], at: 'q1', gate });
  await v.settle();
  const $ = (sel) => v.sheet().querySelector(sel);
  const draft = (id) => JSON.parse(JSON.stringify(v.page.win.BoardUI.getDraft(id)));
  v.answer('q1');
  v.answer('q2');
  await v.send();
  assert.deepEqual(v.answersSent(), [[{ id: 'q1', question: 'Question q1?', choice: 'A', label: 'A. Yes', note: '', sendId: 'string' }, { id: 'q2', question: 'Question q2?', choice: 'A', label: 'A. Yes', note: '', sendId: 'string' }]], 'one send for the set');
  assert.equal(new Set(v.sent.at(-1)[1].answers.map((a) => a.sendId)).size, 1, 'under one send id');
  // The send is still out, so its 15 s limit is not run down: the sheet is closing.
  assert.equal(v.sheet().classList.contains('closing'), true, 'Send closes the sheet, whatever is left unanswered');
  assert.deepEqual([draft('q1'), draft('q2')], [{ choice: 'A' }, { choice: 'A' }], 'the drafts stay until the board has them');
  await v.open('triage-1');
  assert.match(v.footer('q1'), /^\S.* · sending…$/, 'opened again: the time, then sending…');
  assert.match(v.footer('q2'), / · sending…$/);
  assert.deepEqual([v.footer('q3'), $('section.q[data-q="q3"] textarea.note') !== null], [null, true], 'an unanswered question stays open and answerable');
  assert.deepEqual([$('section.q[data-q="q1"] textarea.note'), $('section.q[data-q="q1"] .badge')?.textContent ?? ''], [null, ''], 'a question being sent is locked, with no Resolved badge yet');
  assert.deepEqual([$('#send').disabled, $('#send').getAttribute('aria-busy')], [true, null], 'Send never spins: nothing else is ready to send');
  release();
  await v.settle();
  assert.deepEqual([v.footer('q1'), v.footer('q2'), v.sheet().open], ['Sent.', 'Sent.', true], 'sent, and the sheet waits on q3');
  assert.deepEqual([draft('q1'), draft('q2')], [{}, {}]);
  assert.deepEqual(v.questionsShown(), ['q1', 'q2', 'q3'], 'the sent questions stay in the sheet while it is open');
  v.answer('q3');
  await v.send();
  v.page.runTimers();
  assert.deepEqual([v.answersSent().length, v.sheet().open, v.moves], [2, false, []], 'every question sent, the topic moves on');
  v.unmount();
});

// docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md
test("a set whose send gets no answer at all reads retrying…, the board goes out of reach, and the set goes out at once when a load reaches the board", async () => {
  const gate = { promise: Promise.resolve(), unreachable: true };
  // q3 stays unanswered, so the topic keeps its sheet once q1 and q2 are sent.
  const v = questionsOnDom({ topics: TRIAGE, questions: ['q1', 'q2', 'q3'].map((id) => rowQuestion(id, 'triage-1')), at: 'q1', gate });
  await v.settle();
  v.answer('q1');
  await v.send();
  v.page.runTimers();
  await v.open('triage-1');
  assert.match(v.footer('q1'), / · retrying…$/);
  assert.equal(v.root.classList.contains('offline'), true);
  v.answer('q2');
  await v.send();
  v.page.runTimers();
  await v.open('triage-1');
  assert.match(v.footer('q2'), / · retrying…$/);
  const tried = v.answersSent().length;
  gate.unreachable = false;
  v.page.runIntervals(15000);
  await v.settle();
  assert.deepEqual([v.root.classList.contains('offline'), v.answersSent().slice(tried).map((a) => a[0].id).sort(), v.footer('q1'), v.footer('q2')], [false, ['q1', 'q2'], 'Sent.', 'Sent.']);
  v.unmount();
});

test("a Send the board answers with an error reads retrying… with an X once opened again; a tap on it sends it again, X opens them again with their picks and notes; a refusal says why until its X opens them again", async () => {
  const question = (id) => rowQuestion(id, 'triage-1');
  const gate = { promise: Promise.resolve(), down: true };
  const v = questionsOnDom({ topics: TRIAGE, questions: [question('q1'), question('q2')], at: 'q1', gate });
  await v.settle();
  const $ = (sel) => v.sheet().querySelector(sel);
  const tapIn = async (sel) => { v.page.fire(v.sheet(), 'click', { target: $(sel) }); await v.settle(); };
  v.answer('q1');
  await v.send();
  v.page.runTimers();
  await v.open('triage-1');
  assert.match(v.footer('q1'), / · retrying…$/);
  assert.ok($('section.q[data-q="q1"] .sent-line [data-try]') && $('section.q[data-q="q1"] .sent-line [data-unsend]'), 'an X in its footer');

  gate.down = false;
  await tapIn('section.q[data-q="q1"] [data-try]');
  assert.deepEqual([v.answersSent().map((a) => a[0].id), v.footer('q1')], [['q1', 'q1'], 'Sent.']);

  gate.down = true;
  v.answer('q2');
  await v.send();
  v.page.runTimers();
  await v.open('triage-1');
  assert.match(v.footer('q2'), / · retrying…$/);
  await tapIn('section.q[data-q="q2"] [data-unsend]');
  assert.deepEqual([v.footer('q2'), $('section.q[data-q="q2"] input[value="A"]').hasAttribute('checked'), $('section.q[data-q="q2"] textarea.note') !== null], [null, true, true], 'X: open again, its pick kept');
  assert.equal($('#send').disabled, false);

  gate.down = false;
  gate.refuse = 'q2 is no longer asked here. Reload to see what is, then send again.';
  await v.send();
  v.page.runTimers();
  assert.equal(v.toast(), `Not sent: ${gate.refuse}`, 'a refusal says why');
  await v.open('triage-1');
  assert.ok(v.footer('q2').endsWith(` · refused: ${gate.refuse}`));
  await tapIn('section.q[data-q="q2"] [data-unsend]');
  assert.deepEqual([v.footer('q2'), $('section.q[data-q="q2"] input[value="A"]').hasAttribute('checked')], [null, true], 'and X opens it again with its pick');
  v.unmount();
});

test('a set a reload left unsent, a failed one included, goes out again once the board loads', async () => {
  const topics = TRIAGE;
  const v = questionsOnDom({ topics, questions: [rowQuestion('q1', 'triage-1'), rowQuestion('q2', 'triage-1')], at: 'q1', gate: { promise: Promise.resolve(), down: true } });
  await v.settle();
  v.answer('q1');
  await v.send();
  v.page.runTimers();
  await v.open('triage-1');
  assert.match(v.footer('q1'), / · retrying…$/);
  v.unmount();
  const w = questionsOnDom({ topics, questions: [rowQuestion('q1', 'triage-1'), rowQuestion('q2', 'triage-1')], at: 'q1', stored: [...v.storage] });
  await w.settle();
  assert.deepEqual(w.answersSent().map((a) => a.map((x) => x.id)), [['q1']]);
  assert.deepEqual([w.server.questions.find((q) => q.id === 'q1').state, w.questionsShown()], ['answered', ['q2']], 'the board has it before the link opens the sheet, which holds only what is left');
  w.unmount();
});

// docs/adr/2026-11-05-1302-a-questions-prototypes-open-in-a-full-page-viewer.md
test('the questions sheet frames no design: a prototype question shows its options and a View prototypes link to the viewer, and a choice only drafts', async () => {
  const options = [{ id: 'A', label: 'Badge' }, { id: 'B', label: 'Dot', recommended: true }, { id: 'C', label: 'Thread' }];
  const q = { id: 'q1', topic: 'item:w/T1', source: '', question: 'Which?', context: '', url: 'prototype-unread.html?q=q1', options, answers: [], state: 'open' };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'INT-1: Unread' }], questions: [q], at: 'q1' });
  await v.settle();
  assert.equal(v.sheet().querySelectorAll('iframe').length, 0);
  const view = v.sheet().querySelectorAll('a.proto-view');
  assert.deepEqual(view.map((a) => [a.getAttribute('href'), a.textContent]), [['prototype-unread.html?q=q1', 'View prototypes']]);
  const section = v.sheet().querySelector('section.q');
  v.answer('q1');
  assert.equal(v.page.win.BoardUI.getDraft('q1').choice, 'A');
  assert.equal(v.sheet().querySelector('section.q'), section);
  v.unmount();
});

// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
test("at every width every questions URL, a link, a push or a hand-off, shows the board at the board's URL and asks it for that question, with no history entry on the same board", async () => {
  for (const width of [1280, 390]) {
    const s = await shellPage('/_hub/', { width });
    const focused = [];
    s.win.BoardView.create = () => ({ B: { state: {}, focusQuestion: (id) => { focused.push(id); return true; } }, mount() {}, unmount() {} });
    s.win.AppShell.open('/shop/#selectedCard=w%2FA1');
    const board = s.doc.querySelector('.view-board');
    const count = s.entries().length;
    assert.equal(s.win.AppShell.open('/shop/questions.html?from=push#q2'), true, 'a push tap');
    assert.deepEqual([s.doc.querySelector('.view-board'), s.win.location.pathname + s.win.location.hash, s.entries().length, focused], [board, '/shop/#selectedCard=w%2FA1', count, ['q2']], 'the open task stays open');
    focused.length = 0;
    const a = s.doc.createElement('a');
    a.setAttribute('href', 'questions.html#q3');
    board.appendChild(a);
    s.tap(a);
    assert.deepEqual([s.doc.querySelector('.view-board'), s.win.location.pathname, s.entries().length, focused], [board, '/shop/', count, ['q3']], 'a link on the board');
    focused.length = 0;
    s.win.AppShell.open('/shop/questions.html');
    assert.deepEqual([s.doc.querySelector('.view-board'), focused], [board, [null]], 'a link of no question asks with none');
    focused.length = 0;
    s.win.AppShell.open('/other/questions.html#q9');
    await new Promise(setImmediate);
    assert.deepEqual([s.win.location.pathname, s.doc.querySelectorAll('.view-board').length, focused], ['/other/', 1, ['q9']], "another board's questions open that board");
  }
});

// docs/adr/2026-11-16-0828-on-a-phone-a-cards-questions-open-over-the-card.md
async function phoneQuestions(path) {
  const board = { ...questionsBoard([openQuestion('qa', 'item:w/A1'), openQuestion('qb', 'item:w/A1'), openQuestion('qz', 'overnight')], []),
    items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 2, state: 'open' } }), workCard('B1', { lane: 'progress' })] };
  const fetch = async (url) => {
    const u = new URL(url, 'https://mac.ts.net/');
    const body = structuredClone(u.pathname.endsWith('/api/board') ? board : []);
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const s = await shellPage(path, { fetch, realBoards: true });
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  s.page.runTimers?.();
  await settle();
  const boardRoot = () => s.doc.querySelector('.view-board');
  const sheet = () => boardRoot()?.querySelector('#questionsSheet');
  const shown = () => ({
    url: s.win.location.pathname + s.win.location.hash,
    card: boardRoot()?.querySelector('details.item[data-key="w/A1"]')?.hasAttribute('open') ?? false,
    sheet: Boolean(sheet()?.open),
    asked: sheet()?.open ? sheet().querySelectorAll('section.q').map((q) => q.dataset.q) : [],
  });
  const tapLink = async (href) => {
    const a = s.doc.createElement('a');
    a.setAttribute('href', href);
    boardRoot().appendChild(a);
    s.tap(a);
    await settle();
    s.page.runTimers?.();
    await settle();
  };
  return { ...s, settle, sheet, shown, tapLink };
}

test("on a phone a card's question link opens that card on the board with its questions sheet over it, adding no history entry; closing the sheet leaves the card open", async () => {
  const s = await phoneQuestions('/shop/');
  const count = s.entries().length;
  await s.tapLink('questions.html#qb');
  assert.deepEqual(s.shown(), { url: '/shop/#selectedCard=w%2FA1', card: true, sheet: true, asked: ['qa', 'qb'] }, "a card's Answer link to its question");
  assert.equal(s.entries().length, count, 'on its own board the tap adds no history entry');
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('[data-qs="close"]') });
  s.page.runTimers?.();
  await s.settle();
  assert.deepEqual([s.sheet().open, s.shown().card], [false, true], 'closing the sheet leaves the card open');
});

test("on a phone a cold load or a push of a card's question shows the board at its URL with the card open under its questions sheet, with no history entry", async () => {
  const cold = await phoneQuestions('/shop/questions.html#qb');
  assert.deepEqual(cold.shown(), { url: '/shop/#selectedCard=w%2FA1', card: true, sheet: true, asked: ['qa', 'qb'] }, 'a cold load');

  const s = await phoneQuestions('/other/');
  s.win.AppShell.open('/shop/questions.html?from=push#item%3Aw%2FA1');
  await s.settle();
  s.page.runTimers?.();
  await s.settle();
  assert.deepEqual(s.shown(), { url: '/shop/#selectedCard=w%2FA1', card: true, sheet: true, asked: ['qa', 'qb'] }, 'a push');
  assert.equal(s.entries().length, 1);
});

test("on a phone a questions link of no question shows the board with only the Questions box checked, and one of a topic of no card opens its sheet over the board, by a link or a cold load", async () => {
  const s = await phoneQuestions('/shop/');
  await s.tapLink('questions.html');
  assert.deepEqual([s.shown().url, s.shown().sheet, s.doc.querySelector('.view-board #filterBanner')?.textContent.trim()], ['/shop/', false, 'Showing Open questions · 1 hidden']);
  await s.tapLink('questions.html#qz');
  assert.deepEqual(s.shown(), { url: '/shop/', card: false, sheet: true, asked: ['qz'] }, "a board's own question");
  const cold = await phoneQuestions('/shop/questions.html#qz');
  assert.deepEqual(cold.shown(), { url: '/shop/', card: false, sheet: true, asked: ['qz'] }, 'a cold load of one');
});

// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md
test("at every width a card page's URL, a prototype's or a visual's, by a link, a push or a cold load, shows the board at the board's URL with the page open in its reader sheet, never the frame view", async () => {
  const stub = (opened) => () => ({ B: { state: {}, openPage: (url) => { opened.push(url); return true; } }, mount() {}, unmount() {} });
  const s = await shellPage('/_hub/', { width: 1280 });
  const opened = [];
  s.win.BoardView.create = stub(opened);
  s.win.AppShell.open('/shop/#item=w%2FA1');
  const board = s.doc.querySelector('.view-board');
  const count = s.entries().length;
  assert.equal(s.win.AppShell.open('/shop/prototype-x.html?q=q2&from=push'), true, 'a push tap');
  assert.deepEqual([s.doc.querySelector('.view-board'), s.doc.querySelector('.view-frame'), s.win.location.pathname + s.win.location.hash, s.entries().length],
    [board, null, '/shop/#item=w%2FA1', count], 'the open task stays open, with no history entry');
  assert.deepEqual(opened.map((u) => new URL(u).pathname + new URL(u).search), ['/shop/prototype-x.html?q=q2&from=push']);
  opened.length = 0;
  const a = s.doc.createElement('a');
  a.setAttribute('href', 'prototype-x.html?q=q3');
  board.appendChild(a);
  s.tap(a);
  assert.deepEqual([s.doc.querySelector('.view-board'), opened.map((u) => new URL(u).pathname + new URL(u).search)], [board, ['/shop/prototype-x.html?q=q3']], 'a link on the board');
  opened.length = 0;
  s.win.AppShell.open('/other/prototype-y.html?q=q9');
  await new Promise(setImmediate);
  assert.deepEqual([s.win.location.pathname, s.doc.querySelector('.view-frame'), opened.map((u) => new URL(u).pathname)], ['/other/', null, ['/other/prototype-y.html']], "another board's prototype opens that board");

  const cold = await shellPage('/shop/prototype-x.html?q=q2', { width: 1280 });
  assert.deepEqual([cold.win.location.pathname, Boolean(cold.doc.querySelector('.view-board')), cold.doc.querySelector('.view-frame')], ['/shop/', true, null], 'a cold load lands on the board URL');

  const phoneOpened = [];
  const phone = await shellPage('/_hub/');
  phone.win.BoardView.create = stub(phoneOpened);
  phone.win.AppShell.open('/shop/questions.html#q2');
  await new Promise(setImmediate);
  phone.win.AppShell.open('/shop/visuals/A1/flow.html');
  await new Promise(setImmediate);
  assert.deepEqual([phone.doc.querySelector('.view-frame'), Boolean(phone.doc.querySelector('.view-board')), phone.win.location.pathname, phoneOpened.map((u) => new URL(u).pathname)],
    [null, true, '/shop/', ['/shop/visuals/A1/flow.html']], "a phone's question link, then a visual, opens it over the board too");
  phone.win.AppShell.open('/shop/shots-gallery.html');
  await new Promise(setImmediate);
  assert.ok(phone.doc.querySelector('.view-frame'), 'a board page that is no card page still frames');
});

// docs/adr/2026-12-18-1857-notes-prototypes-and-visuals-open-only-in-the-sheet.md
async function boardWithNotes(path, width) {
  const board = { ...boardOf([workCard('A1', { lane: 'progress', hasNotes: true }), workCard('B1', { lane: 'progress' })]), questions: [] };
  const fetch = async (url) => {
    const u = new URL(url, 'https://mac.ts.net/');
    const body = structuredClone(u.pathname.endsWith('/api/board') ? board : u.pathname.endsWith('/api/sync') ? syncOf(board, u.searchParams.get('cards'), {}, { 'w/A1': '# The plan\n\nBuild it.' }) : []);
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const s = await shellPage(path, { fetch, realBoards: true, width });
  const settle = async () => {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
      s.page.runTimers();
    }
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  await settle();
  const boardRoot = () => s.doc.querySelector('.view-board');
  const sheet = () => boardRoot().querySelector('#readerSheet');
  const shown = () => ({
    url: s.win.location.pathname + s.win.location.hash,
    card: boardRoot().querySelector('details.item[data-key="w/A1"]')?.hasAttribute('open') ?? false,
    notes: sheet().open ? sheet().querySelector('.reader-md')?.textContent.replace(/\s+/g, ' ').trim() : null,
  });
  return { ...s, settle, boardRoot, sheet, shown };
}
const NOTES_OPEN = { url: '/shop/#selectedCard=w%2FA1', card: true, notes: 'The plan Build it.' };

test("at 390px and from 900px a task's notes link opened cold, from a link and from a push shows the board with the card open under its notes in the sheet, closing which leaves the card open", async () => {
  for (const width of [390, 1280]) {
    for (const path of ['/shop/notes.html?item=w%2FA1', '/shop/plan.html?item=w%2FA1', '/shop/notes.html?item=w%2FA1&alone=1']) {
      assert.deepEqual((await boardWithNotes(path, width)).shown(), NOTES_OPEN, `cold ${path} at ${width}`);
    }

    const s = await boardWithNotes('/shop/', width);
    const count = s.entries().length;
    const a = s.doc.createElement('a');
    a.setAttribute('href', 'https://mac.ts.net/shop/notes.html?item=w%2FA1');
    s.boardRoot().appendChild(a);
    s.tap(a);
    await s.settle();
    assert.deepEqual(s.shown(), NOTES_OPEN, `a link at ${width}`);
    assert.equal(s.entries().length, count, 'on its own board it adds no history entry');
    s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('[data-reader="close"]') });
    await s.settle();
    assert.deepEqual(s.shown(), { ...NOTES_OPEN, notes: null }, 'closing the sheet leaves the card open');

    const pushed = await boardWithNotes('/other/', width);
    pushed.win.AppShell.open('/shop/notes.html?item=w%2FA1&from=push');
    await pushed.settle();
    assert.deepEqual(pushed.shown(), NOTES_OPEN, `a push at ${width}`);
    assert.equal(pushed.entries().length, 1, 'with no history entry');
  }
});

test('a notes link of no task shows the board', async () => {
  const s = await boardWithNotes('/shop/notes.html', 390);
  assert.deepEqual(s.shown(), { url: '/shop/', card: false, notes: null });
});

test('the board menu\'s Settings opens a board-only modal over the same board and closes, without history entries', async () => {
  const { win, doc, page, entries, boardUnmounts } = await shellPage('/_hub/');
  win.AppShell.open('/shop/#selectedCard=w%2FA1');
  const board = doc.querySelector('.view-board');
  const count = entries().length;
  const baseline = page.left();
  // The stubbed board view draws no menu, so the page's own row stands in for the one the view paints while it is open.
  board.querySelector('#boardMenu').innerHTML = win.BoardUI.boardMenu('asleep');
  const gear = board.querySelector('#boardMenu #settingsLink');
  doc.activeElement = gear;
  page.fire(doc, 'click', { target: gear, button: 0 });
  const modal = doc.querySelector('#boardSettingsModal');
  assert.ok(modal?.open);
  assert.equal(doc.querySelector('.view-board'), board);
  assert.equal(boardUnmounts(), 0);
  assert.equal(entries().length, count);
  assert.equal(win.location.pathname, '/shop/settings.html');
  assert.match(modal.textContent, /Board settingsThe Shop/);
  assert.match(modal.textContent, /Reviewers|Device installs|Auto merge|Rules|Close board/);
  assert.doesNotMatch(modal.textContent, /Notifications|Codex|For every board/);
  assert.equal(modal.querySelector('.top'), null);
  assert.match(modal.textContent, /Reopen later from Hub → Closed boards/);
  const dismiss = modal.querySelector('[data-settings-dismiss]');
  page.fire(modal, 'click', { target: dismiss });
  assert.equal(doc.querySelector('#boardSettingsModal'), null);
  assert.equal(win.location.pathname + win.location.hash, '/shop/#selectedCard=w%2FA1');
  assert.equal(doc.activeElement, gear);
  assert.equal(entries().length, count);
  assert.deepEqual(page.left(), baseline);
});

test('old board settings deep links open the board and modal, and Escape and Done guard unsaved edits', async () => {
  const { win, doc, page, entries } = await shellPage('/shop/settings.html?from=push');
  const board = doc.querySelector('.view-board');
  const modal = doc.querySelector('#boardSettingsModal');
  assert.ok(board);
  assert.ok(modal?.open);
  assert.equal(entries().length, 1);
  const dirty = modal.querySelector('#ticketsForm');
  dirty.setAttribute('data-dirty', '');
  let asks = 0;
  win.BoardDialogs.confirm = async () => { asks++; return false; };
  assert.equal(page.fire(modal, 'cancel').defaultPrevented, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(asks, 1);
  assert.ok(modal.open);
  win.BoardDialogs.confirm = async () => true;
  page.fire(modal, 'click', { target: modal.querySelector('.settings-footer button') });
  await new Promise((r) => setImmediate(r));
  assert.equal(doc.querySelector('#boardSettingsModal'), null);
  assert.equal(doc.querySelector('.view-board'), board);
  assert.equal(win.location.pathname, '/shop/');
  assert.equal(entries().length, 1);
});

test('leaving a board with its settings open releases the modal, and a link to them opens it over the board again', async () => {
  /** @type {any} */
  const { win, doc, boardUnmounts } = await shellPage('/shop/settings.html');
  const modal = doc.querySelector('#boardSettingsModal');
  win.AppShell.open('/_hub/');
  assert.equal(doc.querySelector('#boardSettingsModal'), null);
  assert.equal(modal.open, false);
  assert.equal(boardUnmounts(), 1);
  assert.equal(doc.querySelector('.view-settings'), null);
  win.AppShell.open('/shop/settings.html');
  await new Promise((r) => setImmediate(r));
  assert.ok(doc.querySelector('.view-board'));
  assert.ok(doc.querySelector('#boardSettingsModal').open);
});

test("switching to another board through the sidebar and back returns to the page's scroll and open threads, and on a desktop to the box being typed in with its text and selection, but not to a box blurred inside the board, nor on a phone, nor when the link names a card", async () => {
  const said = (n) => ({ ts: `2026-10-30T10:0${n}:00.000Z`, who: 'claude', text: `Line ${n}` });
  const threads = { 'w/a1': [], 'w/b1': [1, 2, 3, 4, 5].map(said) };
  const fetch = async (url) => {
    const u = new URL(url, 'https://mac.ts.net/');
    const body = u.pathname.endsWith('/api/board') ? boardOf([askCard('a1', 'progress'), askCard('b1', 'progress'), newAsk('n1', '2026-10-30T09:00:00.000Z', 'waiting', 'Fix the header')]) : threads[u.searchParams.get('key')] || [];
    return { ok: true, json: async () => structuredClone(body) };
  };
  const storage = memoryStorage();
  const { win, doc, page, tap } = await shellPage('/shop/', { fetch, storage, realBoards: true });
  let desktop = true;
  win.matchMedia = (query) => Object.assign(new page.Target(), { matches: query === '(hover: hover) and (pointer: fine)' && desktop });
  win.scrollTo = (x, y) => { win.scrollY = y; };
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  const $ = (sel) => doc.querySelector(`.view-board ${sel}`);
  const row = (route) => doc.querySelector(`.sb-row[href="/${route}/"]`);
  const press = (el) => page.fire(doc, 'pointerdown', { target: el });
  const switchTo = async (route) => {
    press(row(route));
    doc.activeElement?.blur();
    tap(row(route));
    await settle();
  };
  const lines = () => $('[data-thread="w/b1"] .msgs').querySelectorAll('.msg .body').map((el) => el.textContent);
  const focused = (el) => (el?.closest('form[data-reply]') ? 'reply' : null);
  const shown = () => [win.location.pathname, win.scrollY, focused(doc.activeElement)];

  for (const key of ['w/a1', 'w/b1']) {
    const card = $(`details.item[data-key="${key}"]`);
    card.open = true;
    page.fire(card.closest('.view-board'), 'toggle', { target: card });
  }
  await settle();
  page.fire(doc.querySelector('.view-board'), 'click', { target: $('[data-thread="w/b1"] [data-thread-more]') });
  assert.deepEqual(lines(), ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5']);
  const reply = () => $('form[data-reply="w/a1"] textarea');
  win.scrollY = 640;
  await switchTo('other');
  assert.deepEqual(shown(), ['/other/', 0, null]);
  await switchTo('shop');
  assert.deepEqual(shown(), ['/shop/', 640, null]);
  assert.deepEqual(lines(), ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5']);

  reply().focus();
  press($('main'));
  reply().blur();
  win.scrollY = 320;
  await switchTo('other');
  await switchTo('shop');
  assert.deepEqual(shown(), ['/shop/', 320, null]);

  desktop = false;
  reply().focus();
  press($('.top a.hub'));
  await switchTo('other');
  await switchTo('shop');
  assert.deepEqual(shown(), ['/shop/', 320, null]);

  desktop = true;
  reply().focus();
  await switchTo('other');
  win.AppShell.open('/shop/#selectedCard=w%2Fb1');
  await settle();
  assert.deepEqual(shown(), ['/shop/', 0, null]);
});

// docs/adr/2026-12-17-1815-a-boards-view-state-lives-in-its-place.md
// Two boards in the shell, shop and other, each drawn from boards[route]: to(route) switches through the sidebar,
// link(href) follows a fresh link; $ finds in the board on screen.
/** @param {any} opts */
async function twoBoards({ shop, other = boardOf([workCard('O1')]), path = '/shop/', stored = [], done = () => ({ cards: [], left: 0 }), width = 390 }) {
  const boards = { shop, other };
  const asked = [];
  const answer = (u) => {
    const board = boards[u.pathname.split('/')[1]];
    if (u.pathname.endsWith('/api/board')) return board;
    if (u.pathname.endsWith('/api/done')) { asked.push(u.search); return done(u.searchParams); }
    if (u.pathname.endsWith('/api/notes')) return { notes: {} };
    return [];
  };
  let draftSaves = 0;
  const kept = (draft) => ({ ...JSON.parse(draft), at: new Date(NOW + ++draftSaves).toISOString() });
  const fetch = async (url, { body = '' } = {}) => ({ ok: true, status: 200, json: async () => (String(url).endsWith('/api/drafts') ? kept(body) : structuredClone(answer(new URL(url, 'https://mac.ts.net/')))) });
  /** @type {any} */
  const opts = { fetch, storage: memoryStorage(stored), realBoards: true, width };
  /** @type {any} */
  const shell = await shellPage(path, opts);
  const { win, doc, page, tap } = shell;
  win.scrollTo = (x, y) => { win.scrollY = y; };
  const confirms = [];
  win.BoardDialogs.confirm = async (text) => { confirms.push(text); return false; };
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  const root = () => doc.querySelector('.view-board');
  const $ = (sel) => root().querySelector(sel);
  const click = async (sel) => { page.fire(root(), 'click', { target: typeof sel === 'string' ? $(sel) : sel }); await settle(); };
  // A fold opening or shutting by the owner's hand: the page-wide listener hears it as the board's own does.
  const toggle = async (el, open) => {
    el.open = open;
    page.fire(doc, 'toggle', { target: el });
    page.fire(root(), 'toggle', { target: el });
    await settle();
  };
  const to = async (route) => { tap(doc.querySelector(`.sb-row[href="/${route}/"]`)); await settle(); };
  const link = async (href) => { win.AppShell.open(href); await settle(); };
  const away = async () => { await to('other'); await to('shop'); };
  const type = async (text) => { $('#searchField').value = text; page.fire(root(), 'input', { target: $('#searchField') }); await settle(); };
  const keys = () => root().querySelectorAll('#lanes details.item').map((el) => el.dataset.key);
  const laneOpen = (id) => $(`details.lane[data-lane="${id}"]`).hasAttribute('open');
  return { ...shell, boards, asked, confirms, settle, root, $, click, toggle, to, link, away, type, keys, laneOpen };
}
const doneCard = (n) => workCard(`D${n}`, { lane: 'done', sortAt: new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60_000).toISOString() });

test("a board left and returned to keeps its search, the words and the archive's matches, with the bar open, and the other board has none", async () => {
  const old = { ...doneCard(200), title: 'Old header work' };
  const s = await twoBoards({ shop: { ...boardOf([workCard('A1', { title: 'Fix the header' }), workCard('A2')]), doneArchived: 1 }, done: () => ({ cards: [old], left: 0 }) });
  await s.click('#searchOpen');
  await s.type('header');
  s.page.runTimers(250);
  await s.settle();
  assert.deepEqual(s.keys(), ['w/A1', 'w/D200']);
  await s.to('other');
  assert.deepEqual([s.$('#searchBar').hidden, s.$('#searchField').value, s.keys()], [true, '', ['w/O1']]);
  await s.to('shop');
  assert.deepEqual([s.$('#searchBar').hidden, s.$('#searchOpen').getAttribute('aria-expanded'), s.$('#searchField').value], [false, 'true', 'header']);
  assert.deepEqual(s.keys(), ['w/A1', 'w/D200']);
  assert.equal(s.asked.length, 1, 'the matches came back with the board, not from a new fetch');
});

test('a search left before its archive matches came asks for them on the return', async () => {
  const old = { ...doneCard(200), title: 'Old header work' };
  const s = await twoBoards({ shop: { ...boardOf([workCard('A1', { title: 'Fix the header' })]), doneArchived: 1 }, done: () => ({ cards: [old], left: 0 }) });
  await s.click('#searchOpen');
  await s.type('header');
  await s.away();
  s.page.runTimers(250);
  await s.settle();
  assert.deepEqual(s.keys(), ['w/A1', 'w/D200']);
});

test("a board left and returned to keeps its tag's banner and its Linked chain", async () => {
  const s = await twoBoards({ shop: boardOf([workCard('A1', { tags: ['ios'] }), workCard('A2', { related: [{ key: 'w/A1', ref: 'A1', lane: 'todo' }] }), workCard('A3')]) });
  await s.click('[data-tag-filter="ios"]');
  assert.deepEqual([s.$('#tagBanner').hidden, s.keys()], [false, ['w/A1']]);
  await s.away();
  assert.deepEqual([s.$('#tagBanner').hidden, s.keys()], [false, ['w/A1']]);
  await s.click('[data-tag-end]');
  await s.click('button[data-card-menu="w/A2"]');
  await s.click('#cardMenu button[data-linked]');
  const chain = [s.$('#linkedBanner').textContent.trim(), s.keys()];
  assert.match(chain[0], /Linked to A2/);
  await s.away();
  assert.deepEqual([s.$('#linkedBanner').textContent.trim(), s.keys(), s.$('#tagBanner').hidden], [...chain, true]);
});

test("a lane shut on one board stays shut after a visit to a board whose lane reads the same, and after its count goes back to one it was open at", async () => {
  const s = await twoBoards({ shop: boardOf([workCard('A1')]) });
  const todo = () => s.$('details.lane[data-lane="todo"]');
  await s.toggle(todo(), true);
  await s.toggle(todo(), false);
  await s.to('other');
  await s.toggle(todo(), true);
  await s.to('shop');
  assert.equal(s.laneOpen('todo'), false);

  await s.toggle(todo(), true);
  s.boards.shop = boardOf([workCard('A1'), workCard('A2')]);
  await s.away();
  await s.toggle(todo(), false);
  s.boards.shop = boardOf([workCard('A1')]);
  await s.away();
  assert.equal(s.laneOpen('todo'), false);
});

test("a fold in one board's card is its own: the same task key and words open on another board leave it shut", async () => {
  const s = await twoBoards({ shop: boardOf([workCard('A1')]) });
  const fold = () => s.$('#tryMain details');
  const draw = () => s.win.BoardUI.setHTML(s.$('#tryMain'), '<div data-key="w/A1"><details><summary>Output</summary></details></div>');
  draw();
  await s.toggle(fold(), true);
  await s.to('other');
  draw();
  assert.equal(Boolean(fold().open), false);
  await s.to('shop');
  draw();
  assert.equal(Boolean(fold().open), true, "the board's own fold is open again");
});

test("a Done card the owner opened past the first ten stays shown over a switch, and so do Show more's rows", async () => {
  const s = await twoBoards({ shop: boardOf(Array.from({ length: 15 }, (_, n) => doneCard(n))) });
  // With no Show more tap, Done reaches down to a card past the cap that a link opened in this page.
  await s.link('/shop/#selectedCard=w%2FD13');
  await s.toggle(s.$('details.item[data-key="w/D13"]'), true);
  const opened = Array.from({ length: 14 }, (_, n) => `w/D${n}`);
  assert.deepEqual(s.keys(), opened);
  await s.away();
  assert.deepEqual(s.keys(), opened);
  await s.click('[data-lane-more]');
  assert.equal(s.keys().length, 15);
  await s.away();
  assert.equal(s.keys().length, 15, "Show more's tap is kept");
});

test("the archive pages Done's Show more loaded are kept over a switch, with nothing fetched again", async () => {
  const s = await twoBoards({ shop: { ...boardOf(Array.from({ length: 10 }, (_, n) => doneCard(n))), doneArchived: 30 },
    done: () => ({ cards: Array.from({ length: 30 }, (_, n) => doneCard(100 + n)), left: 0 }) });
  await s.click('[data-lane-more]');
  assert.deepEqual([s.keys().length, s.asked.length], [20, 1]);
  await s.away();
  assert.deepEqual([s.keys().length, s.asked.length], [20, 1]);
  assert.equal(s.$('[data-lane-more]').textContent, 'Show more · 20 older tasks');
});

test("a board left with its address naming a card returns to its scroll and sheets, and asks nothing when the filter hides that card; a fresh link still lands on its card", async () => {
  const s = await twoBoards({ shop: boardOf([workCard('R1', { phase: 'ready', ready: true }), workCard('H1', { phase: 'discussing' })]) });
  await s.link('/shop/#selectedCard=w%2FH1');
  s.page.fire(s.$('#compose'), 'click', { target: s.$('#compose') });
  await s.click('[data-pane-show="ready"]');
  assert.deepEqual(s.keys(), ['w/R1']);
  s.win.scrollY = 900;
  await s.link('/other/');
  assert.equal(s.win.scrollY, 0);
  await s.to('shop');
  assert.deepEqual([s.win.location.pathname, s.win.location.hash, s.win.scrollY], ['/shop/', '', 900]);
  assert.deepEqual([s.confirms, s.keys()], [[], ['w/R1']]);
  assert.equal(s.$('#sheet').open, true);

  await s.link('/other/');
  await s.link('/shop/#selectedCard=w%2FH1');
  assert.deepEqual(s.confirms, ['This task is not currently visible, reset filters?'], 'a fresh link to the hidden card asks');
  await s.link('/other/');
  await s.link('/shop/#selectedCard=w%2FR1');
  assert.deepEqual([s.win.scrollY, s.$('details.item[data-key="w/R1"]').hasAttribute('open')], [0, true], 'a fresh link lands on its card');
});

test('each sheet open as the board is left is open again on the return, over the same card, and one whose subject is gone stays shut', async () => {
  const main = { kind: 'web', state: 'failed', slug: 'o/r', branch: 'main', sha: 'abcdef1', at: new Date(NOW).toISOString(), url: null, port: 8500 };
  const shop = { ...boardOf([workCard('A1', { holdable: true, try: { kind: 'web', state: 'failed', since: new Date(NOW).toISOString() } })]), main, holdChoices: [{ value: '1h', label: '1h', ms: 3_600_000 }], links: [],
    orchestratorWaits: [{ key: 'w/A1', ref: 'A1', what: 'reply', kind: 'reply', since: new Date(NOW - 60_000).toISOString(), at: new Date(NOW - 60_000).toISOString() }] };
  const s = await twoBoards({ shop });
  await s.toggle(s.$('details.item[data-key="w/A1"]'), true);
  const button = (attrs) => { const b = s.doc.createElement('button'); for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v); return b; };
  // A button the board draws only in some states, put where it draws it.
  const press = async (host, attrs, on = host) => { const b = host.appendChild(button(attrs)); s.page.fire(on, 'click', { target: b }); await s.settle(); b.remove(); };
  const menu = () => s.$('#boardMenu');
  const openMain = () => press(s.$('#tryMain'), { 'data-build-open': 'main' }, s.root());
  const cases = {
    '#sheet': () => s.page.fire(s.$('#compose'), 'click', { target: s.$('#compose') }),
    '#holdSheet': () => press(s.$('details.item[data-key="w/A1"]'), { 'data-confirm': 'hold', 'data-key': 'w/A1' }, s.root()),
    '#joinSheet': () => press(menu(), { 'data-join-open': '' }),
    '#linksSheet': () => press(s.$('#lanes'), { 'data-hub-links': '' }, s.root()),
    '#buildSheet': () => press(s.$('#tryMain'), { 'data-build-open': 'w/A1' }, s.root()),
    '#waitsSheet': () => press(menu(), { 'data-waits': '' }),
  };
  for (const [id, open] of Object.entries(cases)) {
    await open();
    await s.settle();
    assert.equal(s.$(id).open, true, `${id} opens`);
    const words = s.$(id).textContent;
    await s.to('other');
    assert.equal(s.$(id).open, false, `${id} is the other board's own, shut`);
    await s.to('shop');
    assert.equal(s.$(id).open, true, `${id} is open again`);
    assert.equal(s.$(id).textContent, words, `${id} shows what it showed`);
    s.$(id).close();
    await s.away();
    assert.equal(s.$(id).open, false, `${id}, shut, stays shut`);
  }
  await openMain();
  await s.to('other');
  await s.to('shop');
  assert.deepEqual([s.$('#buildSheet').open, s.$('#buildTitle').textContent], [true, 'main'], 'main’s build is open again');
  await s.to('other');
  s.boards.shop = { ...shop, main: null };
  await s.to('shop');
  assert.equal(s.$('#buildSheet').open, false, 'main has no build');
  await cases['#holdSheet']();
  assert.equal(s.$('#holdSheet').open, true);
  await s.to('other');
  s.boards.shop = boardOf([]);
  await s.to('shop');
  assert.equal(s.$('#holdSheet').open, false, 'the card has left the board');
});

test("a Block sheet opened from the thread box still sends the box's text after a switch away and back", async () => {
  const shop = { ...boardOf([workCard('P1', { lane: 'progress', holdable: true })]), holdChoices: [{ value: '1h', label: '1h', ms: 3_600_000 }] };
  const s = await twoBoards({ shop, stored: [['site:shop:lanes', JSON.stringify({ progress: true })]] });
  await s.toggle(s.$('details.item[data-key="w/P1"]'), true);
  const box = () => s.$('form[data-reply="w/P1"] textarea');
  box().value = 'pausing';
  s.page.fire(s.root(), 'input', { target: box() });
  s.page.fire(s.root(), 'submit', { target: s.$('form[data-reply="w/P1"]'), submitter: s.$('form[data-reply="w/P1"] [data-confirm="hold"]') });
  await s.settle();
  // The board's server keeps the draft (drafts.js) and answers with it.
  s.boards.shop = { ...shop, drafts: { 'item:w/P1': { text: 'pausing', files: [], at: new Date(NOW).toISOString() } } };
  await s.away();
  assert.deepEqual([s.$('#holdSheet').open, box().value], [true, 'pausing']);
  s.page.fire(s.$('#holdSheet'), 'click', { target: s.$('#holdSheet [data-hold-for]') });
  await s.settle();
  assert.equal(box().value, '', 'the Block took the text with it');
});

test("the right pane's Done today rows are kept over a switch", async () => {
  const shop = glanceBoard();
  for (let i = 0; i < 8; i++) shop.items.push(workCard(`L${i}`, { lane: 'done', sortAt: minsAgo(100 + i), phase: 'closed', commit: { sha: 'abc1234', url: null } }));
  const s = await twoBoards({ shop, width: 1280 });
  await s.click('#glance-show-more');
  const landed = () => s.root().querySelectorAll('#boardPane .glance-landed > .landed').length;
  assert.equal(landed(), 10);
  await s.away();
  assert.equal(landed(), 10);
});

test('a stored link to the old Polling page opens Hub with Overnight work, and modal links and dismissal preserve history', async () => {
  const requests = [];
  const settings = { on: { on: true }, idle: { on: true, sub: '' }, rules: [], reviewers: [], nightly: { at: '02:00', summary: '2:00am', title: 'Nightly time', sub: '', hint: 'checks', jobs: [], digest: { at: '09:00', title: 'Review digest time', sub: '' } }, closed: [], pause: { summary: 'Off', on: null, choices: [] }, awake: { summary: 'Off' }, linear: { title: 'Linear', sub: '', set: false }, slack: { title: 'Slack', sub: '', set: false }, reminders: { summary: '', note: '', empty: { title: '', sub: '' }, groups: [] } };
  const { win, doc, page, entries, tap } = await shellPage('/_hub/settings/polling?w=18%3A00&from=push', {
    fetch: async (url) => {
      requests.push(url);
      if (url === '/_hub/api/settings') return { ok: true, json: async () => structuredClone(settings) };
      return new Promise(() => {});
    },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  await settle();
  const modal = doc.querySelector('#hubSettingsModal');
  assert.equal(modal.open, true);
  assert.equal(doc.querySelector('.top h1').textContent, 'Hub');
  assert.equal(doc.querySelector('#hubSettingsTitle').textContent, 'Overnight work');
  assert.equal(doc.querySelector('input[type=time]').value, '02:00');
  assert.ok(requests.includes('/_hub/api/settings'));
  assert.equal(win.location.pathname, '/_hub/');
  assert.equal(win.location.hash, '#nightly');
  const count = entries().length;
  const dismiss = modal.querySelector('.settings-footer button');
  page.fire(doc.querySelector('.hub-settings'), 'click', { target: dismiss });
  assert.equal(modal.open, false);
  assert.equal(doc.activeElement, doc.querySelector('#nightly'));
  assert.equal(win.location.href, 'https://mac.ts.net/_hub/');
  assert.equal(entries().length, count);
  for (const href of ['/_hub/settings', '/_hub/settings#notifications', '/_hub/#rules', '/_hub/settings/polling?w=08%3A00']) {
    const link = doc.createElement('a');
    link.setAttribute('href', href);
    tap(link); await settle();
    assert.equal(modal.open, true);
    assert.equal(entries().length, count);
  }
  assert.equal(doc.querySelector('#hubSettingsTitle').textContent, 'Overnight work');
  win.AppShell.open('/_hub/settings#rules'); await settle();
  assert.ok(doc.querySelector('#hubRules'));
  win.AppShell.open('/_hub/settings/polling?w=08%3A00'); await settle();
  assert.equal(doc.querySelector('#hubRules'), null);
  assert.equal(entries().length, count);
  win.AppShell.open('/shop/');
  assert.equal(doc.querySelector('#hubSettingsModal'), null);
  win.AppShell.open('/_hub/#nightly'); await settle();
  assert.equal(doc.querySelector('#hubSettingsModal').open, true);
  assert.equal(doc.querySelector('#hubSettingsTitle').textContent, 'Overnight work');
  assert.equal(entries().length, count);
});

test('legacy hub links open one modal, every dismissal closes it without asking, restoring focus, and it cleans up', async () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  page.win.document.getElementById = () => true;
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = page.win.HubSettings.markup();
  const data = { devices: [], blocked: [], on: { on: true }, idle: { on: true, sub: '' }, rules: [], reviewers: [], nightly: { at: '02:00', summary: '2:00am', title: 'Nightly time', sub: '', hint: 'checks', jobs: [], digest: { at: '09:00', title: 'Review digest time', sub: '' } }, closed: [], pause: { summary: 'Off', on: null, choices: [] }, awake: { summary: 'Off' }, linear: { title: 'Linear', sub: '', set: false }, slack: { title: 'Slack', sub: '', set: false }, reminders: { summary: '', note: '', empty: { title: '', sub: '' }, groups: [] } };
  page.win.fetch = async () => ({ ok: true, json: async () => structuredClone(data) });
  page.win.RulesEditor.mount = () => ({ set() {}, close() {} });
  const baseline = page.left();
  const view = page.win.HubSettings.create(root, '/_hub', { view: { hash: '#closed' } });
  view.mount();
  const settle = () => new Promise((r) => setImmediate(r));
  await settle();
  const modal = root.querySelector('#hubSettingsModal');
  assert.equal(modal.open, true);
  assert.equal(page.win.document.activeElement.id, 'hubSettingsTitle');
  for (const [hash, title] of [['#rules', 'Rules for every board'], ['#push', 'Devices'], ['#rules', 'Rules for every board'], ['#notifications', 'Devices'], ['#closed-boards', 'Closed boards']]) {
    page.win.location = new URL(`https://mac.ts.net/_hub/settings${hash}`);
    page.fire(vm.runInContext('window', page.win), 'hashchange');
    await settle();
    assert.equal(root.querySelector('#hubSettingsTitle').textContent, title);
    assert.equal(modal.open, true);
    assert.equal(root.querySelectorAll('details').length, 0);
  }
  page.win.BoardDialogs.confirm = async () => assert.fail('it asks nothing');
  const dismissers = [
    () => page.fire(modal, 'cancel'),
    () => page.fire(root, 'click', { target: modal, clientX: -1, clientY: -1 }),
    ...root.querySelectorAll('[data-settings-dismiss]').map((button) => () => page.fire(root, 'click', { target: button })),
  ];
  for (const dismiss of dismissers) {
    await view.B.openSettings({ hash: '#rules' });
    assert.equal(modal.open, true);
    dismiss(); await settle();
    assert.equal(modal.open, false);
  }
  assert.equal(page.win.document.activeElement, root.querySelector('#rules'));
  view.unmount();
  assert.deepEqual(page.left(), baseline);
});

// docs/adr/2026-11-05-0802-todo-has-no-queue.md
test("Todo has no Queued section: its cards show in the server's order, a bumped one first, each with Bump or Unbump in its \"…\" menu", async () => {
  const cards = [workCard('P1', { lane: 'progress', bumpable: true }), workCard('T2', { bumpable: true, bumpedAt: '2026-11-04T10:00:00.000Z', ready: true }), workCard('T1', { bumpable: true })];
  const b = boardOnDom({ board: boardOf(cards), threads: {} });
  await b.settle();
  assert.equal(b.root.querySelector('.lane-queue'), null);
  const todo = b.root.querySelector('details.lane[data-lane="todo"]');
  assert.deepEqual(todo.querySelectorAll('details.item').map((el) => el.dataset.key), ['w/T2', 'w/T1']);
  assert.deepEqual(['w/T2', 'w/T1'].map((key) => bumpItem(b, key).textContent), ['Unbump', 'Bump']);
  assert.equal(todo.querySelector('summary .count').textContent, '2');
});

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md
test('every lane lists its cards plainly, with no wave band, group header or Plan waves row, and a card blocked by another reads the blocked-by line', async () => {
  const cards = [workCard('A3'), workCard('A2', { blockedBy: [{ key: 'w/A9', ref: 'A9' }] }), workCard('A6', { ready: true, buildable: true }), workCard('A8', { lane: 'progress' }), workCard('A1', { lane: 'done' })];
  const b = boardOnDom({ board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const todo = () => b.root.querySelector('details.lane[data-lane="todo"] > .list');
  assert.deepEqual(todo().querySelectorAll('details.item').map((el) => el.dataset.key), ['w/A3', 'w/A2', 'w/A6']);
  assert.equal(b.root.querySelector('.wb, .wb-head, [data-band], button[data-plan], #waves'), null);
  assert.equal(b.root.querySelector('details.item[data-key="w/A2"] .card-blocked').textContent, 'blocked by A9');
  assert.doesNotMatch(b.root.querySelector('#lanes').textContent, /Wave|Plan waves|No wave/);
});

// docs/adr/2026-11-03-0223-each-lane-has-one-fixed-order.md
test("each lane shows its cards in the order they arrive, with no sort icon in its header, and each card's time line is when it came into its lane", async () => {
  const cards = [
    workCard('R1', { lane: 'review', laneSince: '2026-10-29T08:00:00.000Z', created: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-30T08:00:00.000Z' }),
    workCard('R2', { lane: 'review', laneSince: '2026-10-28T08:00:00.000Z', created: '2026-10-02T08:00:00.000Z' }),
    workCard('P1', { lane: 'progress', laneSince: '2026-10-27T08:00:00.000Z' }),
    { ...askCard('n1', 'todo'), isNew: true, ref: 'New', sortAt: '2026-10-30T08:00:00.000Z', ask: { eventId: 'n1', state: 'waiting', askedAt: '2026-10-30T08:00:00.000Z', text: 'Task n1', files: [], canEdit: true } },
    workCard('T3', { laneSince: '2026-10-21T08:00:00.000Z', created: '2026-10-21T08:00:00.000Z', updatedAt: '2026-10-28T08:00:00.000Z' }),
    workCard('T2', { laneSince: '2026-10-20T08:00:00.000Z', created: '2026-10-20T08:00:00.000Z', updatedAt: '2026-10-29T08:00:00.000Z' }),
    workCard('D1', { lane: 'done', laneSince: '2026-10-25T08:00:00.000Z', created: '2026-10-01T08:00:00.000Z' }),
    workCard('D2', { lane: 'done', laneSince: '2026-10-24T08:00:00.000Z', created: '2026-10-09T08:00:00.000Z' }),
  ];
  const b = boardOnDom({ board: boardOf(cards), threads: {} });
  await b.settle();
  const lane = (id) => b.root.querySelector(`#lanes details.lane[data-lane="${id}"]`);
  const order = (id) => lane(id).querySelectorAll('details.item').map((el) => el.dataset.key);
  const times = (id) => lane(id).querySelectorAll('details.item').map((el) => el.querySelector('summary .card-time time')?.getAttribute('datetime') ?? null);
  assert.deepEqual(['review', 'progress', 'todo', 'done'].map(order), [['w/R1', 'w/R2'], ['w/P1'], ['w/T3', 'w/T2'], ['w/D1', 'w/D2']], 'a New task sits in the New strip, not Todo');
  assert.deepEqual(['review', 'todo', 'done'].map(times), [
    ['2026-10-29T08:00:00.000Z', '2026-10-28T08:00:00.000Z'], ['2026-10-21T08:00:00.000Z', '2026-10-20T08:00:00.000Z'], ['2026-10-25T08:00:00.000Z', '2026-10-24T08:00:00.000Z'],
  ]);
  assert.equal(b.root.querySelector('.lane-sort, .lane-sort-menu, [data-lane-sort]'), null);
});

// docs/adr/2026-11-09-1430-answered-asks-fold-into-the-one-done-list.md
test('answered asks sit in the one Done list among the work cards by time, 10 shown, then a Show more that adds 10 and says how many are left', async () => {
  const day = (n) => `2026-10-${String(30 - n).padStart(2, '0')}T08:00:00.000Z`;
  const work = Array.from({ length: 12 }, (_, n) => workCard(`D${n}`, { lane: 'done', sortAt: day(2 * n) }));
  const asks = Array.from({ length: 11 }, (_, n) => ({ ...askCard(`a${n}`, 'done'), sortAt: day(2 * n + 1) }));
  const all = [...work, ...asks].sort((x, y) => y.sortAt.localeCompare(x.sortAt));
  const b = boardOnDom({ board: boardOf([...work, ...asks]), threads: {} });
  await b.settle();
  const lane = (id) => b.root.querySelector(`#lanes details.lane[data-lane="${id}"]`);
  const keys = (id) => lane(id).querySelectorAll('details.item').map((el) => el.dataset.key);
  const more = (id) => lane(id).querySelector('[data-lane-more]');
  assert.deepEqual(b.root.querySelectorAll('#lanes details.lane').map((el) => el.dataset.lane), ['review', 'progress', 'todo', 'done']);
  assert.equal(lane('done').querySelector('summary .lane-name').textContent, 'Done');
  assert.equal(lane('done').querySelector('summary .count').textContent, '23');
  assert.equal(lane('done').querySelector('details.fold'), null);
  assert.deepEqual(keys('done'), all.slice(0, 10).map((c) => c.key));
  assert.equal(more('done').textContent, 'Show more · 13 older tasks');
  assert.ok(more('done').classList.contains('thread-more'));
  b.page.fire(b.root, 'click', { target: more('done') });
  await b.settle();
  assert.deepEqual([keys('done').length, more('done').textContent], [20, 'Show more · 3 older tasks']);
  b.page.fire(b.root, 'click', { target: more('done') });
  await b.settle();
  assert.deepEqual([keys('done'), more('done')], [all.map((c) => c.key), null]);
});

test('a Done card the owner has open past the first 10 stays shown', async () => {
  const day = (n) => `2026-10-${String(30 - n).padStart(2, '0')}T08:00:00.000Z`;
  const work = Array.from({ length: 25 }, (_, n) => workCard(`D${n}`, { lane: 'done', sortAt: day(n) }));
  const b = boardOnDom({ open: ['w/D15'], board: boardOf(work), threads: {} });
  await b.settle();
  const lane = b.root.querySelector('#lanes details.lane[data-lane="done"]');
  assert.deepEqual([lane.querySelectorAll('details.item').length, lane.querySelector('details.item[data-key="w/D15"]').open], [16, true]);
});

// docs/adr/2026-12-21-0123-open-cards-live-only-in-the-page.md
test('a fresh load opens every task collapsed and forgets the stored open set, a link opens only its task, and a board switch and back keeps what was opened', async () => {
  const shop = boardOf([workCard('A1'), workCard('A2'), workCard('A3')]);
  const open = (s) => s.root().querySelectorAll('#lanes details.item').filter((el) => el.hasAttribute('open')).map((el) => el.dataset.key);
  const stored = () => [['site:shop:openItems', JSON.stringify(['w/A1'])], ['site:shop:lanes', JSON.stringify({ todo: true })]];
  const s = await twoBoards({ shop, stored: stored() });
  assert.deepEqual([open(s), s.win.localStorage.getItem('site:shop:openItems')], [[], null]);

  const linked = await twoBoards({ shop, path: '/shop/#selectedCard=w%2FA2', stored: stored() });
  assert.deepEqual(open(linked), ['w/A2']);
  await linked.toggle(linked.$('details.item[data-key="w/A3"]'), true);
  await linked.away();
  assert.deepEqual(open(linked), ['w/A2', 'w/A3']);
});

test("a finished wave's cards sit in Done's one newest-first list, and Done draws no fold", async () => {
  const cards = [['A', 'w', 3], ['B', 'w', 1], ['C', 'v', 2]].map(([id, file, n]) => workCard(id, { key: `${file}/${id}`, file, lane: 'done', sortAt: `2026-10-0${n}T08:00:00.000Z` }));
  const b = boardOnDom({ board: boardOf(cards), threads: {} });
  await b.settle();
  const done = b.root.querySelector('#lanes details.lane[data-lane="done"]');
  assert.equal(done.querySelector('details.fold'), null);
  assert.equal(done.querySelector('summary .count').textContent, '3');
  assert.deepEqual(done.querySelectorAll('details.item').map((el) => el.dataset.key), ['w/A', 'v/C', 'w/B']);
});

// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
test('Done preloads its next archive page once its shown cards come within one step of the cards held, so the tap that reaches it fetches nothing', async () => {
  const day = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
  const card = (n) => workCard(`D${n}`, { lane: 'done', sortAt: day(n) });
  const archive = Array.from({ length: 130 }, (_, n) => card(100 + n));
  const b = boardOnDom({ board: { ...boardOf(Array.from({ length: 100 }, (_, n) => card(n))), doneArchived: 130 } });
  const asked = [];
  b.server.done = (params) => {
    asked.push(params.get('before'));
    return { cards: archive.slice(0, 100), left: 30 };
  };
  await b.settle();
  const lane = () => b.root.querySelector('#lanes details.lane[data-lane="done"]');
  lane().open = true;
  b.page.fire(b.root, 'toggle', { target: lane() });
  const more = () => lane().querySelector('[data-lane-more]');
  const tap = async (n = 1) => { for (let i = 0; i < n; i++) { b.page.fire(b.root, 'click', { target: more() }); await b.settle(); } };
  await tap(8);
  assert.deepEqual([lane().querySelectorAll('details.item').length, asked], [90, [null]], 'at 90 shown of 100 held the next page is already fetched');
  assert.equal(more().hasAttribute('data-fetch'), false);
  await tap(2);
  assert.deepEqual([lane().querySelectorAll('details.item').length, more().textContent, asked.length], [110, 'Show more · 120 older tasks', 1]);
  b.view.unmount();
});

test('a closed Done does not preload, and a failed preload leaves the tap to fetch with its toast', async () => {
  const day = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
  const card = (n) => workCard(`D${n}`, { lane: 'done', sortAt: day(n) });
  const b = boardOnDom({ board: { ...boardOf(Array.from({ length: 100 }, (_, n) => card(n))), doneArchived: 130 } });
  let asked = 0;
  b.server.done = () => { asked++; return { cards: [], left: 0 }; };
  await b.settle();
  const lane = () => b.root.querySelector('#lanes details.lane[data-lane="done"]');
  const more = () => lane().querySelector('[data-lane-more]');
  for (let i = 0; i < 9; i++) { b.page.fire(b.root, 'click', { target: more() }); await b.settle(); }
  assert.deepEqual([lane().querySelectorAll('details.item').length, asked], [100, 0]);
  assert.equal(more().hasAttribute('data-fetch'), true);
  b.view.unmount();
});

test("the Done lane's Show more reads grey and bold, leaving the thread's Show more as it is", () => {
  const css = boardCss;
  assert.match(css, /\.thread-more\[data-lane-more\] \{[^}]*color: var\(--muted\)[^}]*font-weight: 700/);
});

test("a busy Show more has no underline and draws its spinner at the left, where its text starts", () => {
  const css = boardCss;
  assert.match(css, /\.thread-more\[aria-busy="true"\] \{[^}]*text-decoration: none/);
  assert.match(css, /\.thread-more\[aria-busy="true"\]::after \{[^}]*inset: 0 auto 0 12px/);
});

test('past the 100 Done cards the board carries, Show more fetches the next 100 from the archive, 10 shown per tap, and an archived card opens', async () => {
  const day = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
  const card = (n) => workCard(`D${n}`, { lane: 'done', sortAt: day(n) });
  const archive = Array.from({ length: 130 }, (_, n) => card(100 + n));
  const b = boardOnDom({ board: { ...boardOf(Array.from({ length: 100 }, (_, n) => card(n))), doneArchived: 130 }, threads: { 'w/D205': [{ ts: day(205), who: 'claude', text: 'Old news.' }] } });
  const asked = [];
  b.server.done = (params) => {
    asked.push(params.get('before'));
    const from = params.get('before') ? archive.findIndex((c) => `${c.sortAt}|${c.key}` === params.get('before')) + 1 : 0;
    const cards = archive.slice(from, from + 100);
    return { cards, left: archive.length - from - cards.length };
  };
  await b.settle();
  const lane = () => b.root.querySelector('#lanes details.lane[data-lane="done"]');
  const shown = () => lane().querySelectorAll('details.item').length;
  const more = () => lane().querySelector('[data-lane-more]');
  const tap = async (n = 1) => { for (let i = 0; i < n; i++) { b.page.fire(b.root, 'click', { target: more() }); await b.settle(); } };
  const seen = () => [shown(), more()?.textContent ?? null, lane().querySelector('summary .count').textContent];
  assert.deepEqual(seen(), [10, 'Show more · 220 older tasks', '230']);
  await tap(9);
  assert.deepEqual([...seen(), asked], [100, 'Show more · 130 older tasks', '230', []]);
  await tap();
  assert.deepEqual([...seen(), asked], [110, 'Show more · 120 older tasks', '230', [null]]);
  await tap(9);
  assert.deepEqual([...seen(), asked.length], [200, 'Show more · 30 older tasks', '230', 1]);
  await tap();
  assert.deepEqual([...seen(), asked], [210, 'Show more · 20 older tasks', '230', [null, `${day(199)}|w/D199`]]);
  await tap(2);
  assert.deepEqual(seen(), [230, null, '230']);
  const old = lane().querySelector('details.item[data-key="w/D205"]');
  old.open = true;
  b.page.fire(b.root, 'toggle', { target: old });
  await b.settle();
  assert.match(old.querySelector('.detail').innerHTML, /Old news\./);
  b.view.unmount();
});

test('a Done card that joins the archive after its pages loaded is reached by Show more, and the count reaches 0', async () => {
  const day = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
  const card = (n) => workCard(`D${n}`, { lane: 'done', sortAt: day(n) });
  const archive = Array.from({ length: 130 }, (_, n) => card(100 + n));
  const b = boardOnDom({ board: { ...boardOf(Array.from({ length: 100 }, (_, n) => card(n))), doneArchived: 130 }, threads: {} });
  b.server.done = (params) => {
    const before = params.get('before');
    const older = archive.filter((c) => !before || `${c.sortAt}|${c.key}` < before);
    const cards = older.slice(0, 100);
    return { cards, left: older.length - cards.length };
  };
  await b.settle();
  const lane = () => b.root.querySelector('#lanes details.lane[data-lane="done"]');
  const more = () => lane().querySelector('[data-lane-more]');
  const tap = async (n = 1) => { for (let i = 0; i < n; i++) { b.page.fire(b.root, 'click', { target: more() }); await b.settle(); } };
  await tap(11);
  // D99 leaves the board's newest 100 for the archive, newer than every card the pages hold.
  archive.unshift(card(99));
  await b.change({ board: { ...boardOf(Array.from({ length: 99 }, (_, n) => card(n))), doneArchived: 131 } });
  while (more()) await tap();
  assert.deepEqual([lane().querySelectorAll('details.item').length, more(), lane().querySelector('summary .count').textContent], [230, null, '230']);
  assert.ok(lane().querySelector('details.item[data-key="w/D99"]'));
  // A second card joins after the walk ran once: no card shows twice, and the count reaches 0 again.
  archive.unshift(card(98));
  await b.change({ board: { ...boardOf(Array.from({ length: 98 }, (_, n) => card(n))), doneArchived: 132 } });
  while (more()) await tap();
  const keys = [...lane().querySelectorAll('details.item')].map((i) => i.dataset.key);
  assert.deepEqual([keys.length, new Set(keys).size, more(), lane().querySelector('summary .count').textContent], [230, 230, null, '230']);
  assert.ok(lane().querySelector('details.item[data-key="w/D98"]'));
  b.view.unmount();
});

test('a slim Done card draws as the whole card does, closed and open', async () => {
  const t = (m) => `2026-11-04T0${m}:00:00.000Z`;
  const built = buildBoard({
    files: [{ slug: 'w', agents: { A1: { main: { kind: 'claude', started: t(1), done: t(2) } } }, itemFile: { title: 'W', repo: 'o/r', items: [
      { id: 'A1', title: 'Merged', lane: 'done', lane_at: t(3), closed_at: t(3), prs: [{ number: 7, merged_at: t(3) }], branch: 'a1', plan: 'a1.md', manual_steps: ['Restart the hub'], parent: 'A2', related: ['A3'] },
      { id: 'A2', title: 'Parent', lane: 'done', lane_at: t(4), closed_at: t(4), notes: 'Why' },
      { id: 'A3', title: 'Dropped', lane: 'done', lane_at: t(5), closed_at: t(5) },
      { id: 'A4', title: 'Open', lane: 'todo', deps: ['A2'] },
    ] } }],
    prs: { 'o/r#7': { state: 'MERGED', mergedAt: t(3), title: 'Merged', checks: { state: 'pass' }, reviews: {} } },
    owner: { items: [{ id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'a', label: 'A' }], resolved: 'Answered', resolved_at: t(2) }] },
    threads: { 'w/A1': [{ ts: t(2), who: 'love', text: 'Ship it' }], 'w/A2': [{ ts: t(4), who: 'claude', text: 'Done.' }] }, events: [],
  });
  const done = built.items.filter((i) => i.lane === 'done');
  assert.equal(done.length, 3);
  const draw = async (items) => {
    const b = boardOnDom({ open: done.map((i) => i.key), seen: { 'w/A1': t(0) }, board: { ...built, ...boardOf(items), waveBands: built.waveBands }, threads: {} });
    await b.settle();
    const html = b.root.querySelector('#lanes details.lane[data-lane="done"]').innerHTML;
    b.view.unmount();
    return html;
  };
  const whole = await draw(built.items);
  assert.match(whole, /Restart the hub/);
  assert.equal(await draw(built.items.map((i) => (i.lane === 'done' ? slimDone(i) : i))), whole);
});

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
test('Board Settings holds every automatic job in one collapsed Overrides group, with no Auto section', () => {
  const page = fakePage(memoryStorage().localStorage);
  const html = page.win.AppViews.settings.markup({}, { siteTitle: 'Orch' });
  assert.match(html, /<details class="overrides" id="overrides"><summary><h2>Overrides<span class="count" id="overridesCount"><\/span><\/h2><\/summary>/);
  assert.doesNotMatch(html, /<h2>(Auto|Builds|Todo)<\/h2>/);
  assert.doesNotMatch(html, /type="checkbox" class="toggle" id="autoMerge"/);
});

// docs/adr/2026-11-03-1921-board-settings-grant-a-boards-session-permissions.md
test("Board Settings' Permissions switches sit below Auto, switch at the tap and pulse until the server has it, and note no denied command", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const html = page.win.AppViews.settings.markup({}, { siteTitle: 'Orch' });
  assert.ok(html.indexOf('<h2>Auto</h2>') < html.indexOf('<h2>Permissions</h2>') && html.indexOf('<h2>Permissions</h2>') < html.indexOf('<h2>Reviewers</h2>'));
  const rules = { approvePr: 'Bash(gh pr review *)', runRelease: 'Bash(.kickflip/release *)', draftPr: 'Bash(gh pr create --draft *)' };
  const names = { approvePr: 'Approve PRs', runRelease: 'Run release script', draftPr: 'Open draft PRs' };
  const state = { approvePr: false, runRelease: true, draftPr: false };
  let unavailable = null;
  let answer = null;
  const posts = [];
  const view = () => ({ file: '/r/.claude/settings.local.json', permissions: Object.keys(rules).map((id) => ({ id, name: names[id], allows: `Allows ${id}.`, rule: rules[id], on: state[id], unavailable: id === 'runRelease' ? unavailable : null })) });
  const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 400, text: async () => JSON.stringify(body), json: async () => body });
  page.win.fetch = async (url, opts = {}) => {
    if (!url.endsWith('/api/permissions')) return reply({});
    if (opts.method !== 'POST') return reply(view());
    posts.push(JSON.parse(opts.body));
    return new Promise((resolve) => { answer = (ok = true) => { if (ok) state[posts.at(-1).id] = posts.at(-1).on; resolve(ok ? reply(view()) : reply({ error: 'Cannot save' }, false)); }; });
  };
  const { Element } = miniDom(page.Target, page.win.document);
  const refusals = refusalsOn(page, Element);
  const mount = async () => {
    const root = page.win.document.body.appendChild(new Element('div'));
    root.innerHTML = html;
    const v = page.win.AppViews.settings.create(root, '/orch', {});
    v.mount();
    await tick(); await tick();
    return { root, v };
  };
  const { root, v } = await mount();
  const toggle = (id) => root.querySelector(`#perm-${id}`);
  assert.deepEqual(Object.keys(rules).map((id) => [toggle(id).checked, toggle(id).disabled]), [[false, false], [true, false], [false, false]]);
  const rows = [...root.querySelectorAll('#permissions label.who')];
  assert.deepEqual(rows.map((r) => r.querySelector('span span').textContent), Object.values(names));
  assert.match(rows[1].innerHTML, /Writes <code>Bash\(\.kickflip\/release \*\)<\/code>/);
  // docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md: a denial shows on its card, never under a switch.
  assert.doesNotMatch(root.querySelector('#permissions').innerHTML, /refused/i);
  assert.equal(root.querySelector('#permissionsNotOwner'), null);

  const change = (id) => page.fire(root.querySelector('#permissions'), 'change', { target: toggle(id) });
  toggle('approvePr').checked = true;
  change('approvePr');
  await tick();
  assert.deepEqual(posts, [{ id: 'approvePr', on: true }]);
  assert.deepEqual([toggle('approvePr').checked, toggle('approvePr').disabled, changing(toggle('approvePr'))], [true, false, 'saving']);
  answer();
  await tick(); await tick();
  assert.deepEqual([toggle('approvePr').checked, toggle('approvePr').disabled, changing(toggle('approvePr'))], [true, false, null]);
  assert.match(root.querySelector('#perm-approvePrStatus').textContent, /^Saved\./);

  toggle('runRelease').checked = false;
  change('runRelease');
  await tick();
  answer(false);
  await tick(); await tick();
  assert.deepEqual([toggle('runRelease').checked, toggle('runRelease').disabled], [true, false]);
  assert.deepEqual(refusals(), ['Not saved: Cannot save']);
  v.unmount();

  // docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md: a repo with no .kickflip/release.
  unavailable = 'No .kickflip/release in this repo';
  const on = await mount();
  assert.equal(on.root.querySelector('#perm-runRelease').disabled, false, 'a switch that is on can still be turned off');
  assert.match(on.root.querySelectorAll('#permissions label.who')[1].innerHTML, /No \.kickflip\/release in this repo\. Allows runRelease\./);
  on.v.unmount();
});

// docs/adr/2026-11-04-2345-a-builders-log-and-notes-open-in-a-sheet.md
// The page's history as a browser keeps it, from the entry start: a push adds an entry over the one shown, and the
// page's own back() (each a ['back'] in moves, as a push is ['push', state, url]) goes one down. land() is the browser
// landing a back the page asked for, its popstate; ownerBack() is the owner's Back, one entry down with its popstate.
function stackHistory(page, start, moves = []) {
  const history = {
    entries: [start], at: 0,
    get state() { return this.entries[this.at]; },
    pushState(state, _, url) { moves.push(['push', state, url]); this.entries.splice(this.at + 1, Infinity, state); this.at++; },
    replaceState(state) { this.entries[this.at] = state; },
    back() { moves.push(['back']); this.at--; },
  };
  page.win.history = history;
  const land = () => page.fire(vm.runInContext('window', page.win), 'popstate', { state: history.state });
  return { history, moves, land, ownerBack: () => { history.at--; land(); } };
}

// A card with a running script, whose Live output links its log, and a run whose notes log the page reads.
function readerOnDom(logText,{ width = 390, topics = null, notes } = {}) {
  const launch = { ts: '2026-10-30T09:00:00.000Z', who: 'claude', kind: 'agent', run: 'r1', agent: 'Claude Sonnet agent', text: 'Claude Sonnet agent started', finished: false, running: true };
  const script = { ts: '2026-10-30T09:01:00.000Z', who: 'claude', text: 'Run this.', script: { id: 's1', state: 'running', host: 'mac', user: 'love', body: 'npm test', sha: 'x', log: 'builder-A1-1.log' } };
  const card = workCard('A1', { lane: 'progress', hasNotes: true });
  const b = boardOnDom({ open: ['w/A1'], width, board: topics ? { ...questionsBoard(topics, []), items: [card] } : boardOf([card]), threads: { 'w/A1': [launch, script] }, notes });
  const log = { text: logText };
  // What GET /api/run answers for the run: its notes, its activity and whether its log has expired.
  const runNotes = { markdown: '# Run notes\n\n- Read the code\n', activity: [], gone: false, report: null };
  const moves = [];
  const { land, ownerBack } = stackHistory(b.page, { idx: 3 }, moves);
  const boardFetch = b.page.win.fetch;
  b.page.win.fetch = async (url, opts) => {
    const u = new URL(url, 'https://mac.ts.net/');
    if (u.pathname.endsWith('/api/log')) { b.gets.push(`${u.pathname}?${u.searchParams}`); return { ok: true, status: 200, json: async () => ({ text: log.text, truncated: false, size: log.text.length }) }; }
    if (u.pathname.endsWith('/api/run')) {
      b.gets.push(`${u.pathname}?${u.searchParams}`);
      const before = u.searchParams.get('before');
      if (before) return { ok: true, status: 200, json: async () => runNotes.earlier(before) };
      return { ok: true, status: 200, json: async () => ({ ...(runNotes.report ? { report: runNotes.report } : {}), notes: runNotes.markdown, activity: runNotes.activity, more: runNotes.more, activityGone: runNotes.gone }) };
    }
    if (u.pathname.endsWith('/api/notes') && !u.searchParams.has('all')) { b.gets.push(`${u.pathname}?${u.searchParams}`); return { ok: true, status: 200, text: async () => JSON.stringify({ key: 'w/A1', ref: 'A1', title: 'Work A1', markdown: '# The plan\n\nBuild it, then see [the prototype](prototype-reader.html).' }) }; }
    return boardFetch(url, opts);
  };
  const tap = (el) => b.page.fire(b.root, 'click', { target: el, button: 0 });
  const sheet = () => b.root.querySelector('#readerSheet');
  // The card's thread as the board's sync brings it changed.
  const threadIs = (msgs) => { b.view.B.state.threadCache.set('w/A1', msgs); b.view.B.repaintThread('w/A1'); };
  // What the logs gained since where the page's copy ends: runNotes.activity is the run's every step and at how many of
  // them the page has, of which a read brings the newest 200.
  b.server.logs = ({ runs, scripts }) => ({ builds: [], scripts: scripts.map(([, line]) => outputFrom(log.text, line)), runs: runs.map(([, , at]) => {
    const known = { logs: 1, live: !runNotes.over };
    if (runNotes.gone) return { gone: true, ...known };
    const gained = runNotes.activity.slice(at ?? 0);
    return { at: runNotes.activity.length, steps: gained.slice(-200), whole: at === null || gained.length > 200, ...known };
  }) });
  // The board's sync brings the run, with whether it has a log, and a read of the logs what they gained.
  const brings = async () => {
    b.view.B.state.kept.runs.set('w/A1', { r1: { notes: runNotes.markdown, told: [], logs: runNotes.activity ? 1 : 0, live: !runNotes.over } });
    b.view.B.redraws.runs(['w/A1']);
    await b.view.B.askLogs();
    await b.settle();
  };
  return { ...b, log, runNotes, launch, script, threadIs, brings, moves, land, ownerBack, tap, sheet, inSheet: (sel) => sheet().querySelector(sel) };
}
test('on desktop the reader sheet opens non-modal over the right pane: a click on the left pane leaves it open, and its ✕ and Escape close it; a phone keeps the modal sheet', async () => {
  const r = readerOnDom('plain log text');
  await r.settle();
  const link = r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]');
  r.page.win.innerWidth = 1200;
  r.tap(link);
  await r.settle();
  assert.deepEqual([r.sheet().open, r.sheet().modal], [true, false], 'wide: dialog.show(), no backdrop');
  r.page.fire(r.page.win, 'click', { target: r.root });
  assert.equal(r.sheet().open, true, 'a click outside the sheet does not close it');
  r.page.fire(r.page.win.document, 'keydown', { key: 'Escape' });
  r.page.runTimers();
  assert.equal(r.sheet().open, false, 'Escape closes it');
  r.tap(link);
  await r.settle();
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="close"]') });
  r.page.runTimers();
  assert.equal(r.sheet().open, false, 'its ✕ closes it');
  r.page.win.innerWidth = 600;
  r.tap(link);
  await r.settle();
  assert.deepEqual([r.sheet().open, r.sheet().modal], [true, true], 'narrow: modal as before');
});

// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md
test("a denial opened in a run's notes stays open as a running run's notes redraw", async () => {
  const r = readerOnDom('');
  await r.settle();
  r.threadIs([r.launch, { ts: '2026-10-30T09:02:00.000Z', who: 'claude', kind: 'status', run: 'r1', fault: true, tone: 'red', text: 'Auto mode denied action', detail: 'git status\n\nUndermining Oversight' }, r.script]);
  r.tap(r.root.querySelector('[data-thread="w/A1"] a.run-notes'));
  await r.settle();
  const fold = () => r.inSheet('.reader-run details.fault-detail');
  assert.equal(fold().open, false, 'closed until tapped');
  fold().setAttribute('open', '');
  r.runNotes.markdown += '- Wrote the test\n';
  await r.brings();
  assert.match(r.inSheet('.reader-md').textContent, /Wrote the test/, 'the sheet redrew');
  assert.equal(fold().open, true);
  r.view.unmount();
});

// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
test("a run's notes link opens its notes in the reader sheet: its notes log, then its own lines, following the end while it runs with a dot right of the title; scrolled up it stays and a pill counts the new lines, whose tap returns to the end; a Source toggle; and once it ends a closing line and no more reads", async () => {
  const r = readerOnDom('');
  await r.settle();
  await r.brings();
  const link = r.root.querySelector('[data-thread="w/A1"] a.run-notes');
  assert.equal(link.getAttribute('href'), 'notes.html?run=r1');
  assert.equal(link.textContent, 'notes');
  assert.equal(r.root.querySelector('[data-thread="w/A1"] a[href^="log.html"]').textContent, 'Live output', 'only the script links a log');
  assert.equal(r.tap(link).defaultPrevented, true, 'the link opens the sheet in place of the notes page');
  await r.settle();
  assert.equal(r.sheet().open, true);
  assert.deepEqual(JSON.parse(JSON.stringify(r.moves)), [], 'the sheet makes no history entry');
  assert.deepEqual(r.gets.filter((g) => /api\/run\b/.test(g)), [], 'it draws the run from the page’s copy');
  assert.deepEqual([...r.inSheet('.reader-tools').querySelectorAll('[data-view]')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Notes', 'true'], ['Activity', 'false']], 'a run with notes opens on Notes');
  assert.deepEqual([r.inSheet('#readerTitle').textContent, r.inSheet('.reader-ref').textContent], ['notes', 'Claude Sonnet agent notes']);
  assert.equal(r.inSheet('.reader-md h1').textContent, 'Run notes');
  assert.match(r.inSheet('.reader-run').textContent, /Claude Sonnet agent started/, "the run's own lines follow its notes");
  assert.equal(r.inSheet('.reader-live').hidden, false, 'the dot pulses while the run works');
  assert.equal(r.inSheet('.reader-end'), null);
  assert.equal(r.inSheet('.reader-new').hidden, true);

  // Read at the end, the notes follow what comes.
  const body = r.inSheet('.reader-body');
  Object.assign(body, { scrollHeight: 1000, clientHeight: 500, scrollTop: 500 });
  r.runNotes.markdown += '- Wrote the test\n';
  await r.brings();
  assert.match(r.inSheet('.reader-md').textContent, /Wrote the test/);
  assert.equal(body.scrollTop, body.scrollHeight);

  // Scrolled up, the sheet stays put and counts each new line, a status line of the run's as one.
  body.scrollTop = 0;
  r.page.fire(body, 'scroll', { target: body });
  r.runNotes.markdown += '- Ran it\n\n## Next\n';
  r.threadIs([r.launch, { ts: '2026-10-30T09:02:00.000Z', who: 'claude', kind: 'status', run: 'r1', agent: 'Claude Sonnet agent', text: 'Testing' }, r.script]);
  await r.brings();
  assert.deepEqual([body.scrollTop, r.inSheet('.reader-new').hidden, r.inSheet('.reader-new').textContent], [0, false, '↓ 3 new lines']);
  assert.match(r.inSheet('.reader-run').textContent, /Testing/);
  assert.doesNotMatch(r.root.querySelector('[data-thread="w/A1"] .msgs').textContent, /Testing/, 'the status line is not in the thread');
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('.reader-new') });
  assert.deepEqual([body.scrollTop, r.inSheet('.reader-new').hidden], [1000, true], 'the pill returns to the end and follows again');

  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="source"]') });
  assert.equal(r.inSheet('[data-reader="source"]').getAttribute('aria-pressed'), 'true');
  assert.equal(r.inSheet('.reader-raw').textContent, r.runNotes.markdown, 'Source shows the notes as written');
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="source"]') });
  assert.equal(r.inSheet('.reader-raw'), null);

  // The run's end closes its notes, and they are read no more.
  const ended = { ...r.launch, running: false };
  r.threadIs([ended, { ...ended, ts: '2026-10-30T09:03:00.000Z', text: 'Claude Sonnet agent finished', finished: true }, r.script]);
  r.runNotes.over = true;
  await r.brings();
  assert.equal(r.inSheet('.reader-end').textContent, 'Run finished · notes are complete');
  assert.equal(r.inSheet('.reader-live').hidden, true, 'the dot stops');
  const gets = r.gets.length;
  r.page.runTimers(3000);
  await r.settle();
  assert.equal(r.gets.length, gets, 'an ended run is read no more');

  r.page.fire(r.sheet(), 'cancel', { target: r.sheet() });
  r.page.runTimers();
  assert.deepEqual([r.sheet().open, r.moves], [false, []], 'Escape closes it, spending no history entry');
  r.view.unmount();
});

// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
test("at 390px and 1280px a reader's report opens from its line in the board's sheet, at its top, with the run's Notes and Activity beside it", async () => {
  for (const width of [390, 1280]) {
    const r = readerOnDom('', { width });
    r.runNotes.report = '# The lock is dropped\n\n1. **High** two lands interleave.\n';
    await r.settle();
    const agent = 'Claude Opus reader';
    const started = { ...r.launch, agent, text: `${agent} started`, planner: true, running: false };
    const line = { ts: '2026-10-30T09:02:00.000Z', who: 'Reader', kind: 'report', run: 'r1', text: `${agent}'s report`, link: 'notes.html?run=r1&report=1' };
    r.threadIs([started, line, { ...started, ts: '2026-10-30T09:03:00.000Z', text: `${agent} finished`, finished: true, waiting: true }]);
    const link = r.root.querySelector('[data-thread="w/A1"] .msg.report a');
    assert.equal(link.textContent, `${agent}'s report →`, String(width));
    Object.assign(r.inSheet('.reader-body'), { scrollHeight: 1000, clientHeight: 500, scrollTop: 500 });
    assert.equal(r.tap(link).defaultPrevented, true, 'the line opens the sheet in place of a page');
    await r.settle();
    assert.deepEqual([r.sheet().open, r.sheet().modal], [true, width === 390], String(width));
    assert.deepEqual([...r.inSheet('.reader-tools').querySelectorAll('[data-view]')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Report', 'true'], ['Notes', 'false'], ['Activity', 'false']]);
    assert.deepEqual([r.inSheet('#readerTitle').textContent, r.inSheet('.reader-md h1').textContent, r.inSheet('.reader-body').scrollTop], ['report', 'The lock is dropped', 0]);
    r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-view="notes"]') });
    assert.equal(r.inSheet('.reader-md h1').textContent, 'Run notes');
    r.view.unmount();
  }
});

// [A device keeps the visuals and pictures of active tasks](../docs/adr/2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md)
test("a report opens from its thread line with the board out of reach, its Notes and Activity say Loading until the board answers, and a newer report takes its place then", async () => {
  const r = readerOnDom('');
  await r.settle();
  const agent = 'Claude Opus reader';
  const started = { ...r.launch, agent, text: `${agent} started`, planner: true, running: false };
  const line = { ts: '2026-10-30T09:02:00.000Z', who: 'Reader', kind: 'report', run: 'r1', text: `${agent}'s report`, link: 'notes.html?run=r1&report=1', report: '# The lock is dropped' };
  r.threadIs([started, line, { ...started, ts: '2026-10-30T09:03:00.000Z', text: `${agent} finished`, finished: true, waiting: true }]);
  const { fetch } = r.page.win;
  const failing = (answer) => { r.page.win.fetch = /** @type {any} */ (async (url, opts) => (String(url).includes('api/run') ? answer() : /** @type {any} */ (fetch)(url, opts))); };
  failing(() => { throw new TypeError('Failed to fetch'); });
  r.tap(r.root.querySelector('[data-thread="w/A1"] .msg.report .link.report a, [data-thread="w/A1"] .link.report a'));
  await r.settle();
  const heading = () => r.inSheet('.reader-md h1')?.textContent;
  assert.equal(heading(), 'The lock is dropped');
  failing(() => ({ ok: false, status: 503, json: async () => ({ error: 'The board is down.' }) }));
  r.page.runTimers(3000);
  await r.settle();
  assert.equal(heading(), 'The lock is dropped', "the hub's word that the board is down leaves it");
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-view="notes"]') });
  assert.equal(r.inSheet('.reader-body').textContent, 'Loading…');
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-view="report"]') });
  r.runNotes.report = '# Both locks are dropped';
  r.page.win.fetch = fetch;
  r.page.runTimers(3000);
  await r.settle();
  assert.equal(heading(), 'Both locks are dropped');
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-view="notes"]') });
  assert.equal(heading(), 'Run notes');
  r.view.unmount();
});

// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
test("stop on a running agent's row asks first, then sends that run's stop; a run the board can't stop has none", async () => {
  const run = (id, more) => ({ ts: '2026-10-30T09:00:00.000Z', who: 'claude', kind: 'agent', run: id, agent: 'Claude Opus reader', text: 'Claude Opus reader started', finished: false, running: true, planner: true, stops: { what: 'planner', id, name: 'reader' }, ...more });
  const b = boardOnDom({ open: ['w/A1'], board: boardOf([workCard('A1', { lane: 'progress' })]), threads: { 'w/A1': [run('r1'), run('r2', { agent: '/tdd', skill: 'tdd', text: '/tdd started', stops: { what: 'skill', id: 'r2', name: '/tdd' } }), run('r3', { agent: 'Claude Opus agent', stops: undefined, planner: false })] } });
  await b.settle();
  const stops = () => [...b.root.querySelectorAll('[data-thread="w/A1"] button[data-agent-stop]')];
  assert.deepEqual(stops().map((s) => s.dataset.agentStop), ['r1', 'r2']);
  const tap = async (i) => { b.page.fire(b.root, 'click', { target: stops()[i] }); await b.settle(); };
  await tap(0);
  assert.deepEqual([b.confirms, b.sent], [['Stop this reader? It ends where it is, and posts nothing more.'], []], 'nothing is sent until it is agreed');
  assert.deepEqual([b.confirmCards[0].ok, b.confirmCards[0].danger], ['Stop', true]);
  b.answers.confirm = true;
  await tap(1);
  assert.equal(b.confirms[1], 'Stop /tdd? It ends where it is, and posts nothing more.');
  assert.deepEqual(sentNoIds(b), [['agent-stop', { key: 'w/A1', id: 'r2' }]]);
  b.view.unmount();
});

// docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md
test("a run with no notes yet opens on Activity: its latest steps, each tool call with its argument and each text, following live; Notes says it has none, with its lines", async () => {
  const r = readerOnDom('');
  r.runNotes.markdown = null;
  r.runNotes.activity = [{ at: '2026-10-30T09:00:10.000Z', text: 'Reading the notes first.' }, { at: '2026-10-30T09:00:20.000Z', tool: 'Bash', arg: 'npm test <all>' }];
  await r.settle();
  await r.brings();
  r.tap(r.root.querySelector('[data-thread="w/A1"] a.run-notes'));
  await r.settle();
  const views = () => [...r.inSheet('.reader-tools').querySelectorAll('[data-view]')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
  assert.deepEqual(views(), [['Notes', 'false'], ['Activity', 'true']]);
  assert.equal(r.inSheet('[data-reader="source"]'), null, 'Activity has no Source');
  assert.equal(r.inSheet('.reader-ref').textContent, 'Claude Sonnet agent activity');
  assert.deepEqual([...r.inSheet('.reader-activity').querySelectorAll('.act-step')].map((s) => s.textContent), ['Reading the notes first.', 'Bash npm test <all>']);
  assert.equal(r.inSheet('.reader-live').hidden, false);

  const body = r.inSheet('.reader-body');
  Object.assign(body, { scrollHeight: 1000, clientHeight: 500, scrollTop: 500 });
  r.runNotes.activity = [...r.runNotes.activity, { at: '2026-10-30T09:00:30.000Z', tool: 'Read', arg: '/wt/a.mjs' }];
  await r.brings();
  assert.match([...r.inSheet('.reader-activity').querySelectorAll('.act-step')].at(-1).textContent, /Read \/wt\/a\.mjs/, 'a new step follows at the bottom');
  assert.equal(body.scrollTop, body.scrollHeight);

  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-view="notes"]') });
  assert.deepEqual(views(), [['Notes', 'true'], ['Activity', 'false']]);
  assert.equal(r.inSheet('.reader-ref').textContent, 'Claude Sonnet agent notes');
  assert.equal(r.inSheet('.reader-empty').textContent, 'Nothing in its notes yet.');
  assert.match(r.inSheet('.reader-run').textContent, /Claude Sonnet agent started/);
  r.runNotes.markdown = '# Run notes\n';
  await r.brings();
  assert.equal(r.inSheet('.reader-md h1').textContent, 'Run notes');
  r.view.unmount();
});

// docs/adr/2026-12-25-1400-activity-loads-earlier-steps-as-the-owner-scrolls-up.md
test("a run's Activity loads its earlier steps as the reader nears its top, the lines read staying put, down to the first, and keeps them as newer steps come", async () => {
  const r = readerOnDom('');
  const steps = (from, to) => Array.from({ length: to - from }, (_, n) => ({ id: `0:${from + n}:0`, at: null, text: `step ${from + n}` }));
  Object.assign(r.runNotes, { markdown: null, activity: steps(0, 600) });
  // The page of 200 before a step, as GET /api/run?before answers it.
  r.runNotes.earlier = (before) => {
    const to = Number(before.split(':')[1]);
    const from = Math.max(0, to - 200);
    return { activity: steps(from, to), more: from > 0 };
  };
  await r.settle();
  await r.brings();
  r.tap(r.root.querySelector('[data-thread="w/A1"] a.run-notes'));
  await r.settle();
  const body = r.inSheet('.reader-body');
  const rows = () => [...r.inSheet('.reader-activity').querySelectorAll('.act-step')].map((s) => s.textContent);
  const range = (from, to) => steps(from, to).map((s) => s.text);
  const earlierReads = () => r.gets.filter((g) => g.includes('before=')).length;
  // Each row 10px tall in a 500px view.
  Object.defineProperty(body, 'scrollHeight', { get: () => body.querySelectorAll('.act-step').length * 10 });
  Object.assign(body, { clientHeight: 500, scrollTop: 1500 });
  r.page.fire(body, 'scroll', { target: body });
  await r.settle();
  assert.deepEqual([rows(), earlierReads()], [range(400, 600), 0], 'it opens at its newest, reading no earlier step');

  body.scrollTop = 100;
  r.page.fire(body, 'scroll', { target: body });
  await r.settle();
  assert.deepEqual(rows(), range(200, 600));
  assert.equal(body.scrollTop, 2100, 'the line read is where it was');
  assert.equal(r.inSheet('.reader-new').hidden, true, 'earlier steps are no new lines');
  assert.equal(earlierReads(), 1);

  // The run goes on: what was loaded stays.
  r.runNotes.activity = steps(0, 610);
  await r.brings();
  assert.deepEqual(rows(), range(200, 610));
  assert.equal(body.scrollTop, 2100);
  assert.equal(r.inSheet('.reader-new').textContent, '↓ 10 new lines');

  // More came than one read brings: the steps between are read, so none is missing.
  r.runNotes.activity = steps(0, 1100);
  await r.brings();
  assert.deepEqual(rows(), range(100, 1100));

  body.scrollTop = 0;
  r.page.fire(body, 'scroll', { target: body });
  await r.settle();
  assert.deepEqual(rows(), range(0, 1100));
  const reads = earlierReads();
  body.scrollTop = 0;
  r.page.fire(body, 'scroll', { target: body });
  await r.settle();
  assert.equal(earlierReads(), reads, 'at the first step there is nothing more to read');
  r.view.unmount();
});

test("a run's Activity narrowed to a lane with too few steps to fill the view reads earlier ones until it does or has them all", async () => {
  const r = readerOnDom('');
  Object.assign(r.runNotes, { markdown: null, activity: [{ id: '0:2:0', at: null, text: 'newest' }], more: true });
  r.runNotes.earlier = (before) => (before === '0:2:0' ? { activity: [{ id: '0:1:0', at: null, text: 'middle' }], more: true } : { activity: [{ id: '0:0:0', at: null, text: 'first' }], more: false });
  await r.settle();
  r.tap(r.root.querySelector('[data-thread="w/A1"] a.run-notes'));
  await r.settle();
  const body = r.inSheet('.reader-body');
  Object.assign(body, { scrollHeight: 100, clientHeight: 500, scrollTop: 0 });
  r.page.fire(body, 'scroll', { target: body });
  await r.settle();
  assert.deepEqual([...r.inSheet('.reader-activity').querySelectorAll('.act-step')].map((s) => s.textContent), ['first', 'middle', 'newest']);
  r.view.unmount();
});

test("a run's Activity says when its log has expired or the run keeps none", async () => {
  for (const [run, words] of /** @type {[object, string][]} */ ([
    [{ gone: true }, 'Its activity log has expired: run logs are kept 7 days.'],
    [{ activity: null }, 'This run keeps no activity log.'],
    [{ activity: [] }, 'No steps yet.'],
  ])) {
    const r = readerOnDom('');
    Object.assign(r.runNotes, { markdown: null, ...run });
    await r.settle();
    await r.brings();
    r.tap(r.root.querySelector('[data-thread="w/A1"] a.run-notes'));
    await r.settle();
    assert.equal(r.inSheet('.reader-empty').textContent, words);
    r.view.unmount();
  }
});

test("a script's output log opens in the sheet as its text, read again while it shows, following its end and pausing scrolled up", async () => {
  const r = readerOnDom('one\n');
  await r.settle();
  r.tap(r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]'));
  await r.settle();
  assert.deepEqual([r.inSheet('#readerTitle').textContent, r.inSheet('.reader-ref').textContent, r.inSheet('.reader-text').textContent], ['log', 'builder-A1-1.log', 'one\n']);
  assert.equal(r.inSheet('[data-reader="source"]'), null, 'a log has no Source');
  const body = r.inSheet('.reader-body');
  Object.assign(body, { scrollHeight: 1000, clientHeight: 500, scrollTop: 0 });
  r.page.fire(body, 'scroll', { target: body });
  r.log.text += 'two\nthree\n';
  await r.grew();
  assert.deepEqual([r.inSheet('.reader-text').textContent, body.scrollTop, r.inSheet('.reader-new').textContent], ['one\ntwo\nthree\n', 0, '↓ 2 new lines']);
  r.view.unmount();
});

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The host goes out of reach: every request fails, and the board's next load says so. → the way back
const goOffline = async (r) => {
  const online = r.page.win.fetch;
  r.page.win.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await r.change({});
  assert.equal(r.view.B.state.link, 'offline');
  return async () => { r.page.win.fetch = online; await r.view.B.loadBoard(); await r.settle(); await r.settle(); };
};

test("offline, a running run's Activity shows as of its last read and says when, one never read says it comes once online, and back online it asks for only what it missed", async () => {
  const step = (n) => ({ id: `0:${n}:0`, at: null, text: `step ${n}` });
  for (const copy of [true, false]) {
    const r = readerOnDom('');
    Object.assign(r.runNotes, { markdown: null, activity: [step(0), step(1)] });
    await r.settle();
    // Without a copy, the board came and the host went before the logs were read.
    if (copy) await r.brings(); else r.view.B.state.kept.runs.set('w/A1', { r1: { notes: null, told: [], logs: 1, live: true } });
    const back = await goOffline(r);
    r.tap(r.root.querySelector('[data-thread="w/A1"] a.run-notes'));
    await r.settle();
    const lines = () => [...r.inSheet('.reader-body').querySelectorAll('p.muted, .act-step')].map((el) => el.textContent);
    if (!copy) r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-view="activity"]') });
    if (copy) { assert.match(lines()[0], /^As of /); assert.deepEqual(lines().slice(1), ['step 0', 'step 1']); }
    else assert.deepEqual(lines(), ['The activity will show once you’re back online.']);

    r.runNotes.activity.push(step(2));
    const asks = [];
    const { logs } = r.server;
    r.server.logs = (held) => { asks.push(...held.runs); return logs(held); };
    await back();
    await r.brings();
    assert.deepEqual(asks, [['w/A1', 'r1', copy ? 2 : null]]);
    assert.deepEqual(lines(), ['step 0', 'step 1', 'step 2']);
    r.view.unmount();
  }
});

test("offline, a script's output and a build's show as last read, and one never read says it comes once online", async () => {
  for (const copy of [true, false]) {
    const r = readerOnDom('one\n');
    if (!copy) r.server.logs = null;
    await r.settle();
    const back = await goOffline(r);
    r.tap(r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]'));
    await r.settle();
    const text = () => r.inSheet('.reader-body').textContent;
    if (copy) assert.match(text(), /^As of .*one\n$/s); else assert.equal(text(), 'The output will show once you’re back online.');
    if (copy) { await back(); assert.equal(text(), 'one\n'); }
    r.view.unmount();

    const b = await buildBoardOn('web', { state: 'running', since: 's1' });
    if (copy) await b.read(); else { b.view.B.state.kept.outputs.clear(); }
    await goOffline(b);
    await b.tap(b.root, '[data-build-open]');
    const body = () => b.sheet.querySelector('.reader-body').textContent;
    if (copy) { assert.match(body(), /^As of /); assert.equal(buildText(b.sheet), 'npm ci'); } else assert.equal(body(), 'The output will show once you’re back online.');
    b.view.unmount();
  }
});

test("offline, a task's resolved questions open from the page's copy with no request, and with no copy a toast says they come once online", async () => {
  /** @type {any} */
  const base = questionsBoard([], []);
  base.ownerTopics = [{ id: 'item:w/A1', card: 'w/A1', title: 'Topic', state: 'resolved', questions: ['qa'], open: 0, answered: 0, resolved: 1 }];
  const board = { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 0, answered: 0, resolved: 1, state: 'resolved' } })] };
  const resolved = openQuestion('qa', 'item:w/A1', { state: 'resolved', answers: [{ ts: '2026-11-14T11:00:00.000Z', choice: 'A', note: 'note qa', files: [] }] });
  for (const copy of [true, false]) {
    /** @type {any} */
    const s = sheetOnDom({ board });
    const toasts = [];
    s.view.B.toast = (text) => toasts.push(text);
    await s.settle();
    if (copy) s.view.B.state.kept.resolved.set('w/A1', [resolved]);
    await goOffline(s);
    s.page.fire(s.root, 'click', { target: s.root.querySelector('button.button[data-questions="item:w/A1"]'), button: 0 });
    await s.settle();
    assert.deepEqual(s.sheet().querySelectorAll('.qs-row').map((r) => r.dataset.qsRow), copy ? ['qa'] : []);
    assert.deepEqual(toasts, copy ? [] : ['The answers will show once you’re back online.']);
    s.view.unmount();
  }
});

test("offline, the skill menu lists the skills this device last read, and with none read it says so by its error", async () => {
  const idb = memoryIndexedDB();
  /** @type {any} */
  const b = boardOnDom({ board: boardOf([workCard('A1')]), threads: {}, device: { onPage: (win) => { win.indexedDB = idb; } } });
  b.server.skills = { skills: ['research'], descriptions: { research: 'Reads.' } };
  await b.settle();
  const online = b.page.win.fetch;
  b.page.win.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(b.view.B.describedSkills());
  b.page.win.fetch = online;
  await b.view.B.describedSkills();
  await drain(() => idb.pages?.size === 1, 'the skills are saved');
  b.page.win.fetch = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(JSON.parse(JSON.stringify(await b.view.B.describedSkills())), { skills: ['research'], descriptions: { research: 'Reads.' } });
  b.view.unmount();
});

test("offline, an archived task opened here before opens on its thread as of then, one never opened says it comes once online, and back online the live thread takes the copy's place", async () => {
  const idb = memoryIndexedDB();
  const old = workCard('D9', { lane: 'done', sortAt: '2026-11-01T10:00:00.000Z' });
  const threads = { 'w/D9': [{ ts: '2026-11-01T10:00:00.000Z', who: 'claude', text: 'Old news.' }] };
  const open = async () => {
    /** @type {any} */
    const b = boardOnDom({ board: { ...boardOf([workCard('A1')]), doneArchived: 2 }, threads: structuredClone(threads), device: { onPage: (win) => { win.indexedDB = idb; } } });
    b.server.done = (params) => ({ cards: params.get('key') === old.key ? [old] : [], left: 0 });
    b.toasts = [];
    b.view.B.toast = (text) => b.toasts.push(text);
    await b.settle();
    return b;
  };
  const detail = (b) => b.root.querySelector('details.item[data-key="w/D9"] .detail')?.textContent;
  const first = await open();
  first.view.B.focusCard('w/D9');
  await drain(() => /Old news/.test(detail(first) ?? ''), 'the thread is read from the host');
  assert.doesNotMatch(detail(first), /As of/);
  await drain(() => [...(idb.pages?.keys() ?? [])].some((k) => k.endsWith('opened')), 'and kept');
  first.view.unmount();

  const b = await open();
  const back = await goOffline(b);
  b.view.B.focusCard('w/D8');
  await drain(() => b.toasts.length, 'a task never opened here says so');
  assert.deepEqual(b.toasts, ['That task will show once you’re back online.']);
  b.view.B.focusCard('w/D9');
  await drain(() => /Old news/.test(detail(b) ?? ''), 'the copy shows');
  assert.match(detail(b), /As of /);
  b.server.threads['w/D9'].push({ ts: '2026-11-01T11:00:00.000Z', who: 'claude', text: 'Newer news.' });
  await back();
  await drain(() => /Newer news/.test(detail(b)), 'the live thread takes its place');
  assert.doesNotMatch(detail(b), /As of/);
  b.view.unmount();
});

test('a board keeps the threads of the last 20 archived tasks opened, the oldest dropped, and none of another shape', async () => {
  /** @type {any} */
  const { win } = fakePage(memoryStorage().localStorage);
  win.indexedDB = memoryIndexedDB();
  const { save, read } = win.BoardUI.openedThreads;
  const key = 'https://mac.ts.net/shop/';
  for (let n = 0; n < 21; n++) await save(key, '1', { key: `w/${n}` }, [{ text: `line ${n}` }]);
  assert.equal(await read(key, '1', 'w/0'), null);
  assert.equal((await read(key, '1', 'w/1')).msgs[0].text, 'line 1');
  assert.equal((await read(key, '1', 'w/20')).msgs[0].text, 'line 20');
  await save(key, '1', { key: 'w/1' }, [{ text: 'again' }]);
  await save(key, '1', { key: 'w/21' }, []);
  assert.deepEqual([(await read(key, '1', 'w/1')).msgs[0].text, await read(key, '1', 'w/2')], ['again', null], 'one opened again counts as new');
  assert.equal(await read(key, '2', 'w/20'), null);
});

test("offline, Done shows every task the page holds and one line for the rest in Show more's place, and so does a search for its matches, which come once back online", async () => {
  const archive = [workCard('Z1', { ref: 'T-901', title: 'Old search', lane: 'done', sortAt: '2026-10-01T10:00:00.000Z' })];
  const held = Array.from({ length: 12 }, (_, n) => workCard(`D${n}`, { ref: `T-${600 + n}`, title: `Landed ${n}`, lane: 'done', sortAt: '2026-10-20T10:00:00.000Z' }));
  /** @type {any} */
  const b = searchOnDom({ board: { ...boardOf(held), doneArchived: 30 } });
  b.server.done = () => ({ cards: archive, left: 0 });
  await b.settle();
  const back = await goOffline(b);
  const done = () => b.lane('done');
  const away = () => done().querySelectorAll('.lane-away').map((el) => el.textContent);
  assert.deepEqual([done().querySelectorAll('details.item').length, away(), done().querySelector('[data-lane-more]')], [12, ['30 older tasks will show once you’re back online.'], null]);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#searchOpen') });
  await b.type('old search');
  b.page.runTimers(250);
  await b.settle();
  assert.deepEqual([done().hasAttribute('open'), away()], [true, ['Matches among older tasks will show once you’re back online.']]);
  await back();
  b.page.runTimers(250);
  await b.settle();
  assert.deepEqual([away(), done().querySelectorAll('details.item').map((el) => el.dataset.key)], [[], ['w/Z1']]);
  b.view.unmount();
});

test("offline, New board's repos and the branch sheet's branches say they come once online, and come by themselves once the host answers", async () => {
  /** @type {any} */
  const page = repoPage();
  const { win, doc } = page;
  let down = true;
  win.fetch = async (url) => {
    if (down) throw new TypeError('Failed to fetch');
    return repoResponse(url === '/_hub/repos' ? { signedIn: true, repos: repoList } : { defaultBranch: 'main', branches: ['main', 'develop'] });
  };
  win.BoardDialogs.repoSheet({ save: async () => {} });
  await tick();
  const repos = doc.getElementById('newBoardSheet');
  assert.match(repos.textContent, /Your repos will show once you’re back online\./);
  assert.doesNotMatch(repos.textContent, /Failed to fetch|Loading/);
  win.BoardDialogs.branchSheet({ repo: { github: 'owner/project', branch: 'develop' }, site: '/orch', save: async () => {} });
  await tick();
  const branches = doc.getElementById('branchSheet');
  assert.match(branches.textContent, /The branches will show once you’re back online\./);
  down = false;
  page.runTimers(4000);
  await tick();
  assert.ok(repos.querySelector('[data-repo="owner/project"]'));
  assert.deepEqual(branches.querySelectorAll('option').map((o) => o.getAttribute('value')), ['main', 'develop']);
  assert.doesNotMatch(repos.textContent + branches.textContent, /back online/);
});

test('a notes sheet whose own fetch answers after the sync brought its notes keeps the synced ones', async () => {
  /** @type {any} */
  const r = readerOnDom('');
  const fetchAll = r.page.win.fetch;
  let late = null;
  r.page.win.fetch = async (url, opts) => {
    if (String(url).includes('/api/notes?item=')) await new Promise((resolve) => { late = resolve; });
    return fetchAll(url, opts);
  };
  await r.settle();
  r.view.B.state.notesCache.delete('w/A1');
  r.view.B.focusNotes('w/A1');
  await drain(() => late, 'the sheet asks for its notes');
  r.view.B.state.notesCache.set('w/A1', '# Synced');
  r.view.B.redraws.notes(['w/A1']);
  late();
  await r.settle();
  assert.equal(r.inSheet('.reader-md').textContent.trim(), 'Synced');
  r.view.unmount();
});

test('a log that grew is read with no board load, one read at a time', async () => {
  const r = readerOnDom('one\n');
  await r.settle();
  const loads = () => r.gets.filter((p) => p.endsWith('/api/board')).length;
  const before = loads();
  let reads = 0;
  const { logs } = r.server;
  r.server.logs = (held) => { reads++; return logs(held); };
  r.log.text += 'two\n';
  await Promise.all([r.grew(), r.grew(), r.grew()]);
  assert.deepEqual([loads(), reads], [before, 2], 'the words that came during a read make one more');
  assert.equal(r.view.B.state.kept.outputs.get('w/A1').scripts['builder-A1-1.log'].text, 'one\ntwo\n');
  r.view.unmount();
});

// docs/adr/2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md
test("a question link tapped in the reader, in a card's notes or a page it frames, opens the questions sheet stacked on the reader; closing it returns to the reader as it was", async () => {
  for (const width of [390, 1280]) {
    const r = readerOnDom('plain log text', { width, topics: [openQuestion('q1', 'item:w/A1')], notes: { 'w/A1': '# The plan\n\nSee [the question](/board-a/questions.html#q1).' } });
    await drain(() => r.view.B.state.notesCache.size === 1, "the card's notes load");
    const shown = [];
    r.page.win.AppShell = { open: (href) => { shown.push(href); return true; } };
    const questions = r.root.querySelector('#questionsSheet');
    const top = (sheet) => r.page.win.BoardUI.isTopSheet(sheet);
    r.tap(r.root.querySelector('a[href="notes.html?item=w%2FA1"]'));
    await r.settle();
    const notes = r.inSheet('.reader-md');
    const link = r.inSheet('.reader-md a');
    assert.equal(link.getAttribute('href'), '/board-a/questions.html#q1');
    assert.equal(r.page.fire(r.sheet(), 'click', { target: link, button: 0 }).defaultPrevented, true);
    r.page.runTimers();
    assert.deepEqual([r.sheet().open, questions.open, top(questions), r.inSheet('.reader-md'), shown], [true, true, true, notes, []], `${width}: the questions sheet stacks on the notes, which stay as they were`);
    assert.deepEqual(questions.querySelectorAll('section.q').map((q) => q.dataset.q), ['q1']);
    assert.deepEqual(r.moves, [], 'neither layer makes a history entry');
    r.page.fire(questions, 'click', { target: questions.querySelector('[data-qs="close"]') });
    r.page.runTimers();
    assert.deepEqual([questions.open, r.sheet().open, top(r.sheet()), r.inSheet('.reader-md')], [false, true, true, notes], 'its ✕ closes the questions sheet, back on the notes');

    // A question linked from a page the reader frames stacks the same way, and its ✕ returns to the page.
    r.view.B.openPage('https://mac.ts.net/board-a/visuals/A1/flow.html');
    const frame = r.inSheet('iframe.reader-frame');
    const doc = Object.assign(new r.page.Target(), { title: 'Flow' });
    frame.contentWindow = { document: doc, location: { href: 'https://mac.ts.net/board-a/visuals/A1/flow.html', pathname: '/board-a/visuals/A1/flow.html', search: '', hash: '' } };
    r.page.fire(frame, 'load');
    r.page.fire(doc, 'click', { button: 0, target: { closest: (sel) => (sel === 'a[href]' ? { href: 'https://mac.ts.net/board-a/questions.html#q1', target: '', hasAttribute: () => false } : null) } });
    assert.deepEqual([questions.open, top(questions), r.inSheet('iframe.reader-frame'), shown], [true, true, frame, []]);
    r.page.fire(questions, 'click', { target: questions.querySelector('[data-qs="close"]') });
    r.page.runTimers();
    assert.deepEqual([questions.open, r.sheet().open, top(r.sheet()), r.inSheet('iframe.reader-frame')], [false, true, true, frame], 'its ✕ returns to the visual');
    r.view.unmount();
  }
});

// docs/adr/2026-12-25-0241-sheets-stack-and-only-a-sheet-replaces-one-that-opened-by-itself.md
test("a log or a question opened from the board stacks over the owner's notes, a view already in the reader comes to its top, and the owner's view replaces notes a card opened", async () => {
  for (const width of [390, 1280]) {
    const r = readerOnDom('plain log text', { width, topics: [openQuestion('q1', 'item:w/A1')], notes: { 'w/A1': '# The plan\n\nBuild it.' } });
    await drain(() => r.view.B.state.notesCache.size === 1, "the card's notes load");
    const questions = r.root.querySelector('#questionsSheet');
    const BoardUI = r.page.win.BoardUI;
    r.tap(r.root.querySelector('a[href="notes.html?item=w%2FA1"]'));
    await r.settle();
    r.tap(r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]'));
    await r.settle();
    const bodies = () => r.sheet().querySelectorAll('.reader-body').length;
    const close = async (el, button) => { r.page.fire(el, 'click', { target: el.querySelector(button) }); r.page.runTimers(); await r.settle(); };
    assert.deepEqual([r.inSheet('#readerTitle').textContent, bodies()], ['log', 2], `${width}: the log opened over the notes`);

    // The notes again: they come to the top, with no second copy.
    r.tap(r.root.querySelector('a[href="notes.html?item=w%2FA1"]'));
    await r.settle();
    assert.deepEqual([r.sheet().querySelector('.reader-ref').textContent.endsWith(' notes'), bodies()], [true, 2], `${width}: the notes moved above the log`);
    await close(r.sheet(), '[data-reader="close"]');
    assert.deepEqual([r.inSheet('#readerTitle').textContent, bodies(), r.sheet().open], ['log', 1, true], `${width}: its ✕ shows the log`);

    r.view.B.focusQuestion('q1');
    assert.deepEqual([questions.open, BoardUI.isTopSheet(questions), r.sheet().open], [true, true, true], `${width}: the question stacked on the reader`);
    await close(questions, '[data-qs="close"]');
    assert.deepEqual([questions.open, BoardUI.isTopSheet(r.sheet())], [false, true]);
    await close(r.sheet(), '[data-reader="close"]');
    assert.equal(r.sheet().open, false);

    // Notes a card opened by itself give way to what the owner opens.
    r.view.B.followCardNotes('w/A1');
    await r.settle();
    r.tap(r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]'));
    await r.settle();
    assert.deepEqual([r.inSheet('#readerTitle').textContent, bodies(), BoardUI.anchored()], ['log', 1, true], `${width}: the log took the auto notes' place, with no page beneath`);
    r.view.unmount();
  }
});

// docs/adr/2026-12-30-1758-a-frame-shows-once-its-page-has-loaded.md
test("a card page's frame is unseen until its page loads, one of another origin included, and stays seen; a kept prototype's isn't shown by the blank page it starts on", async () => {
  const r = readerOnDom('');
  await r.settle();
  const unseen = (frame) => frame.getAttribute('data-loading') !== null;
  const blank = (frame, href) => { frame.contentWindow = { document: Object.assign(new r.page.Target(), { title: '' }), location: { href } }; r.page.fire(frame, 'load'); };

  r.view.B.openPage('https://mac.ts.net/board-a/visuals/A1/flow.html');
  const visual = r.inSheet('iframe.reader-frame');
  assert.equal(unseen(visual), true);
  visual.contentWindow = { get location() { throw new Error('a cross-origin frame'); } };
  r.page.fire(visual, 'load');
  assert.equal(unseen(visual), false);

  r.view.B.state.kept.prototypes = new Map([['A1', { reader: { title: 'Reader', options: [], files: {} } }]]);
  r.view.B.openPage('https://mac.ts.net/board-a/prototype-reader.html');
  const kept = [...r.sheet().querySelectorAll('iframe.reader-frame')].find((f) => f !== visual);
  assert.equal(kept.getAttribute('src'), null, 'it takes its page from this device');
  blank(kept, 'about:blank');
  assert.equal(unseen(kept), true);
  blank(kept, 'about:srcdoc');
  assert.equal(unseen(kept), false);
  r.view.unmount();
});

// docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md
test("a visual in its opaque origin gives the reader its title and its link taps by message; another frame's, or a link that isn't the web's, does nothing", async () => {
  const r = readerOnDom('', { topics: [openQuestion('q1', 'item:w/A1')] });
  await r.settle();
  const shown = [];
  r.page.win.AppShell = { open: (href) => { shown.push(href); return true; } };
  const questions = r.root.querySelector('#questionsSheet');
  r.view.B.openPage('https://mac.ts.net/board-a/visuals/A1/flow.html');
  const frame = r.inSheet('iframe.reader-frame');
  frame.contentWindow = { get location() { throw new Error('a cross-origin frame'); } };
  r.page.fire(frame, 'load');
  // The page's scripts see the context's global, not win itself (node:vm).
  const global = vm.runInContext('globalThis', r.page.win);
  const send = (data, source = frame.contentWindow) => r.page.fire(global, 'message', { source, data });
  send({ kickflip: 'page', title: 'Flow' }, {});
  assert.equal(r.inSheet('.reader-ref').textContent, 'A1');
  send({ kickflip: 'page', title: 'Flow' });
  assert.equal(r.inSheet('.reader-ref').textContent, 'A1 · Flow');
  send({ kickflip: 'page-link', href: 'javascript:alert(1)' });
  send({ kickflip: 'page-link', href: 'https://mac.ts.net/board-a/questions.html#q1' }, {});
  assert.deepEqual([questions.open, frame.getAttribute('src'), shown], [false, 'https://mac.ts.net/board-a/visuals/A1/flow.html', []]);
  send({ kickflip: 'page-link', href: 'https://example.com/docs' });
  assert.equal(frame.src, 'https://example.com/docs', 'a page off the board opens in the frame, as the tap would have');
  send({ kickflip: 'page-link', href: 'https://mac.ts.net/board-a/questions.html#q1' });
  assert.deepEqual([questions.open, shown], [true, []], 'a question of the board stacks its sheet on the reader');
  r.view.unmount();
});

// docs/adr/2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md
test("a visual or a log linked in the reader opens over the page it shows, making no history entry; ✕ or Escape shows the page beneath as it was, the last closes the sheet; and a page opened from a questions sheet stacked on the reader goes back under it", async () => {
  for (const width of [390, 1280]) {
    const visual = 'https://mac.ts.net/board-a/visuals/A1/flow.html';
    const r = readerOnDom('plain log text', { width, topics: [openQuestion('q1', 'item:w/A1')], notes: { 'w/A1': '# The plan\n\nSee [the flow](/board-a/visuals/A1/flow.html), [the run](/board-a/log.html?file=builder-A1-1.log) and [the question](/board-a/questions.html#q1).' } });
    await drain(() => r.view.B.state.notesCache.size === 1, "the card's notes load");
    r.page.win.AppShell = { open: () => assert.fail('nothing leaves the board') };
    const questions = r.root.querySelector('#questionsSheet');
    const top = (sheet) => r.page.win.BoardUI.isTopSheet(sheet);
    const linkTo = (href) => [...r.sheet().querySelectorAll('.reader-md a')].find((a) => a.getAttribute('href') === href);
    const head = () => r.inSheet('#readerTitle').textContent;
    const shownBody = () => r.sheet().querySelectorAll('.reader-body').find((el) => !el.hidden);
    r.tap(r.root.querySelector('a[href="notes.html?item=w%2FA1"]'));
    await r.settle();
    const notesBody = shownBody();
    notesBody.scrollTop = 120;

    r.page.fire(r.sheet(), 'click', { target: linkTo('/board-a/visuals/A1/flow.html'), button: 0 });
    assert.deepEqual([r.sheet().open, head(), r.inSheet('iframe.reader-frame')?.getAttribute('src'), notesBody.hidden], [true, 'visual', visual, true], `${width}: the visual opens over the notes, kept hidden`);
    r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="close"]') });
    assert.deepEqual([r.sheet().open, head(), shownBody(), notesBody.scrollTop, r.inSheet('iframe.reader-frame')], [true, 'notes', notesBody, 120, null], "its ✕ shows the notes again where they were");
    assert.deepEqual(r.moves, [], 'the visual makes no history entry');

    r.page.fire(r.sheet(), 'click', { target: linkTo('/board-a/log.html?file=builder-A1-1.log'), button: 0 });
    await r.settle();
    assert.deepEqual([head(), notesBody.hidden], ['log', true], 'a log linked in the notes opens over them');
    if (width < 900) r.page.fire(r.sheet(), 'cancel', { cancelable: true });
    else r.page.fire(r.page.win.document, 'keydown', { key: 'Escape' });
    assert.deepEqual([r.sheet().open, head(), shownBody(), r.sheet().querySelectorAll('.reader-body').length], [true, 'notes', notesBody, 1], 'Escape shows the notes again');

    // Notes, then the question stacked on them, then a page the questions sheet opens: the reader comes on top with it,
    // and its ✕ puts the reader back under the questions sheet, on the notes.
    r.page.fire(r.sheet(), 'click', { target: linkTo('/board-a/questions.html#q1'), button: 0 });
    assert.deepEqual([questions.open, top(questions)], [true, true]);
    r.view.B.openPage(visual);
    assert.deepEqual([top(r.sheet()), questions.open, head()], [true, true, 'visual'], 'a page from the questions sheet opens on top');
    r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="close"]') });
    assert.deepEqual([top(questions), r.sheet().open, head(), shownBody(), notesBody.scrollTop], [true, true, 'notes', notesBody, 120], 'its ✕ returns to the questions sheet, the notes under it as they were');
    r.view.B.openPage(visual);
    r.page.fire(r.sheet(), 'reader-leave', { detail: 'https://mac.ts.net/board-a/questions.html#q1' });
    assert.deepEqual([top(questions), r.sheet().open, head(), shownBody()], [true, true, 'notes', notesBody], 'Choose this closes only its page, back on the question');
    r.page.fire(questions, 'click', { target: questions.querySelector('[data-qs="close"]') });
    r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="close"]') });
    r.page.runTimers();
    assert.deepEqual([r.sheet().open, questions.open, r.moves], [false, false, []], 'the last ✕ closes the sheet, with no history entry made');
    r.view.unmount();
  }
});

// docs/adr/2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md
test("a card's notes in the sheet open at their top, follow their end once read there, and scrolled up count the lines the sync brings; the dot pulses while one of the card's runs works; Source shows them as written", async () => {
  const r = readerOnDom('', { notes: { 'w/A1': '# The plan\n\n- One\n' } });
  await drain(() => r.view.B.state.notesCache.size === 1, "the card's notes load");
  r.tap(r.root.querySelector('a[href="notes.html?item=w%2FA1"]'));
  await r.settle();
  assert.equal(r.inSheet('.reader-live').hidden, false, "the card's run works");
  const body = r.inSheet('.reader-body');
  assert.equal(body.scrollTop, 0);
  Object.assign(body, { scrollHeight: 1000, clientHeight: 500, scrollTop: 100 });
  r.page.fire(body, 'scroll', { target: body });
  r.view.B.takePatch({ notes: { 'w/A1': '# The plan\n\n- One\n- Two\n' } });
  assert.deepEqual([body.scrollTop, r.inSheet('.reader-new').textContent, r.inSheet('.reader-new').hidden], [100, '↓ 1 new line', false]);
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('.reader-new') });
  assert.deepEqual([body.scrollTop, r.inSheet('.reader-new').hidden], [1000, true]);
  r.view.B.takePatch({ notes: { 'w/A1': '# The plan\n\n- One\n- Two\n- Three\n' } });
  assert.deepEqual([body.scrollTop, r.inSheet('.reader-new').hidden], [1000, true], 'read at the end, they follow');
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="source"]') });
  assert.equal(r.inSheet('.reader-raw').textContent, '# The plan\n\n- One\n- Two\n- Three\n');
  const ended = { ...r.launch, running: false };
  r.threadIs([{ ...ended, notes: undefined }, { ...ended, ts: '2026-10-30T09:03:00.000Z', finished: true }, r.script]);
  r.view.B.refreshNotes();
  assert.equal(r.inSheet('.reader-live').hidden, true, 'no run of the card works any more');
  r.view.unmount();
});

test("a card's Notes open, rendered, in the same sheet, and a link in them closes it first", async () => {
  const r = readerOnDom('');
  await r.settle();
  const notes = r.root.querySelector('a[href="notes.html?item=w%2FA1"]');
  assert.equal(r.tap(notes).defaultPrevented, true);
  await r.settle();
  assert.equal(r.sheet().open, true);
  assert.ok(r.gets.includes('/board-a/api/notes?item=w%2FA1'));
  assert.deepEqual([r.inSheet('#readerTitle').textContent, r.inSheet('.reader-ref').textContent], ['notes', 'A1 notes']);
  assert.equal(r.inSheet('.reader-md h1').textContent, 'The plan');
  assert.deepEqual([r.inSheet('.reader-new').hidden, r.inSheet('[data-reader="source"]').getAttribute('aria-pressed')], [true, 'false'], 'nothing new came, and Source is off');
  const tapped = r.page.fire(r.sheet(), 'click', { target: r.inSheet('.reader-md p') });
  assert.equal(r.sheet().open, true, 'a tap in the sheet keeps it open');
  assert.equal(tapped.defaultPrevented, false);

  const shown = [];
  r.page.win.AppShell = { open: (href) => { shown.push(href); return true; } };
  const link = r.inSheet('.reader-md a');
  assert.equal(link.getAttribute('href'), 'prototype-reader.html');
  assert.equal(r.page.fire(r.sheet(), 'click', { target: link, button: 0 }).defaultPrevented, true);
  r.page.runTimers();
  assert.deepEqual([r.sheet().open, r.moves, shown], [false, [], ['https://mac.ts.net/prototype-reader.html']], 'the sheet closes, making no history entry, and the link opens through the shell');
  r.view.unmount();
});

// docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md
test("a card's notes the board's sync carried open in the sheet at once with no request, and a patch that changes them redraws the open sheet", async () => {
  const card = workCard('A1', { lane: 'progress', hasNotes: true });
  const v1 = { ...boardOf([card]), version: 'v1' };
  const v2 = { ...v1, generatedAt: '2026-10-30T10:00:01.000Z', version: 'v2' };
  const b = boardOnDom({ open: ['w/A1'], board: v1, threads: { 'w/A1': [] }, notes: { 'w/A1': '# Synced\n\nFirst.' } });
  b.server.held = { v1 };
  b.server.heldNotes = { v1: { 'w/A1': '# Synced\n\nFirst.' } };
  b.page.win.history = { state: { idx: 3 }, pushState(state) { this.state = state; }, replaceState() {}, back() {} };
  await drain(() => b.view.B.state.notesCache.size === 1, 'the whole board loads every card\'s notes');
  const notesGets = () => b.gets.filter((p) => p.endsWith('/api/notes') || p.endsWith('/api/sync')).length;
  await b.view.B.synced;
  assert.equal(notesGets(), 2, "the open cards' answer and the Done cards'");
  const sheet = b.root.querySelector('#readerSheet');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('a[href="notes.html?item=w%2FA1"]'), button: 0 });
  assert.equal(sheet.open, true);
  assert.deepEqual([sheet.querySelector('.reader-ref').textContent, sheet.querySelector('.reader-md h1')?.textContent], ['A1 notes', 'Synced'], 'drawn in the same tick as the tap');
  await b.change({ board: v2, notes: { 'w/A1': '# Synced\n\nFirst.\n\n## Build notes' } });
  assert.deepEqual([b.patched, b.view.B.state.board.version], [['v1'], 'v2']);
  assert.equal(sheet.querySelector('.reader-md h2')?.textContent, 'Build notes');
  assert.equal(notesGets(), 2, 'the patch carried the notes; nothing asked for them');
  const shown = sheet.querySelector('.reader-md');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('a[href="notes.html?item=w%2FA1"]'), button: 0 });
  assert.equal(sheet.querySelector('.reader-md'), shown, 'the notes already shown, opened again, stay in place');
  b.page.fire(sheet, 'click', { target: sheet.querySelector('[data-reader="close"]'), button: 0 });
  assert.deepEqual([sheet.open, sheet.classList.contains('closing')], [true, true], 'closing plays the entry backwards');
  b.page.runTimers();
  assert.deepEqual([sheet.open, sheet.classList.contains('closing')], [false, false], 'then the sheet shuts');
  b.view.unmount();
});

test("the reader sheet wraps long lines in monospace and never scrolls sideways", () => {
  const css = boardCss;
  assert.match(css, /\.reader-body \{[^}]*overflow-x: hidden/);
  assert.match(css, /\.reader-raw, \.reader-text \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;[^}]*ui-monospace/);
  assert.doesNotMatch(css, /85dvh/);
});

// docs/adr/2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md: a page keeps its unsent taps, so
// one made before the two buttons went still draws.
test('a New task still waiting with a Review or Research from before reads as sending, with no request words', async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send });
  await b.settle();
  for (const request of ['reviewer', 'research']) b.view.B.enqueue(undefined, { kind: 'ask', text: request, fields: { request } });
  await b.settle();
  assert.deepEqual(askOut(b), [['reviewer', 'sending…'], ['research', 'sending…']]);
  b.view.unmount();
});

// docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
// docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md
test("Prototype, Grill and Visual show their line at once, each button disabled while its own request sends; the board's line takes its place, and a failed one goes again in place under its send id, its button disabled until it is through", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/A1'], board: boardOf([workCard('A1')]), threads: { 'w/A1': [] }, send: sends.send, confirm: true });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/A1"]');
  const button = (sel) => form().querySelector(sel);
  const tap = async (sel, text = '') => { form().querySelector('textarea').value = text; b.page.fire(b.root, 'click', { target: button(sel) }); await b.settle(); };
  await tap('button[data-proto]');
  const PENDING = [true, false, null];
  assert.deepEqual([waitState(button('button[data-proto]')), waitState(button('button[data-grill]')), threadLines(b, 'w/A1')], [PENDING, IDLE, ['Prototype requested']]);
  await tap('button[data-grill]', 'Ask about the colours');
  await tap('button[data-visual]');
  assert.deepEqual([waitState(button('button[data-grill]')), waitState(button('button[data-visual]')), threadLines(b, 'w/A1')],
    [PENDING, PENDING, ['Prototype requested', 'Ask about the colours (Grill requested · sending…)', 'Visual requested']]);
  assert.equal(b.sent.length, 1, 'one at a time, in order');
  b.server.threads['w/A1'] = [{ ts: '2026-10-30T10:00:00.000Z', who: 'love', via: 'site', kind: 'prototype-request', text: 'Prototype requested', request: true, command: 'prototype', eventId: 'e1', reply: null, state: 'waiting' }];
  sends.answer();
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/A1'), ['Prototype requested · waiting…', 'Ask about the colours (Grill requested · sending…)', 'Visual requested']);
  assert.deepEqual(waitState(button('button[data-proto]')), IDLE, 'the board has the prototype request');
  sends.answer(false);
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/A1'), ['Prototype requested · waiting…', 'Ask about the colours (Grill requested · retrying…)', 'Visual requested']);
  assert.deepEqual([waitState(button('button[data-grill]')), waitState(button('button[data-visual]'))], [PENDING, PENDING]);
  assert.equal(b.root.querySelector('.toast'), null);
  assert.equal(b.sent.length, 2, 'the Visual waits for the failed Grill');
  const grillId = b.sent[1][1].sendId;
  await retried(b);
  assert.deepEqual([b.sent.at(-1)[0], b.sent.at(-1)[1].sendId], ['grill-more', grillId]);
  sends.refuse(REFUSED);
  await b.settle();
  assert.deepEqual(waitState(button('button[data-grill]')), IDLE, 'a refusal frees it');
  assert.deepEqual(sentNoIds(b).map(([kind]) => kind), ['prototype-request', 'grill-more', 'grill-more', 'visual-request'], 'and lets the Visual go');
  b.view.unmount();
});

// docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md
// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
test("a reply box's Block, after its sheet, and Unblock, Done and Reopen, after their confirm, show their line at once, its icon pulsing, their button disabled and their card where it will be, end plain once the board has them, and a failed one retries in place", async () => {
  const cards = [
    workCard('P1', { lane: 'progress', holdable: true }),
    workCard('H1', { lane: 'progress', holdable: true, ownerBlock: { until: null }, blocked: true }),
    workCard('R1', { lane: 'review' }),
    workCard('D1', { lane: 'done' }),
  ];
  const sends = heldSends();
  const b = boardOnDom({ open: cards.map((c) => c.key), board: { ...boardOf(cards), holdChoices: HOLD_CHOICES }, threads: Object.fromEntries(cards.map((c) => [c.key, []])), send: sends.send, confirm: true });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const second = (key) => form(key).querySelector('[data-confirm]');
  const tap = async (key) => { b.page.fire(b.root, 'submit', { target: form(key), submitter: second(key) }); await b.settle(); };
  await tap('w/P1');
  b.page.fire(b.root.querySelector('#holdSheet'), 'click', { target: b.root.querySelector('#holdSheet [data-hold-for]') });
  await b.settle();
  for (const key of ['w/H1', 'w/R1', 'w/D1']) await tap(key);
  assert.deepEqual(['w/R1', 'w/D1'].map((key) => laneOfCard(b, key)), ['done', 'review']);
  for (const key of ['w/R1', 'w/D1']) await openAgain(b, key);
  const PENDING = [true, false, null];
  assert.deepEqual(cards.map((c) => [...unsentTaps(b, c.key), waitState(second(c.key))]), ['Blocked', 'Unblocked', 'Marked done', 'Reopened'].map((words) => [[words, 'sending'], PENDING]));
  assert.deepEqual(sentNoIds(b), [['card-hold', { key: 'w/P1', hold: true, for: '1h' }], ['card-hold', { key: 'w/H1', hold: false }], ['card-done', { key: 'w/R1' }], ['card-reopen', { key: 'w/D1' }]]);
  b.server.threads['w/P1'] = [{ ts: '2026-10-30T10:00:00.000Z', who: 'love', kind: 'command', command: 'hold', request: true, mark: 'Blocked', text: 'Blocked until 11:00 AM' }];
  sends.answer();
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/P1'), ['Blocked until 11:00 AM']);
  sends.answer(false);
  await b.settle();
  assert.deepEqual([unsentTaps(b, 'w/H1'), waitState(second('w/H1'))], [[['Unblocked', 'retrying']], PENDING]);
  const resumeId = b.sent[1][1].sendId;
  b.page.fire(b.root, 'click', { target: b.root.querySelector(`[data-thread="w/H1"] button[data-try="${resumeId}"]`) });
  await b.settle();
  assert.deepEqual([unsentTaps(b, 'w/H1'), b.sent.at(-1)[1].sendId], [[['Unblocked', 'retrying']], resumeId]);
  b.view.unmount();
});

test("a tap whose POST board cannot land because a reload won the race stays sending, its card moved, until a board made after the tap is drawn", async () => {
  const T1 = workCard('T1', { bumpable: true, sortAt: '2026-10-01T00:00:00.000Z', order: 0 });
  const T2 = workCard('T2', { bumpable: true, sortAt: '2026-10-02T00:00:00.000Z', order: 1 });
  const v1 = { ...boardOf([T1, T2]), version: 'v1', generatedAt: '2026-10-30T10:00:00.000Z' };
  const raced = { ...v1, version: 'v1b', generatedAt: '2026-10-30T10:00:00.500Z' };
  const bumped = { ...boardOf([{ ...T2, bumpedAt: '2026-10-30T10:00:01.000Z' }, T1]), version: 'v2', generatedAt: '2026-10-30T10:00:01.000Z' };
  let hold = null;
  const b = boardOnDom({ open: ['w/T2'], board: v1, threads: { 'w/T2': [] }, send: async (kind, data, server) => {
    // A change signal's reload lands while the POST is out, without the tap.
    await b.change({ board: raced });
    server.board = bumped;
    hold = new Promise((resolve) => { b.release = resolve; });
    return { id: 'e1', board: structuredClone(boardPatch(v1, bumped)) };
  } });
  await b.settle();
  const fetched = b.page.win.fetch;
  b.page.win.fetch = async (url, opts) => { if (hold && String(url).includes('/api/board')) await hold; return fetched(url, opts); };
  const order = () => b.root.querySelectorAll('.lane[data-lane="todo"] details.item').map((el) => el.dataset.key);
  const bump = () => bumpItem(b, 'w/T2');
  const sending = () => unsentTaps(b, 'w/T2');
  b.page.fire(b.root, 'click', { target: bump() });
  await b.settle();
  assert.deepEqual([order(), sending()], [['w/T2', 'w/T1'], [['Bumped to top of lane', 'sending']]], "the board's own copy lacks the bump, so its line's icon still pulses");
  b.release();
  hold = null;
  await b.settle();
  assert.deepEqual([order(), sending()], [['w/T2', 'w/T1'], []]);
  b.view.unmount();
});

test("a Permissions switch pulses until the server's answer is read", async () => {
  const page = fakePage(memoryStorage().localStorage);
  const html = page.win.AppViews.settings.markup({}, { siteTitle: 'Orch' });
  let on = false;
  let holdBody = null;
  const view = () => ({ permissions: [{ id: 'approvePr', name: 'Approve PRs', allows: 'Allows it.', rule: 'Bash(gh pr review *)', on }] });
  const reply = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => { await holdBody; return body; } });
  page.win.fetch = async (url, opts = {}) => {
    if (!url.endsWith('/api/permissions')) return reply({});
    if (opts.method === 'POST') { on = JSON.parse(opts.body).on; return reply(view()); }
    return reply(view());
  };
  const { Element } = miniDom(page.Target, page.win.document);
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = html;
  const v = page.win.AppViews.settings.create(root, '/orch', {});
  v.mount();
  await tick(); await tick();
  const toggle = () => root.querySelector('#perm-approvePr');
  let release;
  holdBody = new Promise((resolve) => { release = resolve; });
  toggle().checked = true;
  page.fire(root.querySelector('#permissions'), 'change', { target: toggle() });
  await tick(); await tick();
  assert.deepEqual([toggle().checked, changing(toggle())], [true, 'saving']);
  release();
  holdBody = null;
  await tick(); await tick();
  assert.deepEqual([toggle().checked, changing(toggle())], [true, null]);
  v.unmount();
});

const openQuestion = (id, topic, extra = {}) => ({ id, topic, source: 'Grill', question: `Question ${id}?`, context: `Why ${id}`, answers: [], state: 'open',
  options: [{ id: 'A', label: 'Yes', detail: 'Do it', recommended: true }, { id: 'B', label: 'No', detail: 'Leave it' }], ...extra });
const questionsBoard = (questions, needs = [], queue = []) => {
  const topics = [...new Set(questions.map((q) => q.topic))].map((id) => ({ id, title: `Topic ${id}`, state: 'open', questions: questions.filter((q) => q.topic === id).map((q) => q.id),
    open: questions.filter((q) => q.topic === id && q.state === 'open').length, answered: 0, resolved: 0 }));
  return { ...boardOf([]), owner: questions, ownerTopics: topics, needs, queue };
};

// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
test("from 900px the pane sits beside the lanes with a drag seam and, under any sheet, a landing: the board's name and chips counting what needs the owner, the questions and the ready cards; a phone mounts none, and no width draws a Needs you deck", async () => {
  const items = [
    workCard('M1', { lane: 'review', action: { kind: 'merge', label: 'Merge', url: '#selectedCard=w%2FM1' } }),
    workCard('S1', { lane: 'progress', action: { kind: 'stalled', label: 'stalled: tests fail', url: '#selectedCard=w%2FS1' } }),
    workCard('Q1', { phase: 'discussing', questions: { topic: 'item:w/Q1', first: 'q1', open: 1, state: 'open' } }),
    workCard('R1', { phase: 'ready' }), workCard('R2', { phase: 'ready' }), workCard('R3', { phase: 'ready' }),
    workCard('N1', { isNew: true, phase: 'ready' }),
  ];
  const board = { ...questionsBoard([openQuestion('q1', 'item:w/Q1')]), title: 'Shop <board>', items, actionNeeded: 3, version: 'v1' };
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  await wide.settle();
  const pane = wide.root.querySelector('#boardPane');
  const chips = () => pane.querySelectorAll('.pane-chip').map((c) => [c.dataset.paneShow, c.textContent, c.classList.contains('notice') ? 'orange' : c.classList.contains('info') ? 'blue' : c.classList.contains('success') ? 'green' : '']);
  assert.equal(pane.getAttribute('aria-label'), 'Pane');
  assert.equal(pane.querySelector('.pane-landing h2').textContent, 'Shop <board>');
  assert.doesNotMatch(pane.querySelector('.pane-landing').textContent, /Open a card to see it here/, 'no hint line under the name');
  assert.deepEqual(chips(), [['action', '3 Action needed', 'orange'], ['questions', '1 Open questions', 'blue'], ['ready', '3 Ready', 'green'], ['blocked', '0 Blocked', 'blue']], "Action needed is the board's count, a prompt or held review beside its two tasks; a New entry counts in no chip; Blocked is a chip too");
  assert.ok(wide.root.querySelector('.split > .col-handle[data-col="pane"]'), 'the seam between the lanes and the pane drags');
  await wide.change({ board: { ...board, items: items.filter((it) => it.key !== 'w/R3'), version: 'v2' } });
  assert.deepEqual(chips()[2], ['ready', '2 Ready', 'green'], "the lanes' next load repaints the chips");
  const narrow = boardOnDom({ board, threads: {} });
  await narrow.settle();
  assert.match(boardCss, /^\.board-pane \{ display: none; \}$/m, 'a phone shows no pane: it shows only from 900px');
  for (const b of [wide, narrow]) {
    assert.deepEqual([b.root.querySelector('#needsDeck'), b.root.querySelector('#waiting'), b.root.querySelector('.deck-card')], [null, null, null], 'no Needs you deck or lines');
    b.view.unmount();
  }
  const css = boardCss;
  assert.doesNotMatch(css, /needs-deck|deck-card/, 'the stylesheet keeps no deck rules');
});

test("a landing chip shows only its box's cards, unchecking every other box of the board filter", async () => {
  const items = [workCard('M1', { lane: 'review', action: { kind: 'merge', label: 'Merge', url: '#' } }), workCard('Q1', { phase: 'discussing', questions: { topic: 'item:w/Q1', first: 'q1', open: 1, state: 'open' } }), workCard('R1', { phase: 'ready' })];
  const wide = boardOnDom({ board: { ...questionsBoard([openQuestion('q1', 'item:w/Q1')]), items }, threads: {}, width: 1280 });
  await wide.settle();
  const shown = () => wide.root.querySelectorAll('#lanes details.item').map((d) => d.dataset.key);
  assert.deepEqual(shown().sort(), ['w/M1', 'w/Q1', 'w/R1']);
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('[data-pane-show="ready"]') });
  await wide.settle();
  assert.deepEqual([shown(), JSON.stringify(wide.view.B.state.boardFilter)], [['w/R1'], JSON.stringify(['action', 'questions', 'blocked'])]);
  assert.equal(wide.root.querySelector('#filterBanner').textContent.trim(), 'Showing Ready · 2 hidden');
  assert.equal(wide.root.querySelector('#boardMenuOpen .show-sub'), null, "the board's name carries no filter line");
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('[data-pane-show="questions"]') });
  await wide.settle();
  assert.deepEqual(shown(), ['w/Q1']);
  const chip = (id) => wide.root.querySelector(`[data-pane-show="${id}"]`);
  assert.deepEqual([chip('questions').classList.contains('on'), chip('ready').classList.contains('on')], [true, false], 'the chosen chip glows');
  wide.page.fire(wide.root, 'click', { target: chip('questions') });
  await wide.settle();
  assert.deepEqual([JSON.stringify(wide.view.B.state.boardFilter), chip('questions').classList.contains('on')], ['[]', false], 'a second tap clears the filter and the glow');
  wide.view.unmount();
});

// docs/adr/2026-11-17-1944-the-pane-landing-shows-the-board-at-a-glance.md
const minsAgo = (m) => new Date(NOW - m * 60_000).toISOString();
const glanceBoard = () => {
  // A Done card comes slim (domain.mjs slimDone): its sortAt is when it closed.
  const landed = (id, m, extra = {}) => workCard(id, { lane: 'done', sortAt: minsAgo(m), phase: 'closed', commit: { sha: 'abc1234', url: null }, ...extra });
  return { ...boardOf([
    workCard('V1', { lane: 'review' }),
    workCard('P1', { lane: 'progress', builder: { phase: 'working', at: minsAgo(30) } }),
    workCard('P2', { lane: 'progress', builder: { phase: 'verifying', at: minsAgo(60) } }),
    workCard('P3', { lane: 'progress', stalled: 'tests fail', builder: { phase: 'working', at: minsAgo(10) } }),
    workCard('P4', { lane: 'progress', blocked: true, blockedBy: [{ key: 'w/T1', ref: 'T1', lane: 'todo' }], builder: { phase: 'reading', at: minsAgo(5) } }),
    workCard('T1', { phase: 'ready' }), workCard('T2', { phase: 'ready' }), workCard('T3', { phase: 'discussing' }),
    workCard('T4', { phase: 'ready', blocked: true, blockedBy: [{ key: 'w/P1', ref: 'P1', lane: 'progress' }] }), workCard('T5', { phase: 'backlog' }), workCard('T6', { phase: 'staging' }),
    landed('D1', 14), landed('D2', 45, { phase: 'merged', commit: null, pr: { status: 'merged', number: 7 } }), landed('D3', 60), landed('D4', 90),
    landed('D5', 13 * 60), workCard('D6', { lane: 'done', sortAt: minsAgo(5), phase: 'closed' }),
  ]), title: 'Shop', version: 'v1' };
};
const TONES = ['danger', 'notice', 'info', 'success', 'merged', 'quiet'];
const toneOf = (el) => TONES.find((t) => el?.classList.contains(t)) || '';
const glanceOf = (root) => {
  const pane = root.querySelector('#boardPane');
  const row = (r) => [r.dataset.glanceOpen || r.dataset.glanceLane || '', toneOf(r.querySelector('.glance-mark')), r.querySelector('.glance-text')?.textContent ?? r.textContent, r.querySelector('.glance-end')?.textContent ?? ''];
  return {
    heads: pane.querySelectorAll('.glance h3').map((h) => h.textContent),
    lanes: pane.querySelectorAll('.glance-lanes > .glance-row').map(row),
    building: pane.querySelectorAll('.glance-building > *').map(row),
    landed: pane.querySelectorAll('.glance-landed > *').map(row),
  };
};

test("under the pane landing's chips the glance lists each lane with its count and its mark in board order, the cards In Progress red first then by when they started with their phase or block, and the last five done today newest first, purple merged and grey closed", async () => {
  const wide = boardOnDom({ board: glanceBoard(), threads: {}, width: 1280 });
  await wide.settle();
  const g = glanceOf(wide.root);
  assert.deepEqual(g.heads, ['Lanes', 'In Progress', 'Done today']);
  assert.deepEqual(g.lanes, [
    ['review', 'info', 'In Review1 to review', '1'],
    ['progress', 'notice', 'In Progress1 working · 1 verifying · 2 blocked', '4'],
    ['todo', 'quiet', 'Todo3 ready · 1 staged · 1 backlog · 1 discussing · 1 blocked', '6'],
    ['done', 'quiet', 'Done4 merged · 1 closed today', '6'],
  ], "a lane's mark is its lane's colour, the stalled card in In Progress red only on its own row; Done's tally names the merged and the closed");
  assert.deepEqual(g.building, [
    ['w/P3', 'danger', 'P3Work P3', 'Stalled'],
    ['w/P2', 'notice', 'P2Work P2', 'Verifying'],
    ['w/P1', 'notice', 'P1Work P1', 'Working'],
    ['w/P4', 'info', 'P4Work P4', 'Blocked by T1'],
  ]);
  assert.deepEqual(g.landed, [
    ['w/D6', 'quiet', 'D6Work D6', 'closed 5m ago'],
    ['w/D1', 'merged', 'D1Work D1', 'merged 14m ago'],
    ['w/D2', 'merged', 'D2Work D2', 'merged 45m ago'],
    ['w/D3', 'merged', 'D3Work D3', 'merged 1h ago'],
    ['w/D4', 'merged', 'D4Work D4', 'merged 2h ago'],
  ], "yesterday's isn't listed; a card closed without merging reads a grey mark and closed");
  wide.view.unmount();
});

// docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md
test("the glance reads Verifying in orange from the quick check to the full tests, Paused in grey for a held merge, and a failure in red", async () => {
  const checking = (id, m, landLine = null, land = null) => workCard(id, { lane: 'progress', waitsOn: 'checking', landLine, land, progressSince: minsAgo(m), waits: [{ kind: 'checking', since: minsAgo(m) }] });
  const line = (tone, words) => ({ tone, words, since: minsAgo(1) });
  const check = { check: { commit: 'abc1234' } };
  const wide = boardOnDom({ board: { ...boardOf([
    checking('P1', 5, line('live', 'Verifying · waiting to test')), checking('P2', 6, line('quiet', 'Merge paused: host busy')),
    checking('P3', 7, line('danger', 'Not merged: tests failed')), checking('P4', 8),
    checking('P5', 9, line('live', 'Verifying · quick check'), check), checking('P6', 10, line('danger', 'Quick check failed: tests failed'), check),
  ]), title: 'Shop', version: 'v1' }, threads: {}, width: 1280 });
  await wide.settle();
  assert.equal(glanceOf(wide.root).lanes.find(([lane]) => lane === 'progress')[2], 'In Progress3 verifying · 2 blocked · 1 paused', 'the tally counts each row as it reads');
  assert.deepEqual(glanceOf(wide.root).lanes.find(([lane]) => lane === 'review').slice(2), ['In Review', '0']);
  assert.deepEqual(glanceOf(wide.root).building.map(([key, tone, , word]) => [key, tone, word]).sort(),
    [['w/P1', 'notice', 'Verifying'], ['w/P2', 'quiet', 'Paused'], ['w/P3', 'danger', 'Not merged'], ['w/P4', 'notice', 'Verifying'], ['w/P5', 'notice', 'Verifying'], ['w/P6', 'danger', 'Quick check failed']]);
  wide.view.unmount();
});

// docs/adr/2026-12-09-2135-blocked-and-staged-read-blue.md
test("a blocked card's glance mark and Blocked by word are blue, and one that also carries Action needed keeps orange", async () => {
  const action = { kind: 'permission', url: null, label: 'Allow a command' };
  const blockedBy = [{ key: 'w/T1', ref: 'T1', lane: 'todo' }];
  const board = { ...boardOf([
    workCard('P1', { lane: 'progress', blocked: true, blockedBy, builder: { phase: 'reading', at: minsAgo(5) } }),
    workCard('P2', { lane: 'progress', blocked: true, blockedBy, action, builder: { phase: 'reading', at: minsAgo(9) } }),
    workCard('P5', { lane: 'progress', blocked: true, blockedBy, action: { kind: 'questions', url: null, label: 'Answer 1 question' }, builder: { phase: 'reading', at: minsAgo(3) } }),
  ]), title: 'Shop', version: 'v1' };
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  await wide.settle();
  const g = glanceOf(wide.root);
  assert.deepEqual(g.building.map(([key, tone, , word]) => [key, tone, word]).sort(), [['w/P1', 'info', 'Blocked by T1'], ['w/P2', 'notice', 'Blocked by T1'], ['w/P5', 'notice', 'Blocked by T1']], 'a question on a task In Progress is Action needed');
  wide.view.unmount();
});

test("a glance lane line opens its lane if shut and scrolls the board to it, its count reading x of y as the lane header's does; a building or landed row selects its card; a long building list has no cap", async () => {
  const board = glanceBoard();
  for (let i = 5; i <= 8; i++) board.items.push(workCard(`P${i}`, { lane: 'progress', builder: { phase: 'building', at: minsAgo(i) } }));
  const wide = boardOnDom({ board, threads: {}, width: 1280, filter: ['ready'] });
  await wide.settle();
  const g = glanceOf(wide.root);
  assert.equal(g.lanes.find((l) => l[0] === 'todo')[3], '1 of 6', "only the blocked card matches a checked box, as Todo's header says");
  assert.equal(wide.root.querySelector('details.lane[data-lane="todo"] .count').textContent, '1 of 6');
  assert.equal(g.building.length, 8, 'every In Progress card is listed, with no +N more row');
  // The rows below select cards the filter hides, so it is cleared first.
  wide.view.B.clearFilter();
  await wide.settle();
  const scrolled = [];
  wide.root.constructor.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.dataset.lane || this.dataset.key); };
  const done = () => wide.root.querySelector('details.lane[data-lane="done"]');
  assert.equal(done().open, false, 'Done starts shut');
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('[data-glance-lane="done"] .glance-text') });
  await wide.settle();
  // Done's opening lasts until the next load, so nothing of it is stored.
  assert.deepEqual([done().open, scrolled.at(-1), JSON.parse(wide.page.win.localStorage.getItem('site:board-a:lanes') || '{}').done], [true, 'done', undefined]);
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('[data-glance-open="w/P1"]') });
  await wide.settle();
  assert.equal(wide.page.win.location.hash, '#selectedCard=w%2FP1');
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('[data-glance-open="w/D2"] .glance-end') });
  await wide.settle();
  assert.equal(wide.page.win.location.hash, '#selectedCard=w%2FD2');
  wide.view.unmount();
});

test("the glance repaints with the board's stream: a card that starts building joins In Progress with an orange wash, a land moves its row to the top of Landed with a green wash, and rows that stayed are the same elements", async () => {
  const board = glanceBoard();
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  await wide.settle();
  const pane = wide.root.querySelector('#boardPane');
  assert.equal(pane.querySelectorAll('.glance .fresh').length, 0, 'the first paint washes nothing');
  const p1 = pane.querySelector('[data-glance-open="w/P1"]');
  const started = board.items.map((it) => (it.key === 'w/T1' ? { ...it, lane: 'progress', phase: 'reading', builder: { phase: 'reading', at: minsAgo(0) } } : it));
  await wide.change({ board: { ...board, items: started, version: 'v2' } });
  assert.ok(pane.querySelector('[data-glance-open="w/T1"]').classList.contains('fresh'));
  assert.equal(pane.querySelector('[data-glance-open="w/P1"]'), p1, 'a row that stayed is the same element');
  assert.equal(p1.classList.contains('fresh'), false);
  const landed = started.map((it) => (it.key === 'w/P2' ? { ...it, lane: 'done', builder: null, sortAt: minsAgo(0), phase: 'closed', commit: { sha: 'def5678', url: null } } : it));
  await wide.change({ board: { ...board, items: landed, version: 'v3' } });
  const g = glanceOf(wide.root);
  assert.deepEqual(g.landed.map((r) => r[0]), ['w/P2', 'w/D6', 'w/D1', 'w/D2', 'w/D3', '']);
  const row = pane.querySelector('.glance-landed [data-glance-open="w/P2"]');
  assert.deepEqual([row.classList.contains('fresh'), row.classList.contains('landed')], [true, true], 'the landed wash is green');
  assert.equal(pane.querySelector('.glance-building [data-glance-open="w/P2"]'), null);
  assert.equal(g.lanes.find((l) => l[0] === 'done')[2], 'Done5 merged · 1 closed today');
  wide.view.unmount();
});

test("Done shows five, then a Show more row opening five more in place and Show less folding back; the count survives a repaint, and Show more is gone once every landed card shows", async () => {
  const board = glanceBoard();
  for (let i = 0; i < 8; i++) board.items.push(workCard(`L${i}`, { lane: 'done', sortAt: minsAgo(100 + i), phase: 'closed', commit: { sha: 'abc1234', url: null } }));
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  await wide.settle();
  const landedRows = () => glanceOf(wide.root).landed;
  assert.equal(landedRows().length, 6);
  assert.equal(landedRows()[5][2], 'Show more (8 more)');
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('#glance-show-more .glance-text') });
  await wide.settle();
  assert.equal(landedRows().length, 12, 'ten cards, Show more, Show less');
  assert.deepEqual(landedRows().slice(-2).map((r) => r[2]), ['Show more (3 more)', 'Show less']);
  assert.equal(wide.root.querySelectorAll('#boardPane .glance .fresh').length, 0, 'the rows Show more opens pop in with no wash');
  wide.view.B.render();
  await wide.settle();
  assert.equal(landedRows().length, 12, 'a repaint keeps the opened count');
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('#glance-show-more') });
  await wide.settle();
  assert.equal(landedRows().length, 14, 'thirteen cards and Show less');
  assert.deepEqual(landedRows().slice(-2).map((r) => r[2]), ['L7Work L7', 'Show less'], 'every done card shows and Show more is gone');
  assert.equal(wide.root.querySelectorAll('#boardPane .glance .fresh').length, 0);
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('#glance-show-less') });
  await wide.settle();
  assert.equal(landedRows().length, 6);
  wide.view.unmount();
});

test("a card that lands after a Show more tap still washes in Landed", async () => {
  const board = glanceBoard();
  for (let i = 0; i < 8; i++) board.items.push(workCard(`L${i}`, { lane: 'done', sortAt: minsAgo(100 + i), phase: 'closed', commit: { sha: 'abc1234', url: null } }));
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  await wide.settle();
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('#glance-show-more') });
  await wide.settle();
  const landed = board.items.map((it) => (it.key === 'w/P2' ? { ...it, lane: 'done', builder: null, sortAt: minsAgo(0), phase: 'closed', commit: { sha: 'def5678', url: null } } : it));
  await wide.change({ board: { ...board, items: landed, version: 'v2' } });
  const row = wide.root.querySelector('#boardPane .glance-landed [data-glance-open="w/P2"]');
  assert.deepEqual([row.classList.contains('fresh'), wide.root.querySelectorAll('#boardPane .glance-landed .fresh').length], [true, 1]);
  wide.view.unmount();
});

test("each glance block keeps its heading and one grey line when it has nothing: an empty lane reads 0 with no breakdown beside its lane's colour, Nothing in progress, Nothing done today", async () => {
  const wide = boardOnDom({ board: { ...boardOf([workCard('V1', { lane: 'review' }), workCard('D5', { lane: 'done', sortAt: minsAgo(13 * 60), phase: 'closed', commit: { sha: 'a', url: null } })]), version: 'v1' }, threads: {}, width: 1280 });
  await wide.settle();
  const g = glanceOf(wide.root);
  assert.deepEqual(g.lanes, [
    ['review', 'info', 'In Review1 to review', '1'],
    ['progress', 'notice', 'In Progress', '0'],
    ['todo', 'quiet', 'Todo', '0'],
    ['done', 'quiet', 'Done', '1'],
  ]);
  assert.deepEqual([g.building.map((r) => r[2]), g.landed.map((r) => r[2])], [['Nothing in progress'],['Nothing done today']]);
  wide.view.unmount();
});

// docs/adr/2026-11-14-2359-one-owner-of-the-open-selection.md
test("focusQuestion waits for the board, then opens a card's question or topic on the card under its questions sheet, selecting it in the fragment, and with no id shows only Questions", async () => {
  const base = questionsBoard([openQuestion('qa', 'item:w/A'), openQuestion('qb', 'item:w/B')], []);
  const board = { ...base, items: [workCard('A', { questions: { topic: 'item:w/A' } }), workCard('B', { questions: { topic: 'item:w/B' } })] };
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  assert.equal(wide.view.B.focusQuestion('qa'), false, 'before the board loads, so the shell asks again');
  await wide.settle();
  const win = vm.runInContext('window', wide.page.win);
  const sheet = () => wide.root.querySelector('#questionsSheet');
  const ids = () => sheet().querySelectorAll('section.q').map((s) => s.dataset.q);
  assert.equal(wide.view.B.focusQuestion('qa'), true);
  assert.deepEqual([wide.page.win.location.hash, sheet().open, ids()], ['#selectedCard=w%2FA', true, ['qa']]);
  assert.equal(wide.view.B.focusQuestion('item:w/B'), true);
  assert.deepEqual([wide.page.win.location.hash, wide.root.querySelector('details.item[data-key="w/B"]').open, ids()], ['#selectedCard=w%2FB', true, ['qb']], 'a topic id too');
  wide.page.fire(win, 'hashchange');
  await wide.settle();
  assert.equal(wide.root.querySelector('details.item[data-key="w/B"]').open, true, 'a replay of the URL stays on B');
  assert.equal(JSON.stringify(wide.view.B.state.boardFilter), '[]', 'a card question leaves the filter alone');
  assert.equal(wide.view.B.focusQuestion(null), true);
  assert.equal(JSON.stringify(wide.view.B.state.boardFilter), JSON.stringify(['action', 'ready', 'blocked']));
  wide.view.unmount();
});

// docs/adr/2026-12-25-0241-sheets-stack-and-only-a-sheet-replaces-one-that-opened-by-itself.md
test('a questions URL stacks the questions sheet over the reader sheet, a prototype in it included', async () => {
  const r = readerOnDom('plain log text', { width: 1280, topics: [openQuestion('q1', 'item:w/T1'), openQuestion('q2', 'item:w/P1')] });
  await r.settle();
  const link = r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]');
  r.tap(link);
  await r.settle();
  assert.equal(r.sheet().open, true);
  r.view.B.focusQuestion('q1');
  r.page.runTimers();
  const questions = r.root.querySelector('#questionsSheet');
  const { BoardUI } = r.page.win;
  assert.deepEqual([r.sheet().open, questions.open, BoardUI.isTopSheet(questions)], [true, true, true], 'the reader stays beneath');
  r.view.B.openPage('https://mac.ts.net/board-a/prototype-x2.html?q=q2');
  assert.equal(BoardUI.isTopSheet(r.sheet()), true);
  r.view.B.focusQuestion('q2');
  r.page.runTimers();
  assert.deepEqual([r.sheet().open, BoardUI.isTopSheet(questions), r.sheet().querySelector('iframe.reader-frame') !== null], [true, true, true], 'and the prototype in it');
  r.view.unmount();
});

// docs/adr/2026-11-15-0030-a-threads-questions-open-in-a-sheet-from-their-line.md
// Card A1 asked qa, then qb; card B1 asked qc; the thread's two Questions added lines name qa and qb.
// gate: an owner-answers send waits on gate.promise, and with gate.down can't reach the board; once through, as
// board/server.mjs records it, each answer's question reads answered and the card's thread gains the set's one line, its
// answers folded as board/domain.mjs foldSubmits folds one write's, with the set's sendId.
function sheetOnDom({ width = 390, board = null, gate = null, lines = null } = {}) {
  const added = (ts, ids) => ({ ts, who: 'claude', kind: 'hub', line: 'questions-added', mark: 'questions', text: `${ids.length} question added`, link: `questions.html#${ids[0]}`, questions: ids, open: true });
  const base = questionsBoard([openQuestion('qa', 'item:w/A1'), openQuestion('qb', 'item:w/A1'), openQuestion('qc', 'item:w/B1')], []);
  const send = async (kind, data, server) => {
    if (kind === 'take-back') return { taken: 'never', board: structuredClone(server.board) };
    await gate?.promise;
    if (gate?.down) throw Object.assign(new Error('send failed'), { status: 0 });
    if (kind !== 'owner-answers') return { id: 'e0', board: structuredClone(server.board) };
    const texts = data.answers.map((a) => {
      const q = server.board.owner.find((x) => x.id === a.id);
      Object.assign(q, { state: 'answered', answers: [...q.answers, { ts: '2026-11-14T11:00:00.000Z', choice: a.choice, note: a.note, files: [] }] });
      const t = server.board.ownerTopics.find((x) => x.id === q.topic);
      t.open -= 1;
      t.answered += 1;
      return `Question ${t.questions.indexOf(q.id) + 1} · ${q.question}\n→ ${a.label}`;
    });
    const key = server.board.owner.find((x) => x.id === data.answers[0].id).topic.slice(5);
    server.threads[key]?.push({ ts: '2026-11-14T11:00:00.000Z', who: 'love', via: 'questions', kind: 'owner-answer', text: texts.join('\n\n'),
      files: [], eventId: `e-${data.answers[0].id}`, status: 'answers submitted', state: 'waiting', sendId: data.answers[0].sendId });
    return { ids: data.answers.map((a) => `e-${a.id}`), board: structuredClone(server.board) };
  };
  const b = boardOnDom({ open: ['w/A1'], width, send, board: board || { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 2, state: 'open' } }), workCard('B1')] },
    threads: { 'w/A1': lines?.(added) || [added('2026-11-14T09:00:00.000Z', ['qa']), added('2026-11-14T10:00:00.000Z', ['qb'])] } });
  const moves = [];
  const { replaceState } = b.page.win.history;
  b.page.win.history = { state: { idx: 3 }, pushState(state, _, url) { moves.push(['push', state, url]); this.state = state; }, replaceState, back() { moves.push(['back']); } };
  const sheet = () => b.root.querySelector('#questionsSheet');
  const line = () => b.root.querySelector('.status-line button[data-questions]');
  const ids = () => sheet().querySelectorAll('section.q').map((s) => s.dataset.q);
  const pick = (id, option = 'B') => {
    const input = sheet().querySelector(`section.q[data-q="${id}"] input[value="${option}"]`);
    input.type = 'radio';
    b.page.fire(sheet(), 'change', { target: input });
  };
  return { ...b, moves, sheet, line, ids, pick };
}

test("a thread's Questions added line keeps its words, orange while a question of its batch is open and gray once none is, and its tap opens the card's questions sheet instead of the page", async () => {
  const s = sheetOnDom();
  await s.settle();
  assert.equal(s.line().textContent, '1 question added', 'the words stay as posted');
  assert.equal(s.line().getAttribute('href'), null, 'it is a button, with no page link for the router to follow');
  assert.equal(s.sheet().open, false);
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  assert.deepEqual([s.sheet().open, s.sheet().modal], [true, true], 'a phone gets the modal sheet');
  assert.deepEqual(s.ids(), ['qa', 'qb'], "only card A1's open questions, the oldest batch first");
  assert.equal(s.sheet().querySelectorAll('h3.qs-round').length, 2, 'two batches each get a heading');
  assert.equal(s.sheet().querySelector('#readerTitle'), null);
  assert.equal(s.sheet().querySelectorAll('[data-proto]').length, 2, 'each question has its Prototype');
  assert.deepEqual(s.moves, [], 'the sheet makes no history entry');
  s.view.unmount();
});

// A thread kept from before a questions-added line named its questions holds a line with none.
test("a thread with an older Questions added line that names no questions still fills the sheet", async () => {
  const s = sheetOnDom({ lines: (added) => [{ ...added('2026-11-10T09:00:00.000Z', []), questions: undefined }, added('2026-11-14T10:00:00.000Z', ['qb'])] });
  await s.settle();
  s.page.fire(s.root, 'click', { target: s.root.querySelector('.status-line button[data-questions]'), button: 0 });
  assert.equal(s.sheet().open, true);
  assert.deepEqual(s.ids(), ['qa', 'qb'], 'oldest first, the question no line names among them');
  s.view.unmount();
});

test("a card's Questions button opens that topic's questions sheet in place, with only its questions, leaving the page's URL and scroll alone", async () => {
  const base = questionsBoard([openQuestion('qa', 'item:w/A1'), openQuestion('qc', 'item:w/B1')], []);
  const s = sheetOnDom({ board: { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 1, state: 'open' } }), workCard('B1')] } });
  await s.settle();
  const button = s.root.querySelector('button.button[data-questions="qa"]');
  assert.ok(button, 'the card has its Questions button');
  assert.equal(button.getAttribute('href'), null, 'it links nowhere');
  s.page.win.scrollY = 700;
  const hash = s.page.win.location.hash;
  s.page.fire(s.root, 'click', { target: button, button: 0 });
  assert.deepEqual([s.sheet().open, s.ids()], [true, ['qa']], "the tap opens only card A1's questions");
  assert.deepEqual([s.page.win.scrollY, s.page.win.location.hash], [700, hash], 'the page under it did not move');
  s.view.unmount();
});

// docs/adr/2026-11-16-1900-a-sheet-opens-at-its-top-unless-already-open.md
test("a sheet that opens scrolls its body to the top, and one already open keeps its scroll: BoardUI.openSheet", () => {
  const page = fakePage(memoryStorage([]).localStorage);
  miniDom(page.Target, page.win.document);
  const dialog = page.win.document.createElement('dialog');
  dialog.innerHTML = '<div class="body"></div>';
  const body = dialog.querySelector('.body');
  body.scrollTop = 300;
  page.win.BoardUI.openSheet(dialog);
  assert.deepEqual([dialog.open, dialog.modal, body.scrollTop], [true, true, 0], 'closed → opens at the top');
  body.scrollTop = 300;
  page.win.BoardUI.openSheet(dialog, { modal: false });
  assert.deepEqual([dialog.modal, body.scrollTop], [true, 300], 'a call while open changes nothing');
  dialog.close();
  page.win.BoardUI.openSheet(dialog, { modal: false });
  assert.deepEqual([dialog.open, dialog.modal, body.scrollTop], [true, false, 0], 'non-modal on request, at the top again');
});

test("the questions sheet reopens at its top, and opening it again while it is open leaves its scroll", async () => {
  const s = sheetOnDom();
  await s.settle();
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  const body = s.sheet().querySelector('.reader-body');
  body.scrollTop = 250;
  s.pick('qb');
  assert.equal(body.scrollTop, 250, 'a tap inside leaves the scroll');
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('[data-qs="close"]') });
  s.page.runTimers();
  assert.equal(s.sheet().open, false);
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  assert.deepEqual([s.sheet().open, body.scrollTop], [true, 0], 'reopened at the top');
  body.scrollTop = 250;
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  assert.equal(body.scrollTop, 250, 'opening it again while open keeps the place');
  s.view.unmount();
});

test("the reader sheet reopens at its top, and opening again while it is open keeps its scroll", async () => {
  const r = readerOnDom('plain log text');
  await r.settle();
  const link = r.root.querySelector('a[href="notes.html?item=w%2FA1"]');
  r.tap(link);
  await r.settle();
  const body = r.inSheet('.reader-body');
  body.scrollTop = 400;
  r.tap(link);
  await r.settle();
  assert.equal(body.scrollTop, 400, 'a second open while it is open keeps the place');
  r.page.fire(r.sheet(), 'click', { target: r.inSheet('[data-reader="close"]') });
  r.page.runTimers();
  assert.equal(r.sheet().open, false);
  r.tap(link);
  await r.settle();
  assert.deepEqual([r.sheet().open, body.scrollTop], [true, 0], 'reopened at the top');
});

// docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md
test("the questions sheet's Send sends the answered questions as one owner-answers under one send id and closes the sheet at once, leaving the page where it was", async () => {
  const s = sheetOnDom();
  await s.settle();
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  assert.equal(s.sheet().querySelector('#send').disabled, true, 'nothing picked yet');
  s.pick('qb');
  s.pick('qa');
  assert.equal(s.sheet().querySelector('#send').disabled, false);
  s.page.win.scrollY = 700;
  s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
  s.page.runTimers();
  assert.equal(s.sheet().open, false, 'Send closes the sheet at once');
  await s.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(s.sent.map(([kind, data]) => [kind, data.answers.map(({ sendId, ...a }) => a)]))),
    [['owner-answers', [{ id: 'qa', question: 'Question qa?', choice: 'B', label: 'B. No', note: '' }, { id: 'qb', question: 'Question qb?', choice: 'B', label: 'B. No', note: '' }]]], 'one request for the set');
  const sendIds = new Set(s.sent[0][1].answers.map((a) => a.sendId));
  assert.deepEqual([sendIds.size, typeof [...sendIds][0]], [1, 'string'], 'every answer carries the one send id');
  assert.equal(s.page.win.scrollY, 700, 'the page did not move');
  assert.deepEqual(s.moves, [], 'no history entry is made or spent');
  s.view.unmount();
});

// docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md
test("a set sent from the sheet shows at once in its card's thread as one message, its answers numbered as the board words them, with one footer, sending…, gives way to the board's own line, and one that fails reads retrying… there with one X, X dismissing it and the sheet keeping its picks", async () => {
  let release;
  const gate = { promise: new Promise((r) => { release = r; }) };
  const s = sheetOnDom({ gate });
  await s.settle();
  const msgs = () => s.root.querySelector('[data-thread="w/A1"] .msgs');
  const answerLines = () => msgs().querySelectorAll('.msg').filter((m) => m.textContent.includes('Question qb?'));
  const reopen = () => { s.page.runTimers(); s.page.fire(s.root, 'click', { target: s.line(), button: 0 }); };
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  s.pick('qb');
  s.pick('qa', 'A');
  s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
  await s.settle();
  assert.equal(answerLines().length, 1, 'one line for the set, in the thread at once');
  assert.match(answerLines()[0].textContent, /Question 1 · Question qa\?\s*→ A\. Yes[\s\S]*Question 2 · Question qb\?\s*→ B\. No/);
  assert.equal(answerLines()[0].querySelectorAll('.msg-foot').length, 1, 'one footer');
  assert.match(answerLines()[0].querySelector('.msg-foot').textContent, /answers submitted·sending…$/);
  assert.equal(s.sheet().classList.contains('closing'), true, 'the sheet closes on Send');

  gate.down = true;
  release();
  await s.settle();
  assert.match(answerLines()[0].querySelector('.msg-foot').textContent, /retrying…$/);
  assert.deepEqual([answerLines()[0].querySelectorAll('[data-try]').length, answerLines()[0].querySelectorAll('[data-unsend]').length], [1, 1], 'one mark and one X for the set');
  reopen();
  assert.deepEqual(['qa', 'qb'].map((id) => /retrying…/.test(s.sheet().querySelector(`section.q[data-q="${id}"] .sent-line`).textContent)), [true, true], 'opened again, the sheet shows the set retrying');

  s.page.fire(s.root, 'click', { target: answerLines()[0].querySelector('[data-unsend]') });
  await s.settle();
  assert.equal(answerLines().length, 0, 'X dismisses the message');
  assert.deepEqual([s.sent.filter(([kind]) => kind === 'owner-answers').length, s.sheet().querySelector('section.q[data-q="qb"] input[value="B"]').hasAttribute('checked'), s.sheet().querySelector('section.q[data-q="qa"] input[value="A"]').hasAttribute('checked')], [1, true, true],
    'nothing sent again, and the open sheet keeps the picks made before the send');
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('[data-qs="close"]') });
  reopen();
  assert.equal(s.sheet().querySelector('section.q[data-q="qb"] input[value="B"]').hasAttribute('checked'), true, 'and so does the sheet opened again');

  gate.down = false;
  s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
  await s.settle();
  assert.deepEqual([s.sent.filter(([kind]) => kind === 'owner-answers').length, answerLines().length], [2, 1], "sent again, and the board's line takes the page's place");
  assert.match(answerLines()[0].querySelector('.msg-foot').textContent, /waiting…$/);
  s.view.unmount();
});

// docs/adr/2026-11-16-1100-a-questions-requests-go-out-through-the-answer-outbox.md
// docs/adr/2026-12-02-2200-the-page-reads-its-requests-from-one-table.md
test("a request sent from the sheet shows at once in its card's thread in the board's words, its question, pick and note, the same from sending… to waiting…, and one that fails reads retrying… there with an X", async () => {
  let release;
  const gate = { promise: new Promise((r) => { release = r; }) };
  const s = sheetOnDom({ gate });
  await s.settle();
  const msgs = () => s.root.querySelector('[data-thread="w/A1"] .msgs');
  const line = (word) => msgs().querySelectorAll('.msg').find((m) => m.querySelector('.msg-foot')?.textContent.includes(word));
  // The body's lines break with <br>, which textContent drops.
  const body = (word) => line(word).querySelector('.body').innerHTML.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').trim();
  s.page.win.BoardUI.setDraft('qb', { choice: 'B', note: 'on a phone' });
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('section.q[data-q="qb"] [data-proto]') });
  await s.settle();
  assert.equal(body('Prototype requested'), 'Question 2 · Question qb?\n→ B. No\n→ on a phone', 'its question at once');
  assert.match(line('Prototype requested').querySelector('.msg-foot').textContent, /Prototype requested·sending…$/);
  // The board's own line, in domain.mjs threadOf's words (request-intents.test.mjs), takes its place by its send id.
  const [kind, data] = s.sent.at(-1);
  s.server.threads['w/A1'].push({ ts: '2026-11-14T11:00:00.000Z', who: 'love', via: 'site', kind, text: 'Question 2 · Question qb?\n→ B. No\n→ on a phone', files: [],
    eventId: 'e-p', status: 'Prototype requested', state: 'waiting', sendId: data.sendId });
  release();
  await s.settle();
  assert.equal(body('Prototype requested'), 'Question 2 · Question qb?\n→ B. No\n→ on a phone', 'the same words once the board has it');
  assert.equal(line('Prototype requested').dataset.event, 'e-p', "the board's line");
  assert.match(line('Prototype requested').querySelector('.msg-foot').textContent, /Prototype requested·waiting…$/);

  gate.down = true;
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('section.q[data-q="qa"] [data-visual]') });
  await s.settle();
  assert.equal(body('Visual requested'), 'Question 1 · Question qa?', 'with no pick or note, the question alone');
  assert.match(line('Visual requested').querySelector('.msg-foot').textContent, /Visual requested·retrying…/);
  assert.ok(line('Visual requested').querySelector('[data-try]') && line('Visual requested').querySelector('[data-unsend]'), 'its X in the thread');
  s.view.unmount();
});

test("on a wide board a Questions button opens the sheet beside the pane on the first tap, which stays open, and its ✕ closes it with the URL and history untouched", async () => {
  const base = questionsBoard([openQuestion('qa', 'item:w/A1')], []);
  const s = sheetOnDom({ width: 1280, board: { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 1, state: 'open' } })] } });
  await s.settle();
  const hash = s.page.win.location.hash;
  s.page.fire(s.root, 'click', { target: s.root.querySelector('button.button[data-questions="qa"]'), button: 0 });
  await s.settle();
  assert.deepEqual([s.sheet().open, s.sheet().modal, s.page.win.location.hash], [true, false, hash]);
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('[data-qs="close"]') });
  s.page.runTimers();
  assert.deepEqual([s.sheet().open, s.page.win.location.hash, s.moves], [false, hash, []]);
  s.view.unmount();
});

// docs/adr/2026-12-04-1504-the-questions-sheet-is-live-with-resolved-folded-at-the-top.md
test("a card's Questions button opens the sheet on its Resolved section, opened, once every question is answered, its first question's card open, on a phone and from 900px, where opening the card by itself opens none", async () => {
  const done = (id) => openQuestion(id, 'item:w/A1', { state: 'answered', answers: [{ ts: '2026-11-14T11:00:00.000Z', choice: 'A', note: '', files: [] }] });
  const base = questionsBoard([done('qa'), done('qb')], []);
  base.ownerTopics[0].answered = 2;
  const board = { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 0, answered: 2, state: 'answered' } })] };
  for (const width of [390, 1280]) {
    const s = sheetOnDom({ width, board });
    await s.settle();
    if (width === 1280) {
      s.page.fire(s.root, 'click', { target: s.root.querySelector('details.item[data-key="w/A1"] > summary'), button: 0 });
      assert.equal(s.sheet().open, false, 'opening the card opens none with nothing open');
    }
    s.page.fire(s.root, 'click', { target: s.root.querySelector('button.button[data-questions="qa"]'), button: 0 });
    await s.settle();
    const rows = s.sheet().querySelectorAll('.qs-resolved.open .qs-row').map((r) => [r.dataset.qsRow, r.getAttribute('aria-expanded')]);
    assert.deepEqual([s.sheet().open, rows, s.ids()], [true, [['qa', 'true'], ['qb', 'false']], ['qa']], `${width}px: Resolved opened, the linked question's card open`);
    s.view.unmount();
  }
});

// docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md
test("a card's Questions button opens the sheet on its resolved questions, fetched by topic and read-only, once the board download holds none", async () => {
  const resolved = (id) => openQuestion(id, 'item:w/A1', { state: 'resolved', answers: [{ ts: '2026-11-14T11:00:00.000Z', choice: 'A', note: `note ${id}`, files: [] }] });
  const base = questionsBoard([], []);
  base.ownerTopics = [{ id: 'item:w/A1', title: 'Topic', state: 'resolved', questions: ['qa', 'qb'], open: 0, answered: 0, resolved: 2 }];
  const board = { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 0, answered: 0, resolved: 2, state: 'resolved' } })] };
  for (const width of [390, 1280]) {
    const s = sheetOnDom({ width, board });
    await s.settle();
    const asked = [];
    s.page.win.fetch = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => ({ questions: [resolved('qa'), resolved('qb')] }) }; };
    s.page.fire(s.root, 'click', { target: s.root.querySelector('button.button[data-questions="item:w/A1"]'), button: 0 });
    await s.settle();
    assert.deepEqual([s.sheet().open, s.sheet().querySelectorAll('.qs-resolved.open .qs-row').map((r) => r.dataset.qsRow)], [true, ['qa', 'qb']], `${width}px: Resolved opened on them`);
    assert.ok(asked.every((u) => u.endsWith('api/questions?topic=item%3Aw%2FA1')) && asked.length === 1, 'fetched by topic');
    s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('.qs-row[data-qs-row="qb"]') });
    assert.deepEqual(s.ids(), ['qb']);
    assert.equal(s.sheet().querySelectorAll('section.q input[type="radio"]:not([disabled])').length, 0, 'read-only');
    assert.match(s.sheet().textContent, /note qb/);
    s.view.unmount();
  }
});

// The cards scroll in the sheet's body and Send floats over it in a pill, its status counting the questions answered.
test("the questions sheet's Send and status sit in a pill outside its scrolling body, the status counting what is answered", async () => {
  const s = sheetOnDom();
  await s.settle();
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  const foot = s.sheet().querySelector('.qs-foot');
  assert.ok(foot && foot.querySelector('#send') && foot.querySelector('#qstatus'), 'the footer holds Send and the status');
  assert.equal(foot.closest('.reader-body'), null, 'outside the scrolling body');
  assert.equal(s.sheet().querySelector('.reader-body form'), null, 'the form wraps the body and the footer, not the cards alone');
  assert.equal(foot.closest('form'), s.sheet().querySelector('.reader-body').closest('form'));
  assert.equal(s.sheet().querySelector('#qstatus').textContent, '0 of 2 answered');
  s.pick('qa');
  assert.equal(s.sheet().querySelector('#qstatus').textContent, '1 of 2 answered');
  assert.ok(s.sheet().classList.contains('keyboard-sheet'), 'the open sheet follows the keyboard (ui-sheet.js openSheet)');
  s.view.unmount();
});

test('a prototype question opens in the sheet with its View prototypes link, and from 900px the sheet is not modal and a questions URL opens its topic in it', async () => {
  const proto = sheetOnDom({ board: { ...questionsBoard([openQuestion('qp', 'item:w/A1', { url: 'prototype-x2.html?q=qp' })], []), items: [workCard('A1', { lane: 'progress' })] } });
  await proto.settle();
  assert.equal(proto.view.B.openQuestionsSheet('qp'), true);
  assert.ok(proto.sheet().querySelector('section.q[data-q="qp"] a.proto-view'));
  proto.view.unmount();
  const wide = sheetOnDom({ width: 1280 });
  await wide.settle();
  wide.page.fire(wide.root, 'click', { target: wide.line(), button: 0 });
  assert.deepEqual([wide.sheet().open, wide.sheet().modal], [true, false]);
  wide.view.B.focusQuestion('item:w/B1');
  await wide.settle();
  assert.deepEqual([wide.sheet().open, wide.ids(), wide.root.querySelector('details.item[data-key="w/B1"]')?.open], [true, ['qc'], true], "a topic's URL opens it in the sheet and its card on the board");
  wide.view.unmount();
});

// docs/adr/2026-12-08-0400-expanding-a-card-opens-its-notes-and-nothing-else.md
test("from 900px opening a card opens its notes, swapped as cards open, closed on collapse, and never over a view opened by hand; a card with open questions opens notes too, a card with no notes opens an empty sheet with its title, and a phone opens none", async () => {
  const qs = [openQuestion('qa', 'item:w/A1')];
  const board = { ...questionsBoard(qs, []), items: [
    workCard('A1', { lane: 'progress', hasNotes: true, questions: { topic: 'item:w/A1', first: 'qa', open: 1, state: 'open' } }),
    workCard('B1', { hasNotes: true }), workCard('C1', { hasNotes: true }), workCard('D1', { title: 'No notes yet card' })] };
  const notes = { 'w/A1': '# Notes A1', 'w/B1': '# Notes B1', 'w/C1': '# Notes C1' };
  const wide = boardOnDom({ open: ['w/C1'], board, threads: {}, notes, width: 1280 });
  await wide.settle();
  const reader = () => wide.root.querySelector('#readerSheet');
  const text = () => reader().querySelector('.reader-body')?.textContent ?? '';
  const questions = () => wide.root.querySelector('#questionsSheet');
  const tapCard = (key, open) => { wide.root.querySelector(`details.item[data-key="w/${key}"]`).open = open; wide.page.fire(wide.root, 'click', { target: wide.root.querySelector(`details.item[data-key="w/${key}"] > summary`), button: 0 }); };
  tapCard('B1', false);
  await wide.settle();
  assert.deepEqual([reader().open, reader().modal, /Notes B1/.test(text())], [true, false, true], 'a card opens its notes');
  tapCard('C1', false);
  await wide.settle();
  assert.deepEqual([reader().open, /Notes C1/.test(text())], [true, true], 'the next card swaps them in place');
  tapCard('A1', false);
  await wide.settle();
  assert.deepEqual([questions().open, reader().open, /Notes A1/.test(text())], [false, true, true], 'a card with open questions opens its notes, never its questions sheet');
  tapCard('A1', true);
  wide.page.runTimers();
  tapCard('D1', false);
  await wide.settle();
  assert.deepEqual([reader().open, /No notes yet card/.test(text()), /Nothing in its notes yet/.test(text())], [true, true, true], 'a card with no notes opens an empty sheet with its title');
  tapCard('D1', true);
  wide.page.runTimers();
  assert.equal(reader().open, false, 'collapsing the card closes its notes');
  // Notes opened by hand stay.
  tapCard('C1', false);
  await wide.settle();
  wide.page.fire(wide.root, 'click', { target: wide.root.querySelector('a[href="notes.html?item=w%2FC1"]'), button: 0 });
  await wide.settle();
  tapCard('B1', false);
  await wide.settle();
  assert.deepEqual([reader().open, /Notes C1/.test(text())], [true, true], 'notes opened by hand stay when a card opens');
  tapCard('C1', true);
  wide.page.runTimers();
  assert.equal(reader().open, true, 'and through a collapse');
  wide.view.unmount();
  const phone = boardOnDom({ board, threads: {}, notes, width: 390 });
  await phone.settle();
  phone.page.fire(phone.root, 'click', { target: phone.root.querySelector('details.item[data-key="w/B1"] > summary'), button: 0 });
  await phone.settle();
  assert.equal(phone.root.querySelector('#readerSheet').open, false, 'a phone opens none');
  phone.view.unmount();
});

test("opening a card never opens its questions sheet by itself, and a sheet the owner opened stays through opening and collapsing a card", async () => {
  const qs = [openQuestion('qa', 'item:w/A1'), openQuestion('qb', 'item:w/A1'), openQuestion('qc', 'item:w/B1')];
  const board = { ...questionsBoard(qs, []), items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 2, state: 'open' } }), workCard('B1', { questions: { topic: 'item:w/B1', first: 'qc', open: 1, state: 'open' } })] };
  const s = sheetOnDom({ width: 1280, board });
  await s.settle();
  const tapCard = (key, open) => { s.root.querySelector(`details.item[data-key="w/${key}"]`).open = open; s.page.fire(s.root, 'click', { target: s.root.querySelector(`details.item[data-key="w/${key}"] > summary`), button: 0 }); };
  tapCard('B1', false);
  assert.equal(s.sheet().open, false, 'a card with open questions opens no sheet');
  s.view.B.openQuestionsSheet('item:w/A1');
  tapCard('B1', true);
  s.page.runTimers();
  tapCard('A1', true);
  s.page.runTimers();
  assert.deepEqual([s.sheet().open, s.ids()], [true, ['qa', 'qb']], 'a sheet the owner opened stays through a collapse');
  tapCard('B1', false);
  assert.deepEqual([s.sheet().open, s.ids()], [true, ['qa', 'qb']], 'and when another card opens');
  s.view.unmount();
});

// docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md
test("a thread's questions line opens the sheet on its resolved questions once every question is resolved, as the card's Questions button does", async () => {
  const resolved = (id) => openQuestion(id, 'item:w/A1', { state: 'resolved', answers: [{ ts: '2026-11-14T11:00:00.000Z', choice: 'A', note: `note ${id}`, files: [] }] });
  const base = questionsBoard([], []);
  base.ownerTopics = [{ id: 'item:w/A1', title: 'Topic', state: 'resolved', questions: ['qa', 'qb'], open: 0, answered: 0, resolved: 2 }];
  const board = { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 0, answered: 0, resolved: 2, state: 'resolved' } })] };
  const s = sheetOnDom({ width: 1280, board });
  await s.settle();
  s.page.win.fetch = async () => ({ ok: true, status: 200, json: async () => ({ questions: [resolved('qa'), resolved('qb')] }) });
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  await s.settle();
  assert.deepEqual([s.sheet().open, s.sheet().querySelectorAll('.qs-resolved.open .qs-row').map((r) => r.dataset.qsRow)], [true, ['qa', 'qb']]);
  assert.equal(s.root.querySelector('button.button[data-questions="item:w/A1"]').textContent.trim(), 'Questions');
  s.view.unmount();
});

test("a questions URL or push on an open question of a card opens the card with its questions sheet open, and on a phone a card's topic does too", async () => {
  const s = sheetOnDom({ width: 1280 });
  await s.settle();
  assert.equal(s.view.B.focusQuestion('qb'), true);
  assert.deepEqual([s.sheet().open, s.ids(), s.page.win.location.hash], [true, ['qa', 'qb'], '#selectedCard=w%2FA1']);
  s.view.B.focusQuestion('qc');
  assert.deepEqual([s.sheet().open, s.ids()], [true, ['qc']]);
  assert.equal(s.view.B.openQuestionsSheet('nope'), false);
  s.view.unmount();

  // docs/adr/2026-11-16-0828-on-a-phone-a-cards-questions-open-over-the-card.md
  const phone = sheetOnDom();
  await phone.settle();
  assert.equal(phone.view.B.focusQuestion('item:w/A1'), true);
  assert.deepEqual([phone.sheet().open, phone.sheet().modal, phone.ids(), phone.page.win.location.hash, phone.root.querySelector('details.item[data-key="w/A1"]').open],
    [true, true, ['qa', 'qb'], '#selectedCard=w%2FA1', true], "on a phone a card's topic opens the card under its modal sheet");
  phone.view.unmount();
});

// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md
test("a prototype or a visual opens in the reader sheet: the page framed under its kind, the card's ref and the page's title, and the Round pill; opened again it stays put, a round or a card page it links opens over it, which its ✕ peels back to the page beneath as it was, and any other link or Choose this closes it with every page first", async () => {
  const round = (n, q, state) => ({ n, q, url: `prototype-x${n}.html?q=${q}`, confirm: false, state });
  const board = { ...questionsBoard([openQuestion('q1', 'item:w/T1'), openQuestion('q2', 'item:w/P1', { url: 'prototype-x2.html?q=q2' })], []),
    items: [workCard('T1'), workCard('P1', { ref: '#287', questions: { topic: 'item:w/P1' }, prototypes: { open: true, pages:[round(1, 'q0', 'resolved'), round(2, 'q2', 'open')] } })] };
  const b = boardOnDom({ board, threads: {}, width: 1280 });
  const { moves } = stackHistory(b.page, { idx: 3 });
  const shown = [];
  b.page.win.AppShell = { open: (href) => { shown.push(href); return true; } };
  await b.settle();
  const sheet = b.root.querySelector('#readerSheet');
  const frame = () => sheet.querySelector('iframe.reader-frame');
  const head = () => [sheet.querySelector('#readerTitle').textContent, sheet.querySelector('.reader-ref').textContent];
  const tap = async (target) => { b.page.fire(sheet, 'click', { target, button: 0 }); await b.settle(); };
  const proto = 'https://mac.ts.net/board-a/prototype-x2.html?q=q2';
  // The page loading in the frame: its title, and a tap on a link in it.
  const land = (href, title) => {
    const u = new URL(href);
    const doc = Object.assign(new b.page.Target(), { title });
    frame().contentWindow = { document: doc, location: { href: u.href, pathname: u.pathname, search: u.search, hash: u.hash } };
    b.page.fire(frame(), 'load');
    return (to) => b.page.fire(doc, 'click', { button: 0, target: { closest: (sel) => (sel === 'a[href]' ? { href: to, target: '', hasAttribute: () => false } : null) } });
  };

  assert.equal(b.view.B.openPage(proto), true);
  assert.deepEqual([sheet.open, sheet.modal, sheet.classList.contains('reader-page'), frame().getAttribute('src')], [true, false, true, proto], 'from 900px it opens beside the board, widened for the page');
  assert.deepEqual(head(), ['prototype', '#287']);
  assert.equal(sheet.querySelector('.reader-tools .ps-chip').textContent, 'Round 2 of 2 · earlier');
  assert.equal(sheet.querySelector('.reader-tools a'), null, 'no link opens the page by itself');
  const linkIn = land(proto, 'Snooze options');
  assert.deepEqual(head(), ['prototype', '#287 · Snooze options'], "the page's title joins the card's ref once it loads");
  const first = frame();
  assert.equal(b.view.B.openPage(proto), true);
  assert.equal(frame(), first, 'opened again it stays put');

  await tap(sheet.querySelector('[data-ps-top="pages"]'));
  assert.match(sheet.querySelector('.ps-sheet').textContent, /Rounds on #287/);
  await tap(sheet.querySelector('[data-ps-page="prototype-x1.html?q=q0"]'));
  assert.deepEqual([frame().getAttribute('src'), sheet.querySelector('.ps-sheet'), sheet.open], ['https://mac.ts.net/board-a/prototype-x1.html?q=q0', null, true], 'a round opens over the page');
  const roundFrame = frame();
  const linkOut = land('https://mac.ts.net/board-a/prototype-x1.html?q=q0', 'Round 1');
  assert.equal(linkOut('https://mac.ts.net/board-a/visuals/T1/flow.html').defaultPrevented, true);
  assert.deepEqual([frame().getAttribute('src'), head()], ['https://mac.ts.net/board-a/visuals/T1/flow.html', ['visual', 'T1']], "a visual it links opens over it, under its card's ref");
  assert.deepEqual(sheet.querySelectorAll('.reader-body').map((el) => el.hidden), [false, true, true], 'the pages beneath keep their frames, hidden');
  assert.deepEqual(moves, [], 'no history entry for any page');

  await tap(sheet.querySelector('[data-reader="close"]'));
  assert.deepEqual([sheet.open, frame(), head()], [true, roundFrame, ['prototype', '#287 · Round 1']], "the visual's ✕ shows the round again as it was");
  await tap(sheet.querySelector('[data-reader="close"]'));
  assert.deepEqual([sheet.open, frame(), head(), sheet.querySelectorAll('.reader-body').length], [true, first, ['prototype', '#287 · Snooze options'], 1], "the round's ✕ shows the first page again");
  assert.equal(linkIn('https://mac.ts.net/board-a/prototype-x2.html?q=q2#option-b').defaultPrevented, false, 'a link within the page is its own');

  assert.equal(linkIn('https://mac.ts.net/board-a/#selectedCard=w%2FT1').defaultPrevented, true);
  b.page.runTimers();
  assert.deepEqual([sheet.open, moves, shown, frame()], [false, [], ['https://mac.ts.net/board-a/#selectedCard=w%2FT1'], null], 'any other link closes the sheet, drops the page and opens through the shell');

  b.view.B.openPage(proto);
  b.page.fire(sheet, 'reader-leave', { detail: 'https://mac.ts.net/board-a/questions.html#q2' });
  b.page.runTimers();
  assert.deepEqual([sheet.open, sheet.classList.contains('reader-page'), shown.at(-1)], [false, false, 'https://mac.ts.net/board-a/questions.html#q2'], "Choose this with no questions sheet under it leaves through the sheet");
  b.view.unmount();

  const phone = boardOnDom({ board, threads: {} });
  await phone.settle();
  stackHistory(phone.page, { idx: 1 });
  phone.view.B.openPage(proto);
  const phoneSheet = phone.root.querySelector('#readerSheet');
  assert.deepEqual([phoneSheet.open, phoneSheet.modal, phoneSheet.classList.contains('reader-page')], [true, true, true], 'a phone opens the modal sheet');
  phone.view.unmount();
});

// docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md
test("a prototype's frame holds the board its pill reads: live, told of each change with the header's rounds, and one draft with the questions sheet", async () => {
  const rounds = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, q: `q${i + 1}`, url: `prototype-x${i + 1}.html?q=q${i + 1}`, confirm: false, state: 'open' }));
  const card = (n) => workCard('P1', { ref: '#287', questions: { topic: 'item:w/P1' }, prototypes: { open: true, pages:rounds(n) } });
  const board = { ...questionsBoard([openQuestion('q1', 'item:w/P1', { url: 'prototype-x1.html?q=q1' })], []), items: [card(1)] };
  const b = boardOnDom({ board, threads: {}, width: 1280 });
  await b.settle();
  b.view.B.openPage('https://mac.ts.net/board-a/prototype-x1.html?q=q1');
  const sheet = b.root.querySelector('#readerSheet');
  const { pillBoard } = sheet.querySelector('iframe.reader-frame');
  assert.deepEqual([pillBoard.board().owner[0].id, pillBoard.landed()], ['q1', true]);
  let told = 0;
  pillBoard.changed = () => { told++; };
  const chip = () => sheet.querySelector('.reader-tools .ps-chip')?.textContent ?? null;
  assert.equal(chip(), null);
  await b.change({ board: { ...board, generatedAt: '2026-10-30T10:01:00.000Z', items: [card(2)] } });
  assert.deepEqual([told > 0, chip(), pillBoard.board().items[0].prototypes.pages.length], [true, 'Round 1 of 2 · earlier', 2]);
  const { BoardUI } = /** @type {any} */ (b.page.win);
  const redrawn = [];
  BoardUI.questionDrafts.onTake((ids) => redrawn.push(...ids));
  pillBoard.write('q1', { choice: 'a', note: 'Mine' });
  assert.deepEqual([{ ...BoardUI.getDraft('q1') }, redrawn], [{ choice: 'a', note: 'Mine' }, ['q1']], 'the questions sheet has it at once');
  pillBoard.save();
  await b.settle();
  assert.deepEqual(b.posts.filter(([p]) => p.endsWith('/api/drafts')).map(([, d]) => [d.id, d.choice, d.text]), [['q:q1', 'a', 'Mine']]);
  b.view.unmount();
});

// docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md
test("the design a prototype last showed is a draft of its own: one from another device is what the page opens on, a switch saves beside the question's draft, and it is kept over a reload with a save not yet answered", async () => {
  const shown = (choice, at) => ({ 'shown:prototype-x1.html': { text: '', files: [], choice, at } });
  const board = { ...questionsBoard([openQuestion('q1', 'item:w/P1', { url: 'prototype-x1.html?q=q1' })], []), items: [workCard('P1', { ref: '#287', questions: { topic: 'item:w/P1' } })], drafts: shown('B', draftAt(1)) };
  const b = boardOnDom({ board, threads: {}, width: 1280 });
  await b.settle();
  const { questionDrafts, getDraft } = /** @type {any} */ (b.page.win).BoardUI;
  b.view.B.openPage('https://mac.ts.net/board-a/prototype-x1.html?q=q1');
  const { pillBoard } = b.root.querySelector('#readerSheet iframe.reader-frame');
  assert.equal(pillBoard.shown('prototype-x1.html'), 'B');
  pillBoard.show('prototype-x1.html', 'C');
  assert.deepEqual([pillBoard.shown('prototype-x1.html'), { ...getDraft('q1') }], ['C', {}], 'looking at C picks nothing');
  const kept = JSON.parse(JSON.stringify(questionDrafts.kept()));
  assert.deepEqual(kept.map((d) => [d.key, d.copy.choice]), [['shown:prototype-x1.html', 'C']]);
  const again = boardOnDom({ board, threads: {}, width: 1280, stored: [...b.storage] });
  assert.equal(/** @type {any} */ (again.page.win).BoardUI.questionDrafts.shown('prototype-x1.html'), 'C', 'as the page left it');
  await resendDrafts(again);
  assert.deepEqual(draftPosts(again), [{ id: 'shown:prototype-x1.html', text: '', files: [], choice: 'C' }], 'and the save it was owed goes');
  again.view.unmount();
  b.page.runTimers(1000);
  await b.settle();
  assert.deepEqual(draftPosts(b), [{ id: 'shown:prototype-x1.html', text: '', files: [], choice: 'C' }]);

  questionDrafts.use(b.view.B.site, kept);
  assert.equal(pillBoard.shown('prototype-x1.html'), 'C', 'as the board was left');
  questionDrafts.take(shown('D', '2027-01-01T00:00:00.000Z'));
  assert.equal(pillBoard.shown('prototype-x1.html'), 'D');
  b.view.unmount();
});

test("a pick here and a note from another device both stay: the pick's save names only the pick, and the page takes the draft the server kept", async () => {
  const board = { ...questionsBoard([openQuestion('q1', 'item:w/P1')], []), items: [workCard('P1', { questions: { topic: 'item:w/P1' } })], drafts: {} };
  const b = boardOnDom({ board, threads: {} });
  await b.settle();
  const held = holdDraftSaves(b);
  const { getDraft, setDraft } = /** @type {any} */ (b.page.win).BoardUI;
  setDraft('q1', { choice: 'a' });
  await b.change({ board: { ...board, drafts: { 'q:q1': { text: 'From the phone', files: [], at: '2026-11-13T12:59:00.000Z' } } } });
  assert.deepEqual({ ...getDraft('q1') }, { choice: 'a', note: 'From the phone' }, 'a change the server has yet to answer for stays, beside what it changed elsewhere');
  b.page.runTimers(1000);
  await b.settle();
  assert.deepEqual([held[0].body.choice, Object.keys(held[0].body.times)], ['a', ['choice']]);
  held[0].answer({ text: 'From the phone' });
  await b.settle();
  assert.deepEqual({ ...getDraft('q1') }, { choice: 'a', note: 'From the phone' });
  b.view.unmount();
});

// docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md
test("a visual in the reader reads visual with no Publish, and in a thread's box Alt+V presses Visual while Alt+A does nothing", async () => {
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, width: 1280 });
  await b.settle();
  const sheet = b.root.querySelector('#readerSheet');
  b.view.B.openPage('https://mac.ts.net/board-a/visuals/T1/flow.html');
  assert.equal(sheet.querySelector('#readerTitle').textContent, 'visual');
  assert.equal(sheet.querySelector('.reader-tools').children.length, 0, 'it has no tools');
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const box = () => form().querySelector('textarea');
  for (const btn of form().querySelectorAll('button[data-visual]')) btn.click = () => b.page.fire(b.root, 'click', { target: btn });
  const key = (code) => b.page.fire(b.root, 'keydown', { key: 'x', code, altKey: true, target: box() }).defaultPrevented;
  assert.equal(key('KeyA'), false);
  box().value = 'Draw the land queue';
  assert.equal(key('KeyV'), true);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['visual-request', { key: 'w/T1', text: 'Draw the land queue' }]]);
  assert.equal(b.posts.filter(([p]) => p.includes('publish')).length, 0, 'nothing is published');
  b.view.unmount();
});

// [A revised visual keeps its earlier versions](../docs/adr/2026-12-24-2055-a-revised-visual-keeps-its-earlier-versions.md)
test("a visual's versions swap in place from the reader's pill and foot, and one that arrives while an older page is open changes the pill and foot, never the page", async () => {
  const line = (n, title, replaces) => ({ ts: `2026-12-24T10:0${n}:00.000Z`, who: 'claude', kind: 'visual', text: title, link: `visuals/T1/flow-${n}.html`, ...(replaces ? { replaces: `visuals/T1/flow-${replaces}.html` } : {}) });
  const other = { ...line(9, 'Load times'), link: 'visuals/T1/load.html' };
  const board = boardOf([workCard('T1')]);
  const b = boardOnDom({ open: ['w/T1'], board: { ...board, version: 'v1' }, threads: { 'w/T1': [line(1, 'The flow'), line(2, 'The flow, fixed', 1), other] }, width: 390 });
  await b.settle();
  const sheet = b.root.querySelector('#readerSheet');
  const url = (n) => `https://mac.ts.net/board-a/visuals/T1/flow-${n}.html`;
  const frame = () => sheet.querySelector('iframe.reader-frame');
  const pill = () => sheet.querySelector('.reader-tools').textContent.trim();
  const foot = () => (sheet.querySelector('.reader-foot').hidden ? null : sheet.querySelector('.reader-foot').textContent.trim());
  const tap = (selector) => b.page.fire(sheet, 'click', { target: sheet.querySelector(selector), button: 0 });

  b.view.B.openPage('https://mac.ts.net/board-a/visuals/T1/load.html');
  assert.deepEqual([pill(), foot()], ['', null], 'a visual never revised opens as before');
  tap('[data-reader="close"]');
  b.page.runTimers();

  b.view.B.openPage(url(2));
  assert.deepEqual([pill(), foot()], ['Version 2 of 2', null], 'the newest has no foot');
  tap('[data-ps-top="pages"]');
  const rows = sheet.querySelectorAll('[data-ps-page]').map((r) => r.querySelectorAll('span')[0].textContent);
  assert.deepEqual([sheet.querySelector('.ps-sheet h3').textContent, rows], ['Versions on T1', ['Version 2 · showing', 'Version 1 · The flow']]);
  tap('[data-ps-page="visuals/T1/flow-1.html"]');
  assert.deepEqual([frame().getAttribute('src'), pill(), foot(), sheet.querySelector('.ps-sheet')], [url(1), 'Version 1 of 2', 'Earlier version · Open v2, the newest →', null]);
  assert.equal(sheet.querySelectorAll('.reader-body').length, 1, 'it took the place of the newest, with no page beneath');

  const reading = frame();
  await b.change({ board: { ...board, version: 'v2' }, threads: { 'w/T1': [line(1, 'The flow'), line(2, 'The flow, fixed', 1), line(3, 'The flow, fixed', 2), other] } });
  assert.deepEqual([frame() === reading, pill(), foot()], [true, 'Version 1 of 3', 'Earlier version · Open v3, the newest →']);
  tap('[data-reader="newest"]');
  assert.deepEqual([frame().getAttribute('src'), pill(), foot()], [url(3), 'Version 3 of 3', null]);
  tap('[data-reader="close"]');
  b.page.runTimers();
  assert.equal(sheet.open, false, 'one ✕ leaves every version');
  b.view.unmount();
});

// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
test("a prototype's versions swap in place from the reader's pill and foot as a visual's do, and a round on its task has no foot", async () => {
  const shown = (n, more = {}) => ({ url: `prototype-menu-${n}.html`, shown: true, title: 'The menu', at: `2026-12-24T10:0${n}:00.000Z`, ...more });
  const round = { n: 1, q: 'q0', url: 'prototype-look.html?q=q0', confirm: false, state: 'resolved', at: '2026-12-24T09:00:00.000Z' };
  const boardOfPages = (version, pages) => ({ ...boardOf([workCard('T1', { prototypes: { open: false, pages } })]), version });
  const first = [round, shown(1), shown(2, { replaces: 'prototype-menu-1.html' })];
  const b = boardOnDom({ open: ['w/T1'], board: boardOfPages('v1', first), threads: { 'w/T1': [] }, width: 390 });
  await b.settle();
  const sheet = b.root.querySelector('#readerSheet');
  const url = (page) => `https://mac.ts.net/board-a/${page}`;
  const frame = () => sheet.querySelector('iframe.reader-frame');
  const head = () => [sheet.querySelector('.reader-tools').textContent.trim(), sheet.querySelector('.reader-foot').hidden ? null : sheet.querySelector('.reader-foot').textContent.trim()];
  const tap = (selector) => b.page.fire(sheet, 'click', { target: sheet.querySelector(selector), button: 0 });

  b.view.B.openPage(url('prototype-menu-1.html'));
  assert.deepEqual(head(), ['Version 1 of 2', 'Earlier version · Open v2, the newest →']);
  const reading = frame();
  await b.change({ board: boardOfPages('v2', [...first, shown(3, { replaces: 'prototype-menu-2.html' })]) });
  assert.deepEqual([frame() === reading, ...head()], [true, 'Version 1 of 3', 'Earlier version · Open v3, the newest →']);
  tap('[data-reader="newest"]');
  assert.deepEqual([frame().getAttribute('src'), ...head()], [url('prototype-menu-3.html'), 'Version 3 of 3', null]);
  tap('[data-ps-top="pages"]');
  tap('[data-ps-page="prototype-look.html?q=q0"]');
  assert.deepEqual(head(), ['Round 1 of 1 · earlier', null]);
  b.view.unmount();
});

// docs/adr/2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md
test("a prototype or a visual opened from the questions sheet stacks on it, with no history entry; Choose this closes only the prototype, leaving the question with the option picked, and a close returns to the question", async () => {
  const round = { n: 1, q: 'q2', url: 'prototype-x2.html?q=q2', confirm: false, state: 'open' };
  const board = { ...questionsBoard([openQuestion('q2', 'item:w/P1', { url: 'prototype-x2.html?q=q2' })], []),
    items: [workCard('P1', { ref: '#287', questions: { topic: 'item:w/P1', first: 'q2', open: 1, state: 'open' }, prototypes: { open: true, pages:[round] } })] };
  const proto = 'https://mac.ts.net/board-a/prototype-x2.html?q=q2';
  const visual = 'https://mac.ts.net/board-a/visuals/P1/flow.html';
  for (const width of [390, 1280]) {
    const b = boardOnDom({ board, threads: {}, width });
    await b.settle();
    const { moves } = stackHistory(b.page, { idx: 3 });
    const shown = [];
    b.page.win.AppShell = { open: (href) => { shown.push(href); return true; } };
    const questions = b.root.querySelector('#questionsSheet');
    const reader = b.root.querySelector('#readerSheet');
    const picked = () => questions.querySelector('section.q[data-q="q2"] input[value="B"]')?.hasAttribute('checked');
    const top = (sheet) => b.page.win.BoardUI.isTopSheet(sheet);

    assert.equal(b.view.B.openQuestionsSheet('q2'), true);
    assert.equal(questions.querySelector('section.q[data-q="q2"] a.proto-view').getAttribute('href'), 'prototype-x2.html?q=q2');
    assert.deepEqual(moves, [], `${width}: the questions sheet alone has no entry`);
    // The question's View prototypes, tapped in the questions sheet, which the shell hands to the board's reader sheet
    // (shell.js go).
    b.view.B.openPage(proto);
    assert.deepEqual([questions.open, reader.open, top(reader), reader.modal, questions.modal], [true, true, true, width < 900, width < 900], `${width}: the prototype stacks on the questions sheet, which stays open`);
    assert.deepEqual(moves, [], 'the stacked layer makes no entry');

    // The pill's check (prototype-switcher.js) drafts the pick and hands the question's URL to the sheet.
    b.page.win.BoardUI.setDraft('q2', { choice: 'B', note: '' });
    b.page.fire(reader, 'reader-leave', { detail: 'https://mac.ts.net/board-a/questions.html#q2' });
    assert.deepEqual([top(questions), picked()], [true, true], 'the questions sheet is on top again, the option picked');
    b.page.runTimers();
    assert.deepEqual([reader.open, reader.querySelector('iframe.reader-frame'), questions.open, shown], [false, null, true, []], 'only the prototype closed: nothing navigates');

    // A visual linked in the question stacks the same way, and its ✕ peels it off.
    b.view.B.openPage(visual);
    assert.deepEqual([reader.open, questions.open, top(reader)], [true, true, true]);
    b.page.fire(reader, 'click', { target: reader.querySelector('[data-reader="close"]'), button: 0 });
    b.page.runTimers();
    assert.deepEqual([reader.open, questions.open, top(questions), moves], [false, true, true, []]);
    b.view.unmount();
  }
});

test("a card page's sheet stands near full height on a phone, and from 900px takes the pane's width like every sheet, stacked over the questions sheet", () => {
  const css = boardCss;
  assert.doesNotMatch(css, /\.reader-sheet\.reader-page \{/, 'a card page has no height of its own');
  assert.match(outsideDesktopCss, /\.reader-frame \{[^}]*flex: 1;[^}]*border: 0;/);
  assert.match(desktopCss, /\.sheet\.reader-sheet \{ position: fixed; z-index: calc\(30 \+ var\(--layer, 0\)\);/, 'a sheet stacked over another lies above it by its layer (ui.js openSheet)');
  assert.doesNotMatch(css, /reader-page \{ z-index/);
  assert.doesNotMatch(css, /pane-viewer|\.pv-top|board-pane\.viewing|board-pane\.widened/, 'the pane viewer is gone');
});

// docs/adr/2026-11-17-1800-the-board-menu-holds-settings-repo-review-and-pause.md
test("the board has no foot: the gear is a row of the board menu", async () => {
  const b = boardOnDom({ board: boardOf([workCard('T1')]), threads: {} });
  await b.settle();
  assert.equal(b.root.querySelector('.board-foot'), null);
  assert.equal(b.root.querySelector('#settingsLink'), null, 'the menu draws Settings only while open');
  b.view.unmount();
});

// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
// docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
test("at every width the board header ends in search and the pane toggle, which a phone hides, in that order, with no filter, no ? and no waits chip; the gear is never in the header", async () => {
  for (const width of [390, 1280]) {
    const b = boardOnDom({ board: questionsBoard([openQuestion('q1', 't1')]), threads: {}, width });
    await b.settle();
    const nav = b.root.querySelector('.top .nav');
    assert.deepEqual(nav.querySelectorAll('#searchOpen, #paneToggle').map((el) => el.id), ['searchOpen', 'paneToggle']);
    assert.deepEqual([b.root.querySelector('#boardFilter'), b.root.querySelector('.board-filter')], [null, null], 'the filter is the board menu\'s Filters row');
    assert.equal(nav.children.at(-1).id, 'paneToggle', 'the pane toggle is rightmost');
    assert.deepEqual([b.root.querySelector('#waitsChip'), nav.querySelector('[data-waits]')], [null, null]);
    assert.deepEqual([b.root.querySelector('#questionsLink'), b.root.querySelector('.q-count'), b.root.querySelector('.top #settingsLink'), b.root.querySelector('.board-foot')], [null, null, null, null]);
    b.view.unmount();
  }
});

// docs/adr/2026-11-15-0930-the-board-header-counts-what-waits-on-the-orchestrator.md
test("the board menu's Waits row counts what waits on the orchestrator, its tap closes the menu and opens the list in the file's order, a card's row opens the card, and at 0 the row stays, counting live while the menu is open", async () => {
  const ago = (m) => new Date(NOW - m * 60000).toISOString();
  const orchestratorWaits = [
    { key: 'w/T2', ref: 'T2', title: 'Work T2', kind: 'calls', since: ago(34), tone: 'red' },
    { key: 'w/T1', ref: 'T1', title: 'Work T1', kind: 'intake', since: ago(4), tone: 'grey' },
    { key: 'ev-9', ref: '2026-11-12', title: 'Overnight triage 2026-11-12', kind: 'triage', since: ago(2), tone: 'grey' },
  ];
  const b = boardOnDom({ board: { ...boardOf([workCard('T1'), workCard('T2')]), orchestratorWaits }, threads: {} });
  await b.settle();
  const menu = b.root.querySelector('#boardMenu');
  const openMenu = () => b.page.fire(b.root.querySelector('#boardMenuOpen'), 'click', { target: b.root.querySelector('#boardMenuOpen') });
  const row = () => menu.querySelector('[data-waits]');
  openMenu();
  const sheet = b.root.querySelector('#waitsSheet');
  assert.equal(row().querySelector('.menu-count').textContent, '3');
  b.page.fire(menu, 'click', { target: row() });
  assert.deepEqual([menu.hidden, sheet.open], [true, true]);
  assert.equal(b.root.querySelector('#waitsTitle').textContent, 'Waiting on the orchestrator · 3');
  assert.deepEqual(sheet.querySelectorAll('.waits-ref').map((r) => r.textContent), ['T2', 'T1', '2026-11-12']);
  b.page.fire(sheet, 'click', { target: sheet.querySelector('[data-wait-open="w/T1"]') });
  assert.deepEqual([sheet.open, b.page.win.location.hash], [false, '#selectedCard=w%2FT1']);
  openMenu();
  await b.change({ board: { ...b.server.board, orchestratorWaits: [], version: undefined } });
  assert.equal(row().querySelector('.menu-count').textContent, '0', 'the row stays at 0');
  b.page.fire(menu, 'click', { target: row() });
  assert.equal(sheet.open, false, 'a tap at 0 has no list to open');
  b.view.unmount();
});

// docs/adr/2026-12-02-0615-a-drag-past-a-columns-minimum-collapses-it.md
test("the pane toggle asks ColResize and says which way it is; while the pane is collapsed a card opens no sheet by itself, its notes open as the phone's modal sheet, and the pane stays collapsed", async () => {
  const board = { ...boardOf([workCard('B1', { hasNotes: true })]) };
  const b = boardOnDom({ open: ['w/B1'], board, threads: {}, notes: { 'w/B1': '# Notes B1' }, width: 1280 });
  await b.settle();
  const html = b.page.win.document.documentElement;
  const toggle = b.root.querySelector('#paneToggle');
  let toggles = 0;
  b.page.win.ColResize = { togglePane: () => { toggles += 1; } };
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  b.page.fire(toggle, 'click', { target: toggle });
  assert.equal(toggles, 1);
  html.classList.add('pane-collapsed');
  b.page.fire(b.page.win.document, 'pane-collapse', {});
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  const reader = b.root.querySelector('#readerSheet');
  const card = b.root.querySelector('details.item[data-key="w/B1"]');
  card.open = false;
  b.page.fire(b.root, 'click', { target: card.querySelector('summary'), button: 0 });
  await b.settle();
  assert.equal(reader.open, false, 'as on a phone');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('a[href="notes.html?item=w%2FB1"]'), button: 0 });
  await b.settle();
  assert.deepEqual([reader.open, reader.modal, html.classList.contains('pane-collapsed')], [true, true, true]);
  b.view.unmount();
});

// docs/adr/2026-11-18-0700-the-hub-has-no-sharing-only-the-owners-tailnet-identity-gets-in.md
test('Board settings has no Sharing, and the board opens with no shared strip', () => {
  const html = fakePage(memoryStorage().localStorage).win.AppViews.settings.markup({}, { siteTitle: 'Orch' });
  assert.match(html, /<h2>Reviewers<\/h2>/);
  assert.doesNotMatch(html, /Sharing|shareCopy|shareList|Tailscale’s Machines page/);
  assert.doesNotMatch(fakePage(memoryStorage().localStorage).win.BoardView.markup({ title: 'Orch' }), /view-only-strip|Shared with you/);
});

// docs/adr/2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md
test("the board's name opens the board menu, whose Orchestrator opens its panel: Thinking while a task is its topic, the command with Copy, greyed with no button while asleep, and the saved command while the server is down", async () => {
  const join = { command: 'claude attach 3f9a1c7e', running: true };
  const b = boardOnDom({ board: { ...boardOf([workCard('A1')]), orchestrator: 'awake', join }, threads: {} });
  await b.settle();
  const $ = (s) => b.root.querySelector(s);
  const open = $('#boardMenuOpen');
  assert.deepEqual([$('.top h1').textContent, open.textContent, $('#boardMenu').hidden], ['A', 'A', true]);
  b.page.fire(open, 'click', { target: open });
  assert.deepEqual([$('#boardMenu').hidden, open.getAttribute('aria-expanded')], [false, 'true']);
  assert.match($('#boardMenu').textContent, /Orchestrator\s*Running/);
  await b.change({ board: { ...b.view.B.state.board, orchestrator: 'working' } });
  assert.match($('#boardMenu').textContent, /Orchestrator\s*Thinking/);
  b.page.fire($('#boardMenu'), 'click', { target: $('[data-join-open]') });
  assert.deepEqual([$('#boardMenu').hidden, open.getAttribute('aria-expanded'), $('#joinSheet').open], [true, 'false', true]);
  assert.equal($('#joinBody code').textContent, 'claude attach 3f9a1c7e');
  assert.ok($('#joinBody [data-join-copy]'));
  assert.match($('#joinBody').textContent, /Ctrl\+Z \(shell\) leaves it running/);
  await b.change({ board: { ...b.view.B.state.board, orchestrator: 'asleep', join: { ...join, running: false } } });
  assert.equal($('#joinBody button.join-wake'), null);
  assert.equal($('#joinBody [data-join-copy]'), null);
  assert.match($('#joinBody').textContent, /^Asleep[^]*The hub starts it when something waits on it\./);
  b.view.B.linkDown();
  assert.equal($('#joinBody code').textContent, 'claude attach 3f9a1c7e');
  assert.ok($('#joinBody [data-join-copy]'));
  assert.match($('#joinBody').textContent, /Server not answering/);
  b.view.unmount();
});

// docs/adr/2026-12-24-0307-only-the-hub-pauses-by-hand.md
test("under Pause hub a board shows the hub's banner with Resume, and its menu has no Pause", async () => {
  const b = boardOnDom({ board: boardOf([workCard('A1')]), threads: {}, pause: { now: usageGate({ hubPause: 'forever' }) } });
  await b.settle();
  const $ = (s) => b.root.querySelector(s);
  assert.equal($('#pauseBanner').hidden, false);
  assert.match($('#pauseBanner').innerHTML, /action="\/_hub\/settings\/hub-pause"/);
  b.page.fire($('#boardMenuOpen'), 'click', { target: $('#boardMenuOpen') });
  assert.doesNotMatch($('#boardMenu').textContent, /pause|resume/i);
  b.view.unmount();
});

// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
const openPanel = (b) => {
  b.page.fire(b.root.querySelector('#boardMenuOpen'), 'click', { target: b.root.querySelector('#boardMenuOpen') });
  b.page.fire(b.root.querySelector('#boardMenu'), 'click', { target: b.root.querySelector('[data-join-open]') });
};
const tapExit = (b) => b.page.fire(b.root.querySelector('#joinSheet'), 'click', { target: b.root.querySelector('[data-exit]') });
// A board whose orchestrator runs.
const running = () => ({ ...boardOf([workCard('A1')]), checks: { at: '2026-10-30T10:00:00.000Z', every: 30, late: false }, orchestrator: 'awake', wakingSince: null, join: { command: 'claude attach 3f9a1c7e', running: true } });
test("the Orchestrator panel's Exit confirms in red, posts the board's own route to the hub and reads Exiting… until it answers; cancel posts nothing, and an exit shows no toast and reads Asleep, or Waking up while something waits", async () => {
  let release;
  const b = boardOnDom({ board: running(), threads: {}, exit: { answer: () => new Promise((resolve) => { release = resolve; }) } });
  await b.settle();
  const $ = (s) => b.root.querySelector(s);
  openPanel(b);
  tapExit(b);
  await b.settle();
  assert.deepEqual(b.confirms, ['Builds keep running.']);
  const { title, ok, danger, after } = b.confirmCards[0];
  assert.deepEqual([title, ok, danger, after], ['Exit Orchestrator?', 'Exit', true, '<p class="confirm-note">Nothing else is running.</p>']);
  assert.deepEqual(b.posts, [], 'cancel posts nothing');
  b.answers.confirm = true;
  tapExit(b);
  await b.settle();
  assert.deepEqual(b.posts, [['/_hub/exit-orchestrator', { route: 'board-a' }]]);
  assert.deepEqual([$('[data-exit]').textContent, $('[data-exit]').disabled, $('.join-state').textContent], ['Exiting…', true, 'Running'], 'the state stays as it was');
  tapExit(b);
  await b.settle();
  assert.equal(b.posts.length, 1, 'a second tap while it runs posts nothing');
  release({ ok: true, json: async () => ({ route: 'board-a' }) });
  await b.settle();
  // The board on screen is still the one from before the exit.
  assert.match($('#joinBody').textContent, /^Asleep\s*The hub starts it when something waits on it\./);
  assert.deepEqual([$('#joinBody code'), $('[data-exit]'), b.root.querySelectorAll('.toast').length], [null, null, 0]);
  await b.change({ board: { ...running(), join: null, orchestrator: 'waking', wakingSince: new Date().toISOString() } });
  assert.match($('#joinBody').textContent, /^Waking up[^]*A new session is starting\./);
  assert.ok($('.join-state .gray-pulse'));
  await b.change({ board: { ...running(), join: { command: 'claude attach b84e10d5', running: true } } });
  assert.deepEqual([$('.join-state').textContent, $('#joinBody code').textContent, $('[data-exit]').textContent], ['Running', 'claude attach b84e10d5', 'Exit']);
  b.view.unmount();
});

test('an exit that fails says why in red under Exit until the next tap, and in a toast only when the panel was closed meanwhile', async () => {
  let release;
  const b = boardOnDom({ board: running(), threads: {}, confirm: true, exit: { answer: () => new Promise((resolve) => { release = resolve; }) } });
  await b.settle();
  const $ = (s) => b.root.querySelector(s);
  const toasts = () => b.root.querySelectorAll('.toast').map((el) => el.textContent);
  const refuse = async () => { release({ ok: false, json: async () => ({ error: 'session 1234 did not stop' }) }); await b.settle(); };
  openPanel(b);
  tapExit(b);
  await b.settle();
  await refuse();
  assert.deepEqual([$('.orch-failed').textContent, $('[data-exit]').textContent, $('#joinBody code').textContent, toasts()], ['session 1234 did not stop', 'Exit', 'claude attach 3f9a1c7e', []]);
  tapExit(b);
  await b.settle();
  assert.equal($('.orch-failed'), null, 'the next tap clears it');
  $('#joinSheet').open = false;
  await refuse();
  assert.deepEqual(toasts(), ['session 1234 did not stop']);
  openPanel(b);
  assert.equal($('.orch-failed').textContent, 'session 1234 did not stop', 'and it is still there on reopening');
  await b.change({ board: { ...running(), join: { command: 'claude attach b84e10d5', running: true } } });
  assert.equal($('.orch-failed'), null, 'a new session has no failed exit');
  b.view.unmount();
});

test("an exit while the board's own server is down reads Server not answering with no command, and a card link closes the panel over the board", async () => {
  const b = boardOnDom({ board: running(), threads: {}, confirm: true, exit: { answer: () => ({ ok: true, status: 200, json: async () => ({ route: 'board-a' }) }) } });
  await b.settle();
  openPanel(b);
  b.view.B.linkDown();
  tapExit(b);
  await b.settle();
  const body = b.root.querySelector('#joinBody');
  assert.match(body.textContent, /Server not answering/);
  assert.equal(body.querySelector('code'), null);
  b.page.win.location.hash = '#selectedCard=w%2FA1';
  b.page.fire(vm.runInContext('window', b.page.win), 'hashchange');
  assert.ok(!b.root.querySelector('#joinSheet').open || b.root.querySelector('#joinSheet').classList.contains('closing'));
  b.view.unmount();
});

// [The restart card lists what a restart stops](../docs/adr/2026-12-24-0400-the-restart-card-lists-what-a-restart-stops.md)
test("the exit card lists the task the orchestrator is on and each running helper, or says it couldn't check", async () => {
  const listed = async (stops) => {
    const b = boardOnDom({ board: { ...running(), items: [workCard('A1', { file: 'w' })] }, threads: {}, exit: { stops } });
    await b.settle();
    openPanel(b);
    tapExit(b);
    await b.settle();
    b.view.unmount();
    return b.confirmCards.map((c) => c.after);
  };
  const answer = (body, ok = true) => () => ({ ok, status: ok ? 200 : 503, json: async () => body });
  const [card] = await listed(answer({ busy: true, task: { key: 'work/A1', ref: 'A1', lane: 'progress', title: 'Sell <socks>' }, helpers: ['Read <logs>', 'Triage'] }));
  const [naming] = await listed(answer({ busy: true, task: { key: 'w/A1', ref: 'A1', lane: 'todo', title: 'Sell socks' }, helpers: ['Check A1'] }));
  assert.match(naming, /<li>Helper: Check <a href="#selectedCard=w%2FA1">A1<span/, 'a task a helper names is its link');
  assert.match(card, /^<p class="confirm-list-head" id="confirmListHead">This will stop:<\/p><ul class="confirm-list" aria-labelledby="confirmListHead">/);
  assert.match(card, /<li>Orchestrator, on <a href="#selectedCard=work%2FA1">A1<[^]*?<\/a> Sell &lt;socks&gt;<\/li><li>Helper: Read &lt;logs&gt;<\/li><li>Helper: Triage<\/li><\/ul>$/);
  assert.match((await listed(answer({ busy: true, task: null, helpers: [] })))[0], /<li>Orchestrator<\/li><\/ul>$/);
  const unread = ['<p class="confirm-note">Couldn’t check what’s running.</p>'];
  assert.deepEqual(await listed(answer({ error: 'ps gave no answer' }, false)), unread);
  assert.deepEqual(await listed(() => Promise.reject(new Error('cut off'))), unread);
  assert.deepEqual(await listed(() => Promise.reject(new TypeError('Failed to fetch'))), ['<p class="confirm-note">What this will stop will show once you’re back online.</p>']);
});

test('an exit the hub never answers, or refuses with no reason, asks whether the host is awake', async () => {
  for (const answer of [() => Promise.reject(new Error('offline')), () => ({ ok: false, status: 403, json: async () => ({}) })]) {
    const b = boardOnDom({ board: running(), threads: {}, confirm: true, exit: { answer } });
    await b.settle();
    openPanel(b);
    tapExit(b);
    await b.settle();
    assert.equal(b.root.querySelector('.orch-failed').textContent, 'Could not exit A. Is the host awake?');
    b.view.unmount();
  }
});

// docs/adr/2026-11-05-2330-the-plus-lives-on-the-board-pane.md
test("the + is on the board's left pane on desktop and gone from the Open questions page", async () => {
  const { readFileSync } = await import('node:fs');
  const css = boardCss;
  const shell = readFileSync(new URL('./public/shell.js', import.meta.url), 'utf8');
  assert.doesNotMatch(shell, /BoardNewTask/);
  assert.doesNotMatch(css, /view-questions[^{]*\.fab/);
  assert.match(css, /@media \(min-width: 900px\) \{[^@]*\.view-board \.fab \{ right: calc\(var\(--pane-w, calc\(50% /);
});

test("a card's workflow buttons run quiet first: Block, Notes, Build, then Questions, then Merge", async () => {
  const ready = { state: 'OPEN', isDraft: false, number: 7, url: 'https://github.com/o/r/pull/7', checks: { state: 'pass' } };
  const full = {
    lane: 'review', holdable: true, hasNotes: true, pr: ready, try: { kind: 'web', script: true, changes: true },
    action: { kind: 'merge', url: '#selectedCard=w%2FM1', label: 'Merge' },
  };
  const cards = [
    workCard('F1', { ...full, questions: { first: 'q7', open: 1, state: 'open' } }),
    workCard('F2', { ...full }),
    workCard('F3', { ...full, questions: { first: 'q7', open: 1, state: 'open' }, prototypes: { open: false, pages:[{ n: 1, q: 'q6', url: 'prototype-x.html?q=q6', confirm: false, state: 'resolved' }] } }),
  ];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const order = (key) => b.root.querySelector(`details.item[data-key="${key}"] .action-row.workflow`).querySelectorAll('a, button').map((el) => el.textContent.trim());
  assert.deepEqual(order('w/F1'), ['Block', 'Notes', 'Build', 'Questions', 'Merge']);
  assert.deepEqual(order('w/F2'), ['Block', 'Notes', 'Build', 'Merge']);
  assert.deepEqual(order('w/F3'), ['Block', 'Notes', 'Build', 'Questions', 'Merge']);
});

// docs/adr/2026-12-25-1241-a-tasks-questions-button-says-questions-and-is-blue.md
test("a card's Questions button is blue while it has an open question, beside its action's own orange button, and plain with none open", async () => {
  const ready = { state: 'OPEN', isDraft: false, number: 7, url: 'https://github.com/o/r/pull/7', checks: { state: 'pass' } };
  const merge = { lane: 'review', pr: ready, action: { kind: 'merge', url: '#selectedCard=w%2FM1', label: 'Merge' } };
  const cards = [
    workCard('O1', { ...merge, questions: { first: 'q7', open: 1, state: 'open' } }),
    workCard('O2', { ...merge, questions: { topic: 'item:w/O2', first: 'q1', open: 0, state: 'resolved' } }),
    workCard('O3', { ...merge, questions: { first: 'q2', open: 0, answered: 2, state: 'answered' } }),
  ];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const tones = (key) => [...b.root.querySelectorAll(`details.item[data-key="${key}"] .action-row.workflow button`)]
    .filter((el) => ['Questions', 'Merge'].includes(el.textContent.trim())).map((el) => [el.textContent.trim(), ['asks', 'resolves'].filter((c) => el.classList.contains(c)).join(' ')]);
  assert.deepEqual(tones('w/O1'), [['Questions', 'asks'], ['Merge', 'resolves']]);
  assert.deepEqual(tones('w/O2'), [['Questions', ''], ['Merge', 'resolves']]);
  assert.deepEqual(tones('w/O3'), [['Questions', ''], ['Merge', 'resolves']]);
  b.view.unmount();
});

// docs/adr/2026-11-09-1100-needs-you-button-reaches-the-prototypes.md
test("a card with prototypes has no Prototypes button: its Questions button opens its questions page, solid blue while a round waits on the owner's pick", async () => {
  const round = (n, q, state) => ({ n, q, url: `prototype-x${n}.html?q=${q}`, confirm: false, state });
  const cards = [
    workCard('P1', { questions: { first: 'q2', open: 1, state: 'open' }, action: { kind: 'pick', url: 'questions.html#q2', label: 'Prototypes ready: pick an option' },
      prototypes: { open: true, pages:[round(1, 'q1', 'resolved'), round(2, 'q2', 'open')] } }),
    workCard('P3', { lane: 'done', questions: { topic: 'item:w/P3', first: 'q1', open: 0, state: 'resolved' }, prototypes: { open: false, pages:[round(1, 'q1', 'resolved')] } }),
  ];
  const b = boardOnDom({ open: cards.map((c) => c.key), board: boardOf(cards), threads: {} });
  await b.settle();
  const buttons = (key) => [...b.root.querySelectorAll(`details.item[data-key="${key}"] .action-row.workflow button`)];
  assert.deepEqual(buttons('w/P1').map((a) => a.textContent.trim()), ['Questions']);
  assert.equal(buttons('w/P1')[0].dataset.questions, 'q2');
  assert.equal(buttons('w/P1')[0].getAttribute('class'), 'button asks');
  assert.deepEqual(buttons('w/P3').map((a) => [a.textContent.trim(), a.dataset.questions]), [['Questions', 'item:w/P3']]);
  b.view.unmount();
});

test("a card the reader closes stays closed through a repaint that changed its summary text", () => {
  const page = fakePage(memoryStorage().localStorage);
  const { Element } = miniDom(page.Target, page.win.document);
  const { setHTML } = page.win.BoardUI;
  const root = page.win.document.body.appendChild(new Element('div'));
  const card = (ago, open) => `<details class="item" data-key="w/T1"${open ? ' open' : ''}><summary>Card · ${ago}</summary><p>body</p></details>`;
  const el = () => root.querySelector('details.item');
  const toggle = (open) => { el().open = open; page.fire(page.win.document, 'toggle', { target: el() }); };
  setHTML(root, card('1m ago', false));
  toggle(true);
  setHTML(root, card('1m ago', false));
  assert.equal(el().open, true);
  setHTML(root, card('2m ago', true));
  toggle(false);
  setHTML(root, card('3m ago', false));
  setHTML(root, card('1m ago', false));
  assert.equal(el().open, false);
});

// docs/adr/2026-12-30-2155-a-fold-opens-and-closes-in-one-step.md
// A tap on fold d's summary, as a browser makes it: the click, then the browser's own opening or closing unless a script
// took the click. Its toggle event is still to come (toggled).
function tapFold({ page, root }, d) {
  const e = page.fire(root, 'click', { target: d.querySelector('summary') });
  if (!e.defaultPrevented) d.open = !d.open;
}
const toggled = ({ page, root }, d) => page.fire(root, 'toggle', { target: d });
// A board with a fold of each kind, and redraw(), which draws it whole with every title, New ask and thread changed.
async function foldBoard() {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const calls = { ts: at(2), who: 'claude', kind: 'calls', text: 'Builder', calls: ['Step 1', 'Step 2', 'Step 3'], verified: null };
  const msgs = [{ ts: at(0), who: 'claude', text: 'One' }, calls];
  const b = boardOnDom({ open: ['w/P1'], board: boardOf([workCard('P1', { lane: 'progress' }), workCard('T1'), workCard('D1', { lane: 'done' }), newAsk('n1', at(1))]), threads: { 'w/P1': msgs, 'w/T1': msgs } });
  await b.settle();
  const { B } = b.view;
  let n = 0;
  const redraw = () => {
    n++;
    const { board, threadCache } = B.state;
    B.state.board = { ...board, items: board.items.map((it) => ({ ...it, title: `${it.id} drawn ${n}`, ...(it.ask ? { ask: { ...it.ask, text: `Ask drawn ${n}` } } : {}) })) };
    threadCache.set('w/P1', [...msgs, { ts: at(9), who: 'claude', text: `Drawn ${n}` }]);
    B.render();
    assert.match(b.root.querySelector('#lanes').textContent, new RegExp(`T1 drawn ${n}`), 'the lanes drew again');
    assert.match(b.root.querySelector('#newStrip').textContent, new RegExp(`Ask drawn ${n}`), 'and New');
  };
  const find = (sel) => () => b.root.querySelector(sel);
  const folds = {
    'an open task': find('details.item[data-key="w/P1"]'),
    'a shut task': find('details.item[data-key="w/T1"]'),
    'a lane': find('details.lane[data-lane="todo"]'),
    Done: find('details.lane[data-lane="done"]'),
    New: find('#newStrip details.new-lane'),
    'a fold in a thread': find('[data-thread="w/P1"] details.calls'),
  };
  return { b, B, folds, redraw };
}

for (const kind of ['an open task', 'a shut task', 'a lane', 'Done', 'New', 'a fold in a thread']) {
  test(`${kind} stays as tapped, open and shut, through a redraw that comes before the browser's toggle event`, async () => {
    const { b, folds, redraw } = await foldBoard();
    const fold = folds[kind];
    const first = fold().open;
    for (const open of [!first, first, !first]) {
      tapFold(b, fold());
      assert.equal(fold().open, open, 'the tap');
      redraw();
      assert.equal(fold().open, open, 'the redraw before toggle');
      toggled(b, fold());
      redraw();
      assert.equal(fold().open, open, 'and the one after');
    }
    b.view.unmount();
  });
}

test("the hub page's New stays as tapped through a redraw that comes before the browser's toggle event", async () => {
  const hub = stampedHub();
  const routed = (text) => ({ id: 'r1', at: new Date(NOW).toISOString(), text, via: 'slack', by: 'Maya', reason: 'shop', to: { route: 'shop', ref: 'T-1', title: 'Checkout', href: '/shop/' } });
  hub.state.routed = [routed('drawn 0')];
  const device = hubDevice(hub);
  const at = await device.open();
  const fold = () => at.root.querySelector('details.new-lane');
  let n = 0;
  for (const open of [false, true]) {
    tapFold({ page: device.page, root: at.root.querySelector('.hub-status') }, fold());
    hub.state.routed = [routed(`drawn ${++n}`)];
    hub.signal();
    await hubSettle();
    assert.match(fold().textContent, new RegExp(`drawn ${n}`), 'New drew again');
    assert.equal(fold().open, open);
  }
  at.leave();
});

test("a fold the browser opens by itself, as find in page does, stays open through the redraws after its toggle event", async () => {
  const { b, folds, redraw } = await foldBoard();
  for (const kind of ['a shut task', 'Done', 'a fold in a thread']) {
    folds[kind]().open = true;
    toggled(b, folds[kind]());
    redraw();
    assert.equal(folds[kind]().open, true, kind);
  }
  b.view.unmount();
});

// Each way the board is narrowed: on narrows it, change narrows it another way that todo and Done still match, end
// takes it off. taggedOnDom's board has a match in both under each.
const NARROWINGS = {
  'a search': { on: (b) => b.type('polls'), change: (b) => b.type('poll'), end: (b) => b.type('') },
  'a chain': { on: (b) => b.view.B.showLinked('w/T-594'), change: (b) => b.view.B.showLinked('w/T-601'), end: (b) => b.view.B.endLinked() },
  'a tag': { on: (b) => b.view.B.showTag('phone', 'w/T-594'), change: (b) => b.view.B.showTag('perf', 'w/T-598'), end: (b) => b.view.B.endTag() },
};
// The board's next update: each title and New ask gains a mark, so the lanes and New are drawn again and not only
// kept as they were.
function nextUpdate(b) {
  const { B } = b.view;
  const marked = (it) => ({ ...it, title: `${it.title} +`, ...(it.ask ? { ask: { ...it.ask, text: `${it.ask.text} +` } } : {}) });
  B.state.board = { ...B.state.board, items: B.state.board.items.map(marked) };
  B.render();
}

for (const [name, narrowing] of Object.entries(NARROWINGS)) {
  test(`a lane shut during ${name} stays shut through redraws until it changes or ends, then is as the owner had it`, async () => {
    const b = taggedOnDom();
    await b.settle();
    const open = () => [b.lane('todo').open, b.lane('done').open];
    const shut = () => { for (const id of ['todo', 'done']) tapFold(b, b.lane(id)); };
    await narrowing.on(b);
    assert.deepEqual(open(), [true, true], 'each holds a match');
    shut();
    nextUpdate(b);
    assert.deepEqual(open(), [false, false], 'shut through a redraw');
    toggled(b, b.lane('todo'));
    nextUpdate(b);
    assert.deepEqual(open(), [false, false], 'and after toggle');
    await narrowing.change(b);
    assert.deepEqual(open(), [true, true], 'a new match is never hidden by an old tap');
    await narrowing.on(b);
    assert.deepEqual(open(), [true, true], 'the tap is gone, not waiting for its narrowing to come back');
    shut();
    await narrowing.end(b);
    assert.deepEqual(open(), [true, false], 'their own state: nothing was stored');
    await narrowing.on(b);
    assert.deepEqual(open(), [true, true]);
    b.view.unmount();
  });
}

test('a lane with no match, opened or shut during a search, stays that way until the words change', async () => {
  const b = taggedOnDom();
  await b.settle();
  const open = () => [b.lane('review').open, b.lane('done').open];
  await b.type('reconcile');
  assert.deepEqual(open(), [true, false], 'their own state, holding no match');
  tapFold(b, b.lane('review'));
  tapFold(b, b.lane('done'));
  nextUpdate(b);
  assert.deepEqual(open(), [false, true]);
  await b.type('reconcile probes');
  assert.deepEqual(open(), [true, false]);
  b.view.unmount();
});

test('a lane shut during a search opens for a link to a task in it, for its pane line, and for find in page', async () => {
  const b = taggedOnDom();
  await b.settle();
  await b.type('polls');
  const { B } = b.view;
  const shut = () => { tapFold(b, b.lane('todo')); nextUpdate(b); assert.equal(b.lane('todo').open, false); };
  const stays = (what) => { nextUpdate(b); assert.equal(b.lane('todo').open, true, what); };
  shut();
  B.focusCard('w/T-610');
  stays('a link');
  shut();
  B.openLane('todo');
  stays('the pane line');
  shut();
  b.lane('todo').open = true;
  toggled(b, b.lane('todo'));
  stays('find in page');
  b.view.unmount();
});

test("New shut during a search stays shut until the words change, whatever a chain does meanwhile", async () => {
  const b = taggedOnDom();
  await b.settle();
  const fold = () => b.root.querySelector('#newStrip details.new-lane');
  await b.type('something');
  assert.equal(fold().open, true);
  tapFold(b, fold());
  nextUpdate(b);
  assert.equal(fold().open, false);
  b.view.B.showLinked('w/T-594');
  assert.equal(fold().open, false, "a chain doesn't narrow New");
  await b.type('some');
  assert.equal(fold().open, true);
  tapFold(b, fold());
  await b.type('');
  assert.equal(fold().open, true, 'its own state');
  b.view.unmount();
});

test('a lane shut during a search stays shut across a move to another board and back', async () => {
  const first = taggedOnDom();
  await first.settle();
  await first.type('polls');
  tapFold(first, first.lane('todo'));
  first.view.unmount();
  const back = /** @type {any} */ (first.page.win).BoardView.create(first.root, 'https://mac.ts.net/board-a', { signal: () => () => {} });
  back.mount();
  await first.settle();
  nextUpdate({ view: back });
  assert.deepEqual([first.lane('todo').open, first.lane('done').open], [false, true]);
  back.unmount();
});

test('a lane the search opened, and one tapped during it, store nothing: each is as it was once the search ends', async () => {
  const { b, folds } = await foldBoard();
  const search = async (words) => {
    const field = b.root.querySelector('#searchField');
    field.value = words;
    b.page.fire(b.root, 'input', { target: field });
    await b.settle();
  };
  assert.equal(folds.Done().open, false);
  await search('work');
  assert.equal(folds.Done().open, true, 'the search opens it');
  toggled(b, folds.Done());
  tapFold(b, folds['a lane']());
  toggled(b, folds['a lane']());
  await search('');
  assert.deepEqual([folds.Done().open, folds['a lane']().open], [false, true]);
  b.view.unmount();
});

test("New, which a chain doesn't open, stays as tapped while one narrows the board", async () => {
  const { b, B, folds, redraw } = await foldBoard();
  B.showLinked('w/T1');
  tapFold(b, folds.New());
  redraw();
  assert.equal(folds.New().open, false);
  b.view.unmount();
});

test('a tap on a link or button in a summary, or one a listener took, leaves its fold as it is', () => {
  const page = /** @type {any} */ (fakePage(memoryStorage().localStorage));
  const { Element } = miniDom(page.Target, page.win.document);
  const root = page.win.document.body.appendChild(new Element('div'));
  root.innerHTML = '<details><summary>Fold <a href="#x">link</a><button>…</button><b>word</b></summary></details>';
  const tap = (sel, ev = {}) => { page.fire(root, 'click', { target: root.querySelector(sel), ...ev }); return root.querySelector('details').open; };
  assert.deepEqual([tap('a'), tap('button'), tap('b', { defaultPrevented: true }), tap('b'), tap('summary')], [false, false, false, true, false]);
});

test("the page's scripts open and shut a fold only through ui.js setFold, and none but ui.js hears toggle", () => {
  const dir = new URL('./public/', import.meta.url);
  const faults = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).flatMap((f) => fs.readFileSync(new URL(f, dir), 'utf8').split('\n').flatMap((line, i) => {
    const hears = /['"`]toggle['"`]\s*,\s*(?:async\s*)?(?:\(|function|\w+\s*(?:=>|[,)]))|\bontoggle\b/.test(line) && !/classList/.test(line);
    // mainPull is Main's failed pull, a record of the page's own and no element.
    const sets = /\.open\s*=(?!=)/.test(line) && !line.includes('mainPull.open');
    return hears || sets ? [`${f}:${i + 1} ${line.trim()}`] : [];
  }));
  assert.deepEqual(faults.map((fault) => fault.replace(/:\d+ .*/, '')), ['ui.js', 'ui.js', 'ui.js'], `ui.js's setFold, toggle listener and setHTML alone, so no redraw undoes a tap (docs/adr/2026-12-30-2155-a-fold-opens-and-closes-in-one-step.md):\n${faults.join('\n')}`);
});

// docs/adr/2026-11-11-1400-one-selected-look-no-yellow-fill.md
test('a selected option draws the blue selected look', async () => {
  const { readFileSync } = await import('node:fs');
  const css = boardCss;
  const lines = css.split('\n');
  const rule = (sel) => lines.find((l) => l.startsWith(`${sel} {`));
  assert.match(css, /--sel-bg: var\(--accent-soft\); --sel-line: var\(--accent\)/);
  assert.match(rule('.view-questions .opt:has(input:checked)'), /border-color: var\(--sel-line\); background: var\(--sel-bg\)/);
  assert.doesNotMatch(rule('.view-questions .opt:has(input:checked)'), /color-notice|color: #000/);
});

// docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md
test("the thread's Visual button, after Prototype, asks for a visual at once, with the typed text if any", async () => {
  const b = boardOnDom({ open: ['w/A1'], board: boardOf([workCard('A1')]), threads: { 'w/A1': [] } });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/A1"]');
  const image = () => form().querySelector('button[data-visual]');
  const box = () => form().querySelector('textarea');
  const icons = [...form().querySelector('.request-row').children];
  assert.equal(icons[2], image(), 'Grill, Prototype, then Visual');
  assert.equal(image().getAttribute('aria-label'), 'Ask for a visual');
  const tap = async (text = '') => { box().value = text; b.page.fire(b.root, 'click', { target: image() }); await b.settle(); };
  await tap();
  await tap('Draw the land queue');
  assert.deepEqual(sentNoIds(b), [['visual-request', { key: 'w/A1' }], ['visual-request', { key: 'w/A1', text: 'Draw the land queue' }]]);
  b.view.unmount();
});

// docs/adr/2026-12-04-1504-the-questions-sheet-is-live-with-resolved-folded-at-the-top.md
test('a resolved question card takes the green border beside its Resolved badge, with no tint, and hides no description', () => {
  const css = boardCss;
  assert.match(css, /\.view-questions \.q\.resolved \{ border-color: var\(--color-success\); box-shadow: inset 0 0 0 1px var\(--color-success\); \}/);
  assert.doesNotMatch(css, /\.q\.resolved[^{]*\{[^}]*background/, 'no tint');
  assert.doesNotMatch(css, /\.q\.resolved[^{]*\.det[^{]*\{[^}]*display: none/, 'every description shows');
});

// The board menu's Filters row and its second level, driven as the owner taps them: the name opens the menu, Filters its
// second level, a choice picks and closes it.
const showMenu = (b) => {
  const menu = () => b.root.querySelector('#boardMenu');
  const name = () => b.root.querySelector('#boardMenuOpen');
  const tap = async (sel) => { b.page.fire(menu(), 'click', { target: menu().querySelector(sel) }); await b.settle(); };
  const open = async () => { if (menu().hidden) { b.page.fire(name(), 'click', { target: name() }); await b.settle(); } };
  return {
    menu, name, tap, open,
    show: async () => { await open(); await tap('[data-show-open]'); },
    pick: async (id) => { await open(); await tap('[data-show-open]'); await tap(`[data-show-pick="${id}"]`); },
    row: () => { const v = menu().querySelector('[data-show-open] .show-val'); return v && [v.querySelector('span').textContent, v.classList.contains('on')]; },
    choices: () => menu().querySelectorAll('[data-show-pick]').map((el) => [el.querySelectorAll('span')[1].textContent, el.querySelector('.show-n').textContent, el.getAttribute('aria-checked')]),
  };
};

// docs/adr/2026-12-21-1535-a-repaint-never-turns-one-control-into-another.md: a later listener on the menu
// (app-waits.js) reads the click's target after the menu has repainted.
test("the Filters level's back row only goes back: with a wait on the board, its tap opens no Waits sheet", async () => {
  const orchestratorWaits = [{ key: 'w/T1', ref: 'T1', title: 'Work T1', kind: 'intake', since: new Date(NOW - 60_000).toISOString(), tone: 'grey' }];
  const b = boardOnDom({ board: { ...boardOf([workCard('T1')]), orchestratorWaits }, threads: {} });
  await b.settle();
  const m = showMenu(b);
  await m.show();
  await m.tap('[data-show-back]');
  assert.deepEqual([m.menu().hidden, b.root.querySelector('#waitsSheet').open], [false, false]);
  assert.ok(m.menu().querySelector('[data-show-open]'), 'back on the menu\'s rows');
  b.view.unmount();
});

// docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md
// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md
// docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md: Held is no box of its own; the owner's block is Blocked.
test("the board menu's Filters row picks one box to show: only its cards stay, in every lane, a lane's count reads N of M, and the row and the banner read it, the board's name carrying no line; All and the banner's × clear it", async () => {
  const owner = { ownerBlock: { until: null }, blocked: true };
  const cards = [
    workCard('R1', { phase: 'ready', ready: true }), workCard('R2', { phase: 'staging' }), workCard('D1', { phase: 'discussing', turn: 'owner' }), workCard('D2', { phase: 'new' }),
    workCard('P1', { phase: 'backlog' }), workCard('P2', { phase: 'discussing' }), workCard('B1', { phase: 'ready', blocked: true }), workCard('H1', { phase: 'discussing',...owner }),
    workCard('Q1', { phase: 'discussing', questions: { topic: 'item:w/Q1', first: 'q1', open: 1, state: 'open' } }),
    workCard('M1', { lane: 'review', action: { kind: 'merge', label: 'Merge', url: '#' } }), workCard('W1', { lane: 'progress' })];
  const b = boardOnDom({ board: { ...boardOf(cards), actionNeeded: 1 }, threads: {} });
  await b.settle();
  const m = showMenu(b);
  const keys = () => b.root.querySelectorAll('#lanes details.item').map((el) => el.dataset.key.slice(2)).sort();
  const todoCount = () => b.root.querySelector('details.lane[data-lane="todo"] summary .count').textContent;
  const banner = () => { const el = b.root.querySelector('#filterBanner'); return el.hidden ? null : el.textContent.trim(); };
  const all = cards.map((c) => c.key.slice(2)).sort();
  const nameLine = () => [m.name().textContent === m.name().firstChild.nodeValue, m.name().classList.contains('has-sub')];
  assert.deepEqual([keys(), todoCount(), banner(), nameLine()], [all, '9', null, [true, false]]);
  assert.equal(b.root.querySelector('.lane-filter'), null, 'the Todo lane has no filter of its own');

  await m.open();
  assert.deepEqual(m.row(), ['All', false]);
  await m.tap('[data-show-open]');
  assert.equal(m.menu().hidden, false, 'Filters opens its second level in the same menu');
  assert.deepEqual(m.choices(), [['All', '11', 'true'], ['Action needed', '1', 'false'], ['Open questions', '1', 'false'], ['Ready', '2', 'false'], ['Blocked', '2', 'false']]);
  await m.tap('[data-show-back]');
  assert.deepEqual([m.menu().querySelector('[data-show-back]'), m.row()], [null, ['All', false]], 'the back row returns to the rows');

  await m.pick('ready');
  assert.equal(m.menu().hidden, true, 'a pick closes the menu');
  assert.deepEqual([keys(), todoCount(), banner(), nameLine()], [['B1', 'R1'], '2 of 9', 'Showing Ready · 9 hidden', [true, false]], "the banner shows it, the board's name does not");
  await m.show();
  assert.deepEqual(m.choices().map((c) => c[2]), ['false', 'false', 'false', 'true', 'false'], 'the shown box is ticked');
  await m.tap('[data-show-back]');
  assert.deepEqual(m.row(), ['Ready', true], 'the row reads it in orange');
  await m.pick('blocked');
  assert.deepEqual(keys(), ['B1', 'H1'], 'a blocked ready card is Blocked too, and a pick replaces the last');
  await m.pick('questions');
  assert.deepEqual(keys(), ['Q1']);
  await m.pick('action');
  assert.deepEqual(keys(), ['M1'], 'Action needed reaches past Todo');
  await m.pick('all');
  assert.deepEqual([keys(), todoCount(), banner(), JSON.stringify(b.view.B.state.boardFilter)], [all, '9', null, '[]'], 'All clears it');
  await m.pick('ready');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#filterBanner [data-filter-end]') });
  await b.settle();
  assert.deepEqual([keys(), banner(), JSON.stringify(b.view.B.state.boardFilter)], [all, null, '[]'], "the banner's × resets the filter");
  b.view.unmount();
});

test("the Show level stays through the menu's live repaint, Escape closes it, and the menu opens again at its rows", async () => {
  const b = boardOnDom({ board: boardOf([workCard('R1', { phase: 'ready', ready: true })]), threads: {} });
  await b.settle();
  const m = showMenu(b);
  await m.show();
  await b.change({ board: { ...b.server.board, items: [...b.server.board.items, workCard('R2', { phase: 'ready', ready: true })] } });
  assert.ok(m.menu().querySelector('[data-show-back]'), 'a board change repaints the level it is on');
  b.page.fire(b.page.win.document, 'keydown', { key: 'Escape' }); await b.settle();
  assert.equal(m.menu().hidden, true, 'Escape closes it');
  await m.open();
  assert.deepEqual([m.menu().querySelector('[data-show-back]'), m.row()], [null, ['All', false]]);
  await m.pick('ready');
  await b.change({ board: { ...b.server.board, title: 'Shop' } });
  assert.deepEqual([m.name().firstChild.nodeValue, m.name().textContent], ['Shop', 'Shop'], "a new title leaves no line under the board's name");
  b.view.unmount();
});

// docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md: the filter is kept until reload.
test('the board filter is kept while the page lives, across a move to another board and back, and a reload shows every box', async () => {
  const cards = [workCard('R1', { phase: 'ready', ready: true }), workCard('H1', { phase: 'discussing', ownerBlock: { until: null }, blocked: true })];
  const first = boardOnDom({ board: boardOf(cards), threads: {} });
  await first.settle();
  await showMenu(first).pick('ready');
  const todo = (b) => b.root.querySelectorAll('details.lane[data-lane="todo"] details.item').map((el) => el.dataset.key);
  assert.deepEqual(todo(first), ['w/R1']);
  assert.equal(first.root.querySelector('#filterBanner').textContent.trim(), 'Showing Ready · 1 hidden');

  // The board unmounts and mounts again in the same page.
  first.view.unmount();
  const back = first.page.win.BoardView.create(first.root, 'https://mac.ts.net/board-a', { signal: () => () => {} });
  back.mount();
  assert.equal(JSON.stringify(back.B.state.boardFilter), '["action","questions","blocked"]', 'the board left and returned to keeps its filter');
  back.unmount();

  // A reload is a new page: nothing stored brings the filter back, and the old stored key goes.
  const again = boardOnDom({ board: boardOf(cards), threads: {}, stored: [...first.storage, ['site:board-a:boardFilter', JSON.stringify(['blocked'])]] });
  await again.settle();
  assert.deepEqual([...todo(again)].sort(), ['w/H1', 'w/R1'], 'every box is checked');
  assert.equal(again.root.querySelector('#filterBanner').hidden, true);
  assert.equal(again.page.win.localStorage.getItem('site:board-a:boardFilter'), null, 'the old stored key is removed');
});

// The header's magnifier is drawn 20px at stroke 1.8 in a 26px button, so its ink matches refresh's; the line under
// the board's name is orange, and the header keeps no funnel rules.
test("the header's magnifier matches refresh's size, no line under the board's name styles stay, and no funnel styles stay", () => {
  const page = fakePage(memoryStorage().localStorage);
  const svg = page.win.BoardView.markup({ title: 'A' }).match(/id="searchOpen"[^>]*><svg ([^>]*)>/)[1];
  assert.match(svg, /width="20" height="20"[^]*stroke-width="1\.8"/);
  const css = boardCss;
  assert.match(css, /\.top \.nav #searchOpen \{ color: var\(--muted\); padding: 3px; \}/);
  assert.doesNotMatch(css, /\.show-sub|\.title-menu\.has-sub/);
  assert.doesNotMatch(css, /\.board-filter/);
});

test('a #show= link, as a needs-you push opens, shows only the boxes it names and leaves the address', async () => {
  const cards = [workCard('R1', { phase: 'ready' }), workCard('Q1', { phase: 'discussing', questions: { topic: 'item:w/Q1', first: 'q1', open: 1, state: 'open' } }), workCard('M1', { lane: 'review', action: { kind: 'merge', label: 'Merge', url: '#' } })];
  const b = boardOnDom({ board: boardOf(cards), threads: {} });
  await b.settle();
  b.page.win.location.hash = '#show=action,questions';
  b.page.fire(vm.runInContext('window', b.page.win), 'hashchange');
  await b.settle();
  assert.deepEqual([JSON.stringify(b.view.B.state.boardFilter), b.page.win.location.hash], [JSON.stringify(['ready', 'blocked']), '']);
  assert.deepEqual(b.root.querySelectorAll('#lanes details.item').map((el) => el.dataset.key), ['w/M1', 'w/Q1']);
  const m = showMenu(b);
  await m.open();
  assert.deepEqual(m.row(), ['Action needed, Open questions', true], 'the row names each box shown');
  await m.tap('[data-show-open]');
  assert.deepEqual(m.choices().map((c) => c[2]), ['false', 'false', 'false', 'false', 'false'], 'no single choice is ticked');
  await m.tap('[data-show-pick="ready"]');
  assert.deepEqual(b.root.querySelectorAll('#lanes details.item').map((el) => el.dataset.key), ['w/R1'], 'a pick replaces the pair');
  b.view.unmount();
});

// A card the board filter hides opens only on the owner's yes, which clears the filter; no leaves the filter, the address and the New strip's row as they were.
test('opening a card the board filter hides asks to reset the filter: yes clears it and opens the card, no leaves the filter and the New strip row', async () => {
  const ASK = 'This task is not currently visible, reset filters?';
  const mk = (n, ask, at) => ({ ...askCard(ask, 'todo'), id: `T-${n}`, key: `w/T-${n}`, ref: `T-${n}`, title: `feat: ticket ${n}`, phase: 'discussing', blocked: true, turn: 'owner', created: '2026-10-30T08:00:00.000Z', ingested: { at, text: `Ask ${n}` } });
  const setup = (answer) => {
    const b = boardOnDom({ board: boardOf([mk(7, 'a3', '2026-10-30T09:20:00.000Z')]), seen: {}, threads: {}, width: 1280, filter: ['blocked'], confirm: answer });
    return b;
  };
  const item = (b) => b.root.querySelector('details.item[data-key="w/T-7"]');
  const filter = (b) => JSON.stringify(b.view.B.state.boardFilter);

  // No, from the New strip's link.
  const no = setup(false);
  await no.settle();
  assert.equal(item(no), null, 'the filter hides the card');
  no.page.win.location.hash = '#selectedCard=w%2FT-7';
  no.page.fire(no.root, 'click', { target: no.root.querySelector('#newStrip a.new-link') });
  await no.settle(); no.page.runTimers(0); await no.settle();
  assert.deepEqual(no.confirms, [ASK]);
  assert.equal(item(no), null);
  assert.equal(filter(no), JSON.stringify(['blocked']));
  assert.ok(no.root.querySelector('#newStrip a.new-link'), 'the row stays');
  assert.equal(no.posts.filter(([path]) => path.endsWith('/api/read')).length, 0, 'the row is not marked read');
  no.view.unmount();

  // Yes, from a link in the address.
  const yes = setup(true);
  await yes.settle();
  yes.page.win.location.hash = '#selectedCard=w%2FT-7';
  yes.page.fire(vm.runInContext('window', yes.page.win), 'hashchange');
  await yes.settle();
  assert.deepEqual(yes.confirms, [ASK]);
  assert.equal(filter(yes), '[]');
  assert.ok(item(yes).hasAttribute('open'), 'the card opens');
  yes.view.unmount();
});

test('a project made with New project… lands A–Z among the team’s projects, with New project… last', async () => {
  const page = repoPage(true);
  const root = page.doc.body.appendChild(new page.Element('div'));
  const control = page.win.BoardDialogs.ticketsControl(root, { value: { source: 'none' }, title: () => 'beta',
    loadLinear: async () => ({ set: true, workspace: 'Acme', url_key: 'acme', teams: [{ key: 'ENG', name: 'Engineering' }], projects: [{ team: 'ENG', id: 'p1', name: 'Alpha' }, { team: 'ENG', id: 'p2', name: 'Zed' }] }),
    createProject: async (team, name) => ({ id: 'p3', name, team }), change: () => {} });
  page.fire(root, 'click', { target: root.querySelector('[data-tk-source="linear"]') });
  await tick();
  const project = root.querySelector('[data-tk="project"]');
  project.value = '__new'; page.fire(root, 'change', { target: project });
  page.fire(root, 'click', { target: root.querySelector('[data-tk-create]') });
  await tick();
  assert.deepEqual([...root.querySelector('[data-tk="project"]').querySelectorAll('option')].map((o) => o.textContent), ['Alpha', 'beta', 'Zed', 'New project…']);
  control.destroy();
});


test("opening or closing a fold in a thread grows it downward with its summary held, and tapping Show more grows it upward: the reply box keeps its place on screen and the page scrolls by the added height", async () => {
  const at = (n) => `2020-01-01T10:${String(n).padStart(2, '0')}:00.000Z`;
  const said = (n, text) => ({ ts: at(n), who: 'claude', text });
  const calls = { ts: at(6), who: 'claude', kind: 'calls', text: 'Builder', calls: ['Step 5', 'Step 6', 'Step 7'], verified: null };
  const msgs = [said(0, 'One'), said(1, 'Two'), said(2, 'Three'), said(3, 'Four'), said(4, 'Five'), calls, said(8, 'Six'), said(9, 'Seven')];
  const b = boardOnDom({ open: ['w/A1'], seen: { 'w/A1': at(7) }, board: boardOf([workCard('A1', { lane: 'progress', othersAt: [at(8), at(9)] })]), threads: { 'w/A1': msgs } });
  await b.settle();
  // A closed fold draws only its summary; an open one draws its lines too.
  const view = pageScroll(b.page);
  const drawn = (el) => {
    const out = [];
    const walk = (n) => { for (const c of n.children) { out.push(c); if (c.matches('details') && !c.open) out.push(...c.children.filter((k) => k.matches('summary'))); else walk(c); } };
    walk(b.doc.body);
    return out;
  };
  Object.getPrototypeOf(b.root).getBoundingClientRect = function () { return { top: drawn().indexOf(this) * 2 - view.scrollY }; };
  const box = () => b.root.querySelector('form[data-reply="w/A1"] textarea');
  const boxTop = () => box().getBoundingClientRect().top;
  const fold = () => b.root.querySelector('[data-thread="w/A1"] details.calls');
  const summaryTop = () => fold().querySelector('summary').getBoundingClientRect().top;
  const start = boxTop();
  const summaryAt = summaryTop();

  b.page.fire(b.root, 'click', { target: fold().querySelector('summary') });
  assert.equal(fold().open, true);
  b.page.resized();
  assert.deepEqual([summaryTop(), view.scrolls], [summaryAt, []], 'a fold grows down: its toggle and the page stay');

  b.page.fire(b.root, 'click', { target: fold().querySelector('summary') });
  assert.equal(fold().open, false);
  b.page.resized();
  assert.deepEqual([summaryTop(), boxTop(), view.scrolls], [summaryAt, start, []]);

  const before = b.root.querySelectorAll('[data-thread="w/A1"] .msg').length;
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-thread="w/A1"] [data-thread-more]') });
  assert.ok(b.root.querySelectorAll('[data-thread="w/A1"] .msg').length > before);
  assert.equal(boxTop(), start);
});

// docs/adr/2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md
test("the shell keeps every other sidebar board's saved copy current: whole on open, then by the changes since, at most once a minute, and again for a copy another build saved", async () => {
  const idb = memoryIndexedDB();
  const storage = memoryStorage();
  const sources = [];
  class EventSource {
    static CLOSED = 2;
    constructor() { this.readyState = 1; this.listeners = new Map(); sources.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    close() { this.readyState = EventSource.CLOSED; }
  }
  const msg = (n) => ({ at: `2026-11-15T10:0${n}:00.000Z`, text: `line ${n}` });
  const card = (key, changed) => ({ key, lane: 'todo', changed });
  const answers = {
    'https://mac.ts.net/other/api/board': { title: 'Other', version: 5, generatedAt: '2026-11-15T10:00:00.000Z', items: [card('o/A', 5), card('o/B', 5)], owner: [], ownerTopics: [] },
    'https://mac.ts.net/other/api/sync?cards=open': { threads: { 'o/A': [msg(1)], 'o/B': [] }, notes: { 'o/A': '# Notes A' }, questions: {} },
    'https://mac.ts.net/other/api/sync?cards=done': { threads: {}, notes: {}, questions: {} },
    'https://mac.ts.net/other/api/board?since=5': { since: 5, version: 6, generatedAt: '2026-11-15T10:05:00.000Z', set: {}, unset: [], lists: { items: { set: [card('o/B', 6)], drop: [] } },
      threads: { 'o/A': { from: 1, lines: [msg(2)] } }, notes: { 'o/A': '# Notes A, edited' } },
  };
  const asked = [];
  // Notes once opened on it: a task on the board's and one's that has left it.
  const opened = ['o/A', 'o/gone'].map((key) => `https://mac.ts.net/other/api/notes?item=${encodeURIComponent(key)}`);
  /** @type {any} */
  const { win, page } = await shellPage('/shop/', {
    indexedDB: idb, storage, EventSource,
    fetch: async (url) => {
      asked.push(url);
      return answers[url] === undefined ? new Promise(() => {}) : { ok: true, status: 200, json: async () => answers[url] };
    },
  });
  const saved = () => idb.rows.get('https://mac.ts.net/other/');
  const syncs = () => asked.filter((u) => u.includes('/other/api/board'));
  await drain(() => saved()?.notes['o/A'], "the board the shell isn't showing is saved whole on open");
  assert.equal(asked.some((u) => u.includes('/shop/api/board') || u.includes('/shop/api/sync')), false, 'the open board keeps its own copy');
  assert.deepEqual([saved().shape, saved().board.version, saved().threads['o/A'].length, saved().notes['o/A']], ['1', 5, 1, '# Notes A']);
  assert.deepEqual(JSON.parse(storage.storage.get('site:other:copyVersion')), { shape: '1', version: 5 }, "app.html's boot asks since this number");

  // A change within the minute of the last catch-up fetches nothing; the open board's change never does.
  sources[0].listeners.get('change')({ data: JSON.stringify({ route: 'other' }) });
  sources[0].listeners.get('change')({ data: JSON.stringify({ route: 'shop' }) });
  await new Promise(setImmediate);
  assert.deepEqual(syncs(), ['https://mac.ts.net/other/api/board']);

  for (const url of opened) await win.BoardUI.pageCopy.save(url, { markdown: '# Kept' });
  page.advance(61_000);
  sources[0].listeners.get('change')({ data: JSON.stringify({ route: 'other' }) });
  await drain(() => saved().board.version === 6, 'a change a minute on catches up by the changes since');
  await drain(() => !idb.pages.has(opened[1]), "the notes of the task off that board go");
  assert.ok(idb.pages.has(opened[0]));
  assert.deepEqual([saved().threads['o/A'].map((m) => m.text), saved().notes['o/A'], saved().board.items[1].changed], [['line 1', 'line 2'], '# Notes A, edited', 6]);
  assert.deepEqual(JSON.parse(storage.storage.get('site:other:copyVersion')), { shape: '1', version: 6 });

  // A copy of another shape is fetched whole again.
  await win.BoardUI.saveBoard('https://mac.ts.net/other/', { ...saved(), shape: '0' }, null);
  page.advance(61_000);
  const before = asked.length;
  sources[0].listeners.get('change')({ data: JSON.stringify({ route: 'other' }) });
  await drain(() => saved().shape === '1', 'an old shape copy is refetched');
  assert.equal(asked.slice(before)[0], 'https://mac.ts.net/other/api/board');
  assert.equal(saved().board.version, 5);
});

// docs/adr/2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md
test("the other boards and the hub page's answers wait until the board on screen has synced, a change event's included; settings opened before their scripts came waits for them", async () => {
  const shop = { ...boardOf([workCard('A1')]), version: 3 };
  const asked = [];
  let finish;
  const doneAnswer = new Promise((resolve) => { finish = resolve; });
  const sources = [];
  class EventSource {
    static CLOSED = 2;
    constructor() { this.readyState = 1; this.listeners = new Map(); sources.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    close() { this.readyState = EventSource.CLOSED; }
  }
  /** @type {any} */
  const opts = { indexedDB: memoryIndexedDB(), realBoards: true, EventSource, fetch: async (url) => {
    const u = new URL(url, 'https://mac.ts.net/');
    asked.push(u.pathname + u.search);
    if (u.pathname.startsWith('/other/') || u.pathname.startsWith('/_hub/')) return new Promise(() => {});
    if (u.search === '?cards=done') await doneAnswer;
    const body = u.pathname.endsWith('/api/board') ? shop : u.pathname.endsWith('/api/sync') ? syncOf(shop, u.searchParams.get('cards')) : {};
    return { ok: true, status: 200, json: async () => structuredClone(body), text: async () => JSON.stringify(body) };
  } };
  /** @type {any} */
  const { win, doc } = await shellPage('/shop/', opts);
  const others = () => asked.filter((u) => u.startsWith('/other/') || u.startsWith('/_hub/api/'));
  await drain(() => asked.includes('/shop/api/sync?cards=done'), "the board on screen asks for its Done cards'");
  sources[0].listeners.get('change')({ data: JSON.stringify({ route: 'other' }) });
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  assert.deepEqual(others(), []);
  finish();
  await drain(() => others().includes('/other/api/board'), 'then the other board syncs');
  assert.ok(others().includes('/_hub/api/hub'));

  // As in the bundles, which define the settings view only once the late one has loaded.
  const { settings } = win.AppViews;
  delete win.AppViews.settings;
  const named = doc.body.appendChild(doc.createElement('script'));
  named.setAttribute('id', 'lateScripts');
  named.setAttribute('src', '/_hub/app/bundle-late.js?v=1');
  const toasts = [];
  win.BoardToasts.create = () => ({ toast: (text) => toasts.push(text), destroy() {} });
  // The first load, at the first draw, found no bundle to load; a page with one starts afresh.
  vm.runInContext(fs.readFileSync(new URL('./public/shell.js', import.meta.url), 'utf8'), win);
  await win.AppShell.start();
  const scripts = () => doc.head.children.filter((s) => s.src === '/_hub/app/bundle-late.js?v=1');
  await drain(() => scripts().length === 1, 'the late scripts load once the board shows');
  win.AppShell.open('/shop/settings.html');
  assert.equal(doc.querySelector('.view-settings'), null);
  scripts()[0].onerror();
  await drain(() => toasts.length, 'a load that fails says so');
  win.AppShell.open('/shop/settings.html');
  win.AppViews.settings = settings;
  scripts()[1].onload();
  await drain(() => doc.querySelector('.view-settings'), 'settings opens once they are here');
});

test("a catch-up that finds the saved copy replaced meanwhile, by the board's own view, leaves that copy", async () => {
  const idb = memoryIndexedDB();
  const { win } = await shellPage('/shop/', { indexedDB: idb, fetch: () => new Promise(() => {}) });
  const key = 'https://mac.ts.net/other/';
  const { BoardUI } = /** @type {any} */ (win);
  const put = (version) => BoardUI.saveBoard(key, BoardUI.copyOf({ version, items: [], owner: [], ownerTopics: [] }, BoardUI.keptMaps(), { shape: '1', savedAt: '2026-11-15T10:00:00.000Z' }), null);
  await put(5);
  const result = await BoardUI.syncCopy(key, '1', async () => {
    await put(9);
    return { since: 5, version: 6, generatedAt: '2026-11-15T10:05:00.000Z', set: {}, unset: [], lists: {} };
  });
  assert.deepEqual([result, idb.rows.get(key).board.version], [9, 9], "it hears that copy's number");
});

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
test("a board not on screen has its copy's runs and logs caught up with its board, asking for only what each gained, and a failed read of the logs still saves the rest", async () => {
  const idb = memoryIndexedDB();
  /** @type {any} */
  const { win } = await shellPage('/shop/', { indexedDB: idb, fetch: () => new Promise(() => {}) });
  const key = 'https://mac.ts.net/other/';
  const said = { notes: '# One', told: [], logs: 1, live: true };
  const { BoardUI } = win;
  const old = BoardUI.copyOf({ version: 5, items: [workCard('A1', { lane: 'progress' })], owner: [], ownerTopics: [] }, BoardUI.keptMaps({ threads: { 'w/A1': [] },
    runs: { 'w/A1': { r1: said, r2: said } }, activity: { 'w/A1': { r1: { at: '0:5', steps: [{ id: '0:0:0', text: 'one' }], more: false, live: true, logs: 1 }, r2: { at: '0:5', steps: [], more: false, live: false, logs: 1 } } } }), { shape: '1', savedAt: '2026-12-31T10:00:00.000Z' });
  await BoardUI.saveBoard(key, old, null);
  let down = false;
  const asked = [];
  const sync = (from, patch) => win.BoardUI.syncCopy(key, '1', async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/api/board')) return { since: from, version: from + 1, generatedAt: `2026-12-31T10:00:0${from}.000Z`, set: {}, unset: [], lists: {}, ...patch };
    asked.push(JSON.parse(u.searchParams.get('held')).runs);
    if (down) throw new Error('down');
    return { runs: [{ at: '0:9', steps: [{ id: '0:5:0', text: 'two' }], whole: false, logs: 1, live: true }], builds: [], scripts: [] };
  });
  const saved = () => JSON.parse(JSON.stringify(idb.rows.get(key)));
  await sync(5, { runs: { 'w/A1': { r1: { ...said, notes: '# Two' }, r2: null } } });
  assert.deepEqual(asked, [[['w/A1', 'r1', '0:5']]]);
  assert.deepEqual([saved().runs['w/A1'], saved().activity['w/A1'].r1.steps.map((s) => s.text)], [{ r1: { ...said, notes: '# Two' } }, ['one', 'two']]);
  down = true;
  await sync(6, {});
  assert.deepEqual([saved().board.version, saved().activity['w/A1'].r1.at], [7, '0:9']);
});

// docs/adr/2026-11-16-0630-the-request-row-is-outlined-buttons-spread-with-key-hints.md
test("Alt+L in a thread's box does nothing; Alt+G presses Grill, the typed text going with it", async () => {
  const b = boardOnDom({ open: ['w/A1'], board: boardOf([workCard('A1')]), threads: { 'w/A1': [] } });
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/A1"]');
  const box = () => form().querySelector('textarea');
  // The mini DOM's elements have no click(): a button's click reaches the board's root as a tap does.
  for (const btn of form().querySelectorAll('button[data-grill]')) btn.click = () => b.page.fire(b.root, 'click', { target: btn });
  const key = (target, code) => b.page.fire(b.root, 'keydown', { key: 'x', code, altKey: true, target }).defaultPrevented;
  assert.equal(key(box(), 'KeyL'), false);
  box().value = 'Go deeper on the sync';
  assert.equal(key(box(), 'KeyG'), true);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['grill-more', { key: 'w/A1', text: 'Go deeper on the sync' }]]);
  b.view.unmount();
});

// docs/adr/2026-11-16-1030-a-thread-replys-and-an-answers-attachments-send-atomically-with-thumbnails.md
const replyTiles = (b, key) => b.root.querySelectorAll(`[data-thread="${key}"] [data-uploads] .file-thumb, [data-thread="${key}"] [data-uploads] .file-link`).map((el) => [el.getAttribute('title'), el.getAttribute('class').split(' ')[1]]);
test("a thread reply with a file still uploading clears its box at once, its send buttons never waiting; the line shows the files as tiles under sending…, and the reply goes once every file is up, with them as its files", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send });
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(b.page.win);
  boxes.put('item:w/T1', [boxes.up(shot), boxes.uploading(log)]);
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const reply = form().querySelector('button[data-intent="reply"]');
  form().querySelector('textarea').value = 'See these';
  b.page.fire(b.root, 'submit', { target: form(), submitter: reply });
  await b.settle();
  const [stored] = JSON.parse(b.storage.get(OUTBOX));
  assert.deepEqual([b.sent, waitState(reply), boxes.boxes.has('item:w/T1'), stored.uploads], [[], IDLE, false, [shot, { name: 'run.log', type: 'text/plain', lost: true }]]);
  assert.deepEqual(replyTiles(b, 'w/T1'), [['shot.png', 'done'], ['run.log', 'uploading']]);
  assert.equal(b.root.querySelector(`[data-thread="w/T1"] [data-uploads]`).dataset.uploads, `send:${stored.sendId}`);
  boxes.finish('run.log', true);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['item-message', { key: 'w/T1', text: 'See these', files: [shot, log], intent: 'reply' }]]);
  assert.deepEqual([JSON.parse(b.storage.get(OUTBOX))[0].uploads, boxes.boxes.has(`send:${stored.sendId}`)], [undefined, false]);
  b.view.unmount();
});

test("a thread reply whose upload failed sends nothing: it reads retrying… with the file marked and its X; the next try uploads again and sends, and X on the reply puts its text and files back in the box", async () => {
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send, confirm: true });
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(b.page.win);
  await b.settle();
  const form = () => b.root.querySelector('form[data-reply="w/T1"]');
  const post = async (text) => {
    boxes.put('item:w/T1', [boxes.up(shot), boxes.uploading(log)]);
    form().querySelector('textarea').value = text;
    b.page.fire(b.root, 'submit', { target: form(), submitter: form().querySelector('button[data-intent="reply"]') });
    await b.settle();
    return JSON.parse(b.storage.get(OUTBOX)).at(-1).sendId;
  };
  const sendId = await post('First');
  boxes.finish('run.log', false);
  await b.settle();
  const line = () => b.root.querySelector(`[data-thread="w/T1"] .msg[data-send="${sendId}"]`);
  assert.deepEqual([b.sent, footOf(line()), replyTiles(b, 'w/T1')], [[], 'retrying…', [['shot.png', 'done'], ['run.log: not attached yet, retrying', 'error']]]);
  assert.ok(line().querySelector('[data-uploads] .file-link.error [data-unattach]'), 'the failed file has its X');
  b.page.fire(b.root, 'click', { target: line().querySelector(`button[data-try="${sendId}"]`) });
  await b.settle();
  assert.deepEqual([boxes.retried, footOf(line()), replyTiles(b, 'w/T1')[1]], [[`send:${sendId}`], 'retrying…', ['run.log: not attached yet, retrying', 'uploading']]);
  boxes.finish('run.log', true);
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['item-message', { key: 'w/T1', text: 'First', files: [shot, log], intent: 'reply' }]]);
  sends.answer();
  await b.settle();

  const second = await post('Second');
  boxes.finish('run.log', false);
  await b.settle();
  b.page.fire(b.root, 'click', { target: b.root.querySelector(`button[data-unsend="${second}"]`) });
  await b.settle();
  if (sends.waiting.length) sends.answer(true, { taken: 'never' });
  await b.settle();
  assert.deepEqual([form().querySelector('textarea').value, [...b.page.win.BoardAttach.list('item:w/T1')].map((p) => [p.name, p.status]), boxes.boxes.has(`send:${second}`)],
    ['Second', [['shot.png', 'done'], ['run.log', 'error']], false]);
  b.view.unmount();
});

test("a reload puts a thread reply's kept files back in its box: with every one up it sends with them, with one lost mid-upload it doesn't, and names the file", async () => {
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const whole = { sendId: 's-whole', key: 'w/T1', kind: undefined, text: 'Whole', files: [], uploads: [shot], intent: 'reply', ts: '2026-11-13T11:00:00.000Z' };
  const cut = { sendId: 's-cut', key: 'w/T1', text: 'Cut', files: [], uploads: [shot, { name: 'run.log', type: 'text/plain', lost: true }], intent: 'reply', ts: '2026-11-13T11:01:00.000Z' };
  const sends = heldSends();
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send: sends.send, stored: [[OUTBOX, JSON.stringify([whole, cut])]] });
  const boxes = boxesOn(b.page.win);
  await b.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(b.sent)).map(([kind, d]) => [kind, d.text, d.files]), [['item-message', 'Whole', [shot]]]);
  assert.ok(boxes.boxes.has('send:s-cut'));
  assert.deepEqual(replyTiles(b, 'w/T1').slice(-2), [['shot.png', 'done'], ['run.log: Lost in a reload, remove it', 'error']]);
  b.view.unmount();
});

// [A picked file is kept on the device until the board has it](../docs/adr/2026-12-30-2320-a-picked-file-is-kept-on-the-device-until-the-board-has-it.md)
// A device whose pages run the real attach.js over the files it keeps, and uploads that reach the board while online.
// stored: by upload id, what the board has.
function deviceWithFiles() {
  const idb = memoryIndexedDB();
  const device = { idb, online: false, stored: new Map(),
    onPage(win) {
      class XMLHttpRequest {
        constructor() { this.upload = {}; this.headers = {}; }
        open() {}
        setRequestHeader(name, value) { this.headers[name] = value; }
        getResponseHeader() { return null; }
        abort() {}
        send(file) {
          setImmediate(() => {
            if (!device.online) { this.onerror(); return; }
            const id = this.headers['x-kickflip-upload'];
            if (!device.stored.has(id)) device.stored.set(id, { name: file.name, url: `uploads/${device.stored.size + 1}-${file.name}`, type: file.type });
            Object.assign(this, { status: 200, responseText: JSON.stringify(device.stored.get(id)) });
            this.onload();
          });
        }
      }
      Object.assign(win, { window: win, indexedDB: idb, XMLHttpRequest, CustomEvent: class extends Event {},
        URL: class extends URL { static createObjectURL(f) { return `blob:${f.name}`; } static revokeObjectURL() {} } });
      win.document.querySelectorAll = (sel) => win.document.body.querySelectorAll(sel);
      vm.runInContext(fs.readFileSync(new URL('./public/attach.js', import.meta.url), 'utf8'), win);
    } };
  return device;
}
const pasteFile = (b, target, name) => b.page.fire(b.page.win.document, 'paste', { target, clipboardData: { files: [{ name, type: 'image/png', size: 10 }] } });

test("with no network, a reply with a picture and the picture both read retrying…, a reload draws both again from this device, and once the network is back they go, the picture stored once", async () => {
  const device = deviceWithFiles();
  const send = (kind, _data, server) => { if (!device.online) throw Object.assign(new Error('no network'), { unreachable: true }); return { id: 'e1', board: structuredClone(server.board) }; };
  const page = (stored) => boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send, device, stored });
  const line = (b) => b.root.querySelector('[data-thread="w/T1"] .msg[data-send]');
  const RETRYING = ['retrying…', [['shot.png: not attached yet, retrying', 'error']]];

  const b = page([]);
  await b.settle();
  const form = b.root.querySelector('form[data-reply="w/T1"]');
  pasteFile(b, form.querySelector('textarea'), 'shot.png');
  form.querySelector('textarea').value = 'See this';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual([footOf(line(b)), replyTiles(b, 'w/T1')], RETRYING);
  assert.equal(line(b).querySelector('[data-uploads] .perr').textContent, 'retrying…');
  b.view.unmount();

  const again = page([...b.storage]);
  await again.settle();
  assert.deepEqual([footOf(line(again)), replyTiles(again, 'w/T1'), again.sent], [...RETRYING, []]);
  device.online = true;
  await retried(again);
  await again.settle();
  assert.deepEqual(sentNoIds(again), [['item-message', { key: 'w/T1', text: 'See this', files: [{ name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' }], intent: 'reply' }]]);
  assert.deepEqual([device.stored.size, device.idb.files.size, JSON.parse(again.storage.get(OUTBOX))], [1, 0, []]);
  again.view.unmount();
});

test("a picture still going up in a text box at a reload comes back in it beside the draft's own files, goes up, and the draft then has them all in order", async () => {
  const device = deviceWithFiles();
  const first = { name: 'first.png', url: 'uploads/0-first.png', type: 'image/png' };
  const board = { ...boardOf([workCard('T1')]), drafts: { 'item:w/T1': { text: 'Look', files: [first], at: draftAt(1) } } };
  const page = () => boardOnDom({ open: ['w/T1'], board, threads: { 'w/T1': [] }, device });
  const chips = (b) => b.root.querySelectorAll('form[data-reply="w/T1"] .pfile').map((el) => el.querySelector('img').getAttribute('alt'));
  const b = page();
  await b.settle();
  pasteFile(b, b.root.querySelector('form[data-reply="w/T1"] textarea'), 'second.png');
  await b.settle();
  assert.deepEqual(chips(b), ['first.png', 'second.png']);
  b.view.unmount();

  device.online = true;
  const again = page();
  await again.settle();
  await again.settle();
  assert.deepEqual(chips(again), ['first.png', 'second.png']);
  assert.deepEqual(draftPosts(again).map((d) => [d.id, d.text, d.files.map((f) => f.url)]), [['item:w/T1', 'Look', ['uploads/0-first.png', 'uploads/1-second.png']]]);
  assert.equal(device.idb.files.size, 0);
  again.view.unmount();
});

test("an answer's picture and a New task's come back after a reload too, and go with them", async () => {
  const device = deviceWithFiles();
  const answers = JSON.stringify([{ sendId: 's-a', topic: 'item:w/A1', key: 'w/A1', ts: '2026-11-13T11:00:00.000Z', text: 'A', answers: [{ id: 'qa', choice: 'A', note: '', sendId: 's-a' }], uploads: { qa: [{ name: 'a.png', type: 'image/png', upload: 'up-a' }] } }]);
  const asks = JSON.stringify([{ sendId: 's-n', kind: 'ask', text: 'New', files: [], uploads: [{ name: 'n.png', type: 'image/png', upload: 'up-n' }], ts: '2026-11-13T11:00:00.000Z' }]);
  const setUp = memoryStorage();
  const seed = fakePage(setUp.localStorage).win;
  seed.indexedDB = device.idb;
  const site = 'https://mac.ts.net/board-a';
  for (const [upload, name, box] of [['up-a', 'a.png', 'send:s-a:qa'], ['up-n', 'n.png', 'send:s-n']]) {
    await seed.BoardUI.copyStore('files', 'readwrite', (store) => store.put({ site, upload, box, file: { name, type: 'image/png', size: 10 } }, `${site}/${upload}`));
  }
  device.online = true;
  const items = [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 1, state: 'open' } })];
  const b = boardOnDom({ board: { ...questionsBoard([openQuestion('qa', 'item:w/A1')], []), items }, threads: { 'w/A1': [] }, device,
    stored: [[OUTBOX, asks], ['site:board-a:answer-sets', answers]] });
  await b.settle();
  await b.settle();
  const files = Object.fromEntries(b.sent.map(([kind, d]) => [kind, Array.from(d.answers?.[0].files ?? d.files, (f) => f.name)]));
  assert.deepEqual(files, { ask: ['n.png'], 'owner-answers': ['a.png'] });
  assert.equal(device.idb.files.size, 0);
  b.view.unmount();
});

test("an answer on the questions sheet with a file still uploading sends once every file is up, with them in its answer; a failed file has the answer read retrying… in the card and the thread, the next try uploads again, and X reopens the question with its files", async () => {
  const s = sheetOnDom();
  await s.settle();
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(s.page.win);
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  s.pick('qb');
  boxes.put('q:qb', [boxes.up(shot), boxes.uploading(log)]);
  const sendButton = () => s.sheet().querySelector('#send');
  assert.deepEqual([sendButton().disabled, sendButton().textContent.replace(/⌘↵/, '').trim()], [false, 'Send'], 'Send does not wait on an upload');
  s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
  await s.settle();
  assert.equal(s.sent.length, 0, 'nothing is sent while a file uploads');
  const reopen = () => { s.page.runTimers(); s.page.fire(s.root, 'click', { target: s.line(), button: 0 }); };
  reopen();
  const cardTiles = () => s.sheet().querySelectorAll('section.q[data-q="qb"] [data-uploads] .file-thumb, section.q[data-q="qb"] [data-uploads] .file-link').map((el) => [el.getAttribute('title'), el.getAttribute('class').split(' ')[1]]);
  assert.deepEqual([cardTiles(), replyTiles(s, 'w/A1')], [[['shot.png', 'done'], ['run.log', 'uploading']], [['shot.png', 'done'], ['run.log', 'uploading']]]);
  boxes.finish('run.log', false);
  await s.settle();
  assert.equal(s.sent.length, 0, 'an upload that failed sends nothing');
  assert.match(s.sheet().querySelector('section.q[data-q="qb"] .sent-line').textContent, /retrying…/);
  assert.deepEqual(cardTiles()[1], ['run.log: not attached yet, retrying', 'error']);
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('section.q[data-q="qb"] [data-try]') });
  await s.settle();
  assert.deepEqual([boxes.retried.length, cardTiles()[1]], [1, ['run.log: not attached yet, retrying', 'uploading']]);
  boxes.finish('run.log', true);
  await s.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(s.sent.map(([kind, d]) => [kind, d.answers[0].id, d.answers[0].files]))), [['owner-answers', 'qb', [shot, log]]]);

  // X on a failed one gives the question back with its files.
  s.pick('qa');
  boxes.put('q:qa', [boxes.uploading(log)]);
  s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
  await s.settle();
  boxes.finish('run.log', false);
  await s.settle();
  reopen();
  s.page.fire(s.sheet(), 'click', { target: s.sheet().querySelector('section.q[data-q="qa"] [data-unsend]') });
  await s.settle();
  assert.deepEqual([[...s.page.win.BoardAttach.list('q:qa')].map((p) => [p.name, p.status]), s.sent.filter(([kind]) => kind === 'owner-answers').length], [[['run.log', 'error']], 1]);
  s.view.unmount();
});

// docs/adr/2026-11-16-2100-a-question-sets-answers-send-as-one.md
test("a set whose answers each carry files sends once all are up, as one owner-answers with each answer's own files, and its one thread line shows every answer's tiles meanwhile", async () => {
  const s = sheetOnDom();
  await s.settle();
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png' };
  const log = { name: 'run.log', url: 'uploads/2-run.log', type: 'text/plain' };
  const boxes = boxesOn(s.page.win);
  s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
  s.pick('qa');
  s.pick('qb');
  boxes.put('q:qa', [boxes.up(shot)]);
  boxes.put('q:qb', [boxes.uploading(log)]);
  s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
  await s.settle();
  assert.deepEqual([s.sent.length, replyTiles(s, 'w/A1')], [0, [['shot.png', 'done'], ['run.log', 'uploading']]], 'one line, both answers\' tiles, nothing sent yet');
  boxes.finish('run.log', true);
  await s.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(s.sent.map(([kind, d]) => [kind, d.answers.map((a) => [a.id, a.files])]))), [['owner-answers', [['qa', [shot]], ['qb', [log]]]]]);
  s.view.unmount();
});

test('an open card whose lane changes in a repaint comes back closed and forgotten, a card that stays in its lane stays open, and the URL still selects the moved card', async () => {
  const v1 = { ...boardOf([workCard('A1', { lane: 'todo' }), workCard('A2', { lane: 'todo' })]), version: 'v1' };
  const b = boardOnDom({ open: ['w/A1', 'w/A2'], board: v1, threads: { 'w/A1': [], 'w/A2': [] } });
  await b.settle();
  b.page.win.location.hash = '#selectedCard=w%2FA1';
  const card = (id) => b.root.querySelector(`details.item[data-key="w/${id}"]`);
  const lane = (id) => card(id).closest('details.lane').dataset.lane;
  assert.deepEqual([card('A1').open, card('A2').open], [true, true]);
  await b.change({ board: { ...boardOf([workCard('A1', { lane: 'progress' }), workCard('A2', { lane: 'todo' })]), version: 'v2' } });
  await b.settle();
  assert.deepEqual([lane('A1'), card('A1').open, lane('A2'), card('A2').open], ['progress', false, 'todo', true]);
  assert.deepEqual([...b.view.B.state.openItems], ['w/A2']);
  assert.equal(b.page.win.location.hash, '#selectedCard=w%2FA1');
  card('A1').open = true;
  b.page.fire(b.root, 'toggle', { target: card('A1') });
  await b.change({ board: { ...boardOf([workCard('A1', { lane: 'progress' }), workCard('A2', { lane: 'todo' })]), version: 'v3', title: 'T' } });
  assert.equal(card('A1').open, true, 'a card the owner opened after the move stays open');
  b.view.unmount();
});

// docs/adr/2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md
test("a starting course's stalled row says how long it has been quiet, with no Retry", () => {
  const { win, doc } = repoPage(true);
  const stepAt = new Date(NOW).toISOString();
  win.Sidebar.mount({ data: { sites: [], starting: [{ route: 'shop', title: 'Shop', course: true, step: 'starting', stepAt, failed: false, activity: 'running kickflip doctor', stalled: true, quietSince: new Date(NOW - 200_000).toISOString() }] } });
  const aside = doc.getElementById('sidebar');
  assert.match(aside.querySelector('[data-starting="shop"]').textContent, /stalled \(3m\)\s*$/);
  assert.equal(aside.querySelector('[data-start-retry]'), null, 'a stalled course has no Retry');
});

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test("a New board opens as an ordinary board with no start banner, and a board still cloning has no link to open", async () => {
  const stepAt = new Date(Date.now() - 5000).toISOString();
  const fetch = async (url) => {
    const u = new URL(url, 'https://mac.ts.net/');
    if (u.pathname.endsWith('/api/board')) return { ok: true, json: async () => boardOf([]) };
    return { ok: true, json: async () => [] };
  };
  class EventSource {
    static CLOSED = 2;
    constructor() { this.readyState = 1; this.listeners = new Map(); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    close() { this.readyState = EventSource.CLOSED; }
  }
  const cloning = { route: 'cafe', title: 'Cafe', branch: 'main', step: 'cloning', percent: 30, stepAt, askedAt: stepAt, failed: false };
  const { doc } = await shellPage('/shop/', { fetch, EventSource, realBoards: true, sidebarData: { sites: [{ route: 'shop', title: 'Shop', board: true, icon: '' }], starting: [cloning] } });
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  assert.ok(doc.querySelector('.view-board'), 'the route opens as a board');
  assert.equal(doc.querySelector('#startBanner'), null);
  assert.equal(doc.querySelector('.start-banner'), null);
  const row = doc.querySelector('#sidebar [data-starting="cafe"]');
  assert.match(row.textContent, /Cafe\s*cloning \(30%\)$/);
  assert.equal(row.querySelector('a'), null);
});

// docs/adr/2026-11-17-0613-a-search-bar-narrows-the-board-as-you-type.md
const searchBoard = () => boardOf([
  workCard('T-330', { ref: 'T-330', title: 'Search the board', lane: 'progress' }),
  workCard('T-33', { ref: 'T-33', title: 'Fix the header', lane: 'review' }),
  workCard('T-12', { ref: 'T-12', title: 'Board search ranking', phase: 'ready', ticket: { id: 'LIN-7', source: 'linear', url: 'https://linear.app/x/issue/LIN-7' } }),
  workCard('T-40', { ref: 'T-40', title: 'Old search work', lane: 'done', sortAt: '2026-10-30T07:00:00.000Z' }),
  workCard('T-41', { ref: 'T-41', title: 'Unrelated', lane: 'done', sortAt: '2026-10-30T06:00:00.000Z' }),
  newAsk('n1', '2026-10-30T08:00:00.000Z', 'waiting', 'Search should mark words'),
]);
function searchOnDom(opts = {}) {
  const b = boardOnDom({ board: searchBoard(), threads: {}, ...opts });
  const field = () => b.root.querySelector('#searchField');
  const bar = () => b.root.querySelector('#searchBar');
  const type = async (text) => { field().value = text; b.page.fire(b.root, 'input', { target: field() }); await b.settle(); };
  const counts = () => b.root.querySelectorAll('details.lane').map((l) => [l.dataset.lane, l.querySelector(':scope > summary .count').textContent]);
  const shown = () => b.root.querySelectorAll('#newStrip .new-entry, #lanes details.item').map((el) => el.dataset.key);
  const lane = (id) => b.root.querySelector(`details.lane[data-lane="${id}"]`);
  let at = 0;
  const press = (key, ev = {}) => { const e = b.page.fire(b.doc, 'keydown', { key, target: b.doc.body, timeStamp: at += 100, ...ev }); return b.settle().then(() => e); };
  const wait = (ms) => { at += ms; };
  return { ...b, field, bar, type, counts, shown, lane, press, wait };
}

test('the magnifier opens a search bar; typing narrows the New strip and every lane to the cards holding every typed word in their title, key or ticket, any case, each header reading x of y, even 0, with the words marked in the titles', async () => {
  const b = searchOnDom();
  await b.settle();
  assert.equal(b.bar().hidden, true);
  assert.deepEqual(b.counts(), [['new', '1'],['review', '1'], ['progress', '1'], ['todo', '1'], ['done', '2']]);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#searchOpen') });
  await b.settle();
  assert.equal(b.bar().hidden, false);
  assert.equal(b.doc.activeElement, b.field());
  assert.equal(b.field().getAttribute('enterkeyhint'), 'search');

  await b.type('search');
  assert.deepEqual(b.shown(), ['w/n1', 'w/T-330', 'w/T-12', 'w/T-40']);
  assert.deepEqual(b.counts(), [['new', '1 of 1'],['review', '0 of 1'], ['progress', '1 of 1'], ['todo', '1 of 1'], ['done', '1 of 2']]);
  assert.match(b.root.querySelector('details.item[data-key="w/T-330"] .title').innerHTML, /<mark>Search<\/mark> the board/);
  assert.match(b.root.querySelector('details.item[data-key="w/T-12"] .title').innerHTML, /Board <mark>search<\/mark> ranking/);
  assert.match(b.root.querySelector('#newStrip .new-msg').innerHTML, /<mark>Search<\/mark> should mark words/);

  await b.type('BOARD  search');
  assert.deepEqual(b.shown(), ['w/T-330', 'w/T-12'], 'every word, in any order');
  await b.type('t-33');
  assert.deepEqual(b.shown(), ['w/T-33', 'w/T-330'], 'a whole key is any text');
  await b.type('lin-7');
  assert.deepEqual(b.shown(), ['w/T-12'], 'the ticket id');
  await b.type('zzz');
  assert.deepEqual(b.shown(), []);
  assert.deepEqual(b.counts(), [['new', '0 of 1'],['review', '0 of 1'], ['progress', '0 of 1'], ['todo', '0 of 1'], ['done', '0 of 2']]);
  assert.equal(b.root.querySelectorAll('#lanes .empty').length, 0, 'no match is just the 0 counts');
  await b.type('  ');
  assert.deepEqual(b.counts(), [['new', '1'],['review', '1'], ['progress', '1'], ['todo', '1'], ['done', '2']], 'a blank search narrows nothing');
  b.view.unmount();
});

// docs/adr/2026-12-18-2103-every-task-name-on-a-page-goes-through-the-link-seam.md
test('typing the number a title shows keeps the card and marks the number, and the old id it is stored with still finds them', async () => {
  const board = searchBoard();
  board.items.push(workCard('T-50', { ref: '#150', title: 'Named later', lane: 'todo' }), workCard('T-51', { ref: 'T-51', title: 'Wait for T-50 and T-9', lane: 'todo' }));
  board.offBoard = { 'w/T-9': '#109' };
  const b = searchOnDom({ board });
  await b.settle();
  await b.press('/');
  const title = (selector) => b.root.querySelector(`${selector} .title`).innerHTML;
  await b.type('#150');
  assert.deepEqual(b.shown(), ['w/T-50', 'w/T-51'], 'the card itself, and the one whose title shows its number');
  assert.match(title('details.item[data-key="w/T-51"]'), /<mark>#150<\/mark>/);
  await b.type('#109');
  assert.deepEqual(b.shown(), ['w/T-51']);
  assert.match(title('details.item[data-key="w/T-51"]'), /<mark>#109<\/mark>/);
  await b.type('t-9');
  assert.deepEqual(b.shown(), ['w/T-51']);
  b.view.unmount();
});

test('a folded lane opens while it holds matches and folds again after, its stored state untouched; Esc and the × each clear the search and close the bar', async () => {
  const b = searchOnDom({ stored: [['site:board-a:lanes', JSON.stringify({ review: false })]] });
  await b.settle();
  assert.deepEqual([b.lane('review').open, b.lane('done').open], [false, false]);
  await b.press('/');
  await b.type('old');
  assert.deepEqual([b.lane('review').open, b.lane('done').open], [false, true]);
  await b.type('header');
  assert.deepEqual([b.lane('review').open, b.lane('done').open], [true, false]);
  await b.press('Escape', { target: b.field() });
  assert.deepEqual([b.bar().hidden, b.field().value], [true, '']);
  assert.deepEqual([b.lane('review').open, b.lane('done').open], [false, false]);
  assert.equal(b.storage.get('site:board-a:lanes'), JSON.stringify({ review: false }));
  assert.equal(b.root.querySelectorAll('mark').length, 0);

  await b.press('/');
  await b.type('header');
  b.page.fire(b.root, 'click', { target: b.root.querySelector('[data-search-clear]') });
  await b.settle();
  assert.deepEqual([b.bar().hidden, b.field().value, b.shown().length], [true, '', 6]);
  b.view.unmount();
});

test('a pointerdown on the × ends the search before the field blurs, so a phone with the keyboard up needs one tap', async () => {
  const b = searchOnDom();
  await b.settle();
  await b.press('/');
  await b.type('header');
  assert.equal(b.doc.activeElement, b.field());
  const down = b.page.fire(b.root, 'pointerdown', { target: b.root.querySelector('[data-search-clear]') });
  await b.settle();
  assert.equal(down.defaultPrevented, true, 'the field is not blurred by the touch');
  assert.deepEqual([b.bar().hidden, b.field().value, b.shown().length], [true, '', 6]);
  b.view.unmount();
});

test('f twice or / opens the search from outside a text box; not from a field, with a modifier, with f pressed slowly or apart, or once a key went to switch mode', async () => {
  const b = searchOnDom();
  await b.settle();
  const closed = async () => { await b.press('Escape', { target: b.field() }); assert.equal(b.bar().hidden, true); };
  await b.press('f');
  assert.equal((await b.press('f')).defaultPrevented, true);
  assert.deepEqual([b.bar().hidden, b.doc.activeElement], [false, b.field()]);
  await closed();
  assert.equal((await b.press('/')).defaultPrevented, true);
  assert.equal(b.bar().hidden, false);
  assert.equal((await b.press('/', { target: b.field() })).defaultPrevented, false, '/ types in the search itself');
  await closed();

  const box = b.root.appendChild(b.doc.createElement('textarea'));
  const pairs = [
    [['f', { target: box }], ['f', { target: box }], ['/', { target: box }]],
    [['f', { metaKey: true }], ['f', { metaKey: true }], ['/', { ctrlKey: true }]],
    [['f'], ['x'], ['f']],
    [['f'], ['f', { defaultPrevented: true }]],
    [['f'], ['wait'], ['f']],
  ];
  for (const keys of pairs) {
    for (const [key, ev] of keys) if (key === 'wait') b.wait(500); else await b.press(key, ev);
    assert.equal(b.bar().hidden, true, keys.map(([key]) => key).join(' '));
    b.wait(1000);
  }
  b.view.unmount();
});

test('f f over an open sheet focuses the lanes, then opens the search, and the sheet stays open; Escape over a sheet still leaves the search alone', async () => {
  const b = searchOnDom();
  await b.settle();
  const moves = [];
  const lanes = b.root.querySelector('#lanes');
  lanes.focus = () => moves.push('lanes');
  b.field().focus = () => moves.push('field');
  const sheet = b.root.appendChild(b.doc.createElement('dialog'));
  sheet.open = true;
  await b.press('f', { target: sheet });
  assert.equal((await b.press('f', { target: sheet })).defaultPrevented, true);
  assert.deepEqual([moves, b.bar().hidden, sheet.open], [['lanes', 'field'], false, true]);
  const box = sheet.appendChild(b.doc.createElement('textarea'));
  await b.press('Escape', { target: b.field() });
  b.wait(1000);
  await b.press('f', { target: box });
  await b.press('f', { target: box });
  assert.deepEqual([moves.length, b.bar().hidden], [2, true], 'a text box inside the sheet keeps the keys');
  b.view.unmount();
});

test('f f over the New task sheet closes it as Esc does, then opens the search', async () => {
  const b = searchOnDom();
  await b.settle();
  const sheet = b.root.querySelector('#sheet');
  await b.press('n');
  await b.press('n');
  assert.equal(sheet.open, true);
  await b.press('f', { target: sheet });
  await b.press('f', { target: sheet });
  b.page.runTimers(180);
  assert.deepEqual([sheet.open, b.bar().hidden, b.doc.activeElement], [false, false, b.field()]);
  b.view.unmount();
});

test('f f over the shortcuts help closes it as Esc does, then opens the search', async () => {
  const b = searchOnDom();
  await b.settle();
  const help = b.doc.createElement('dialog');
  help.open = true;
  let cancelled = false;
  help.addEventListener('cancel', (e) => { cancelled = true; e.preventDefault(); help.close(); });
  b.doc.querySelector = (sel) => (sel === '#shortcutsSheet' ? help : null);
  await b.press('f', { target: help });
  assert.equal((await b.press('f', { target: help })).defaultPrevented, true);
  assert.deepEqual([cancelled, help.open, b.bar().hidden, b.doc.activeElement], [true, false, false, b.field()]);
  b.view.unmount();
});

test('Enter in the search opens the top match on a desktop, the New strip first, keeping the filter; on a phone Enter hides the keyboard, and a scroll leaves the field focused', async () => {
  const desk = searchOnDom({ width: 1280 });
  await desk.settle();
  await desk.press('/');
  await desk.type('board');
  assert.equal((await desk.press('Enter', { target: desk.field() })).defaultPrevented, true);
  await desk.settle();
  assert.equal(desk.root.querySelector('details.item[data-key="w/T-330"]').open, true);
  assert.match(desk.page.win.location.hash, /selectedCard=w%2FT-330/);
  assert.deepEqual([desk.bar().hidden, desk.field().value, desk.shown()], [false, 'board', ['w/T-330', 'w/T-12']]);
  desk.view.unmount();

  const phone = searchOnDom();
  await phone.settle();
  await phone.press('/');
  await phone.type('board');
  await phone.press('Enter', { target: phone.field() });
  assert.equal(phone.doc.activeElement, null, 'the keyboard hides');
  assert.equal(phone.root.querySelector('details.item[data-key="w/T-330"]').open, false);
  assert.deepEqual([phone.bar().hidden, phone.shown()], [false, ['w/T-330', 'w/T-12']]);
  phone.field().focus();
  const card = phone.root.querySelector('details.item');
  const win = vm.runInContext('window', phone.page.win);
  for (const type of ['pointerdown', 'touchmove', 'wheel', 'scroll']) {
    for (const target of [phone.doc, win]) phone.page.fire(target, type, { target: card });
  }
  assert.equal(phone.doc.activeElement, phone.field(), 'the keyboard stays up');
  assert.deepEqual(phone.shown(), ['w/T-330', 'w/T-12']);
  phone.view.unmount();
});

test('a link to a card the search hides asks to reset filters: yes ends the search and opens the card', async () => {
  const b = searchOnDom({ width: 1280, confirm: true });
  await b.settle();
  await b.press('/');
  await b.type('board');
  b.page.win.location.hash = '#selectedCard=w%2FT-33';
  b.page.fire(vm.runInContext('window', b.page.win), 'hashchange');
  await b.settle();
  assert.deepEqual(b.confirms, ['This task is not currently visible, reset filters?']);
  assert.deepEqual([b.bar().hidden, b.field().value], [true, '']);
  assert.equal(b.root.querySelector('details.item[data-key="w/T-33"]').open, true);
  b.view.unmount();
});

// docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
// A family: T-594 the parent of T-598, T-600 and T-601, T-601 blocked by T-600, T-596 related to T-598; T-610, T-612
// and T-33 linked to nothing.
const linkedBoard = () => {
  const l = (ref) => ({ key: `w/${ref}`, ref });
  return {
    ...boardOf([
      workCard('T-33', { ref: 'T-33', title: 'Fix the header', lane: 'review' }),
      workCard('T-600', { ref: 'T-600', title: 'Reconcile probes each board', lane: 'progress', parent: l('T-594'), blocks: [l('T-601')] }),
      workCard('T-601', { ref: 'T-601', title: 'The hub stream rides the clocks, polls gone', bumpable: true, parent: l('T-594'), blockers: [l('T-600')], blockedBy: [l('T-600')] }),
      workCard('T-610', { ref: 'T-610', title: 'Polls in the colour rule', bumpable: true }),
      workCard('T-612', { ref: 'T-612', title: 'Done keeps its scroll', bumpable: true, bumpedAt: '2026-10-30T09:00:00.000Z' }),
      workCard('T-594', { ref: 'T-594', title: 'Re-audit polling', lane: 'done', sortAt: '2026-10-30T07:00:00.000Z', children: [l('T-598'), l('T-600'), l('T-601')] }),
      workCard('T-598', { ref: 'T-598', title: 'The Polls registry', lane: 'done', sortAt: '2026-10-30T06:00:00.000Z', parent: l('T-594'), related: [l('T-596')] }),
      workCard('T-596', { ref: 'T-596', title: 'Architecture review', lane: 'done', sortAt: '2026-10-30T05:00:00.000Z', related: [l('T-598')] }),
      newAsk('n1', '2026-10-30T08:00:00.000Z', 'waiting', 'Something new'),
    ]),
  };
};
function linkedOnDom(opts = {}) {
  const b = searchOnDom({ board: linkedBoard(), ...opts });
  const menu = () => b.root.querySelector('#cardMenu');
  const more = (ref) => b.root.querySelector(`details.item[data-key="w/${ref}"] button[data-card-menu]`);
  const items = () => (menu().hidden ? null : menu().querySelectorAll('button[role="menuitem"]').map((el) => el.textContent));
  const open = async (ref) => { b.page.fire(b.root, 'click', { target: more(ref) }); await b.settle(); };
  const choose = async (ref, label) => {
    await open(ref);
    b.page.fire(b.root, 'click', { target: menu().querySelectorAll('button[role="menuitem"]').find((el) => el.textContent === label) });
    await b.settle();
  };
  const banner = () => { const el = b.root.querySelector('#linkedBanner'); return el.hidden ? null : el.textContent.trim(); };
  return { ...b, menu, more, items, open, choose, banner };
}

test('a card\'s "…" opens its menu: Bump or Unbump, and Force run, when it can be bumped, Notify me on one not Done, Linked when it has links; a press elsewhere or Esc closes it, a scroll doesn\'t', async () => {
  const b = linkedOnDom();
  await b.settle();
  assert.equal(b.items(), null);
  await b.open('T-601');
  assert.deepEqual([b.items(), b.more('T-601').getAttribute('aria-expanded'), b.menu().dataset.key], [['Bump', 'Force run', 'Notify me', 'Linked'], 'true', 'w/T-601']);
  await b.open('T-601');
  assert.deepEqual([b.items(), b.more('T-601').getAttribute('aria-expanded')], [null, 'false'], 'the "…" again closes it');
  await b.open('T-612');
  assert.deepEqual([b.items(), Boolean(b.root.querySelector('details.item[data-key="w/T-612"] summary button.card-bump'))], [['Unbump', 'Force run', 'Notify me'], true]);
  await b.open('T-598');
  assert.deepEqual(b.items(), ['Linked'], 'Done: not bumpable');
  await b.open('T-33');
  assert.deepEqual(b.items(), ['Notify me'], 'neither bumpable nor linked: Notify me');
  const lanes = b.root.querySelector('#lanes');
  for (const target of [b.doc, vm.runInContext('window', b.page.win)]) b.page.fire(target, 'scroll', { target: lanes });
  await b.settle();
  assert.deepEqual(b.items(), ['Notify me'], 'a scroll the page makes leaves it open');
  b.page.fire(b.doc, 'pointerdown', { target: lanes });
  await b.settle();
  assert.equal(b.items(), null, 'a press on plain space closes it, before any click');
  await b.open('T-598');
  const esc = await b.press('Escape');
  assert.deepEqual([b.items(), esc.defaultPrevented, b.banner()], [null, true, null]);
  b.view.unmount();
});

test("a filter and a chain together show two stacked banners, the filter's under the chain's, each with its own ×", async () => {
  const b = linkedOnDom();
  await b.settle();
  await b.choose('T-594', 'Linked');
  b.view.B.showOnly(['ready']);
  await b.settle();
  const els = b.root.querySelectorAll('#linkedBanner, #filterBanner');
  assert.deepEqual(els.map((el) => [el.id, el.hidden]), [['linkedBanner', false], ['filterBanner', false]]);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#filterBanner [data-filter-end]') });
  await b.settle();
  assert.deepEqual([b.banner(), b.root.querySelector('#filterBanner').hidden], ['Linked to T-594', true], 'ending the filter leaves the chain');
  b.view.unmount();
});

test('Linked shows the card and its direct links only: a banner reads Linked to the card, lanes read x of y, a lane with none of the chain hides, and choosing again on a card in the chain re-roots', async () => {
  const b = linkedOnDom();
  await b.settle();
  await b.choose('T-594', 'Linked');
  assert.deepEqual([b.banner(), b.items()], ['Linked to T-594', null]);
  assert.deepEqual(b.shown(), ['w/n1', 'w/T-600', 'w/T-601', 'w/T-594', 'w/T-598']);
  assert.deepEqual(b.counts(), [['new', '1'], ['progress', '1 of 1'], ['todo', '1 of 3'], ['done', '2 of 3']]);
  assert.equal(b.lane('done').open, true, 'a folded lane holding the chain opens');
  assert.deepEqual(b.root.querySelectorAll('details.item.linked-root').map((el) => el.dataset.key), ['w/T-594']);

  await b.choose('T-600', 'Linked');
  assert.equal(b.banner(), 'Linked to T-600', 'the banner moves, never stacks');
  assert.deepEqual(b.shown(), ['w/n1', 'w/T-600', 'w/T-601', 'w/T-594']);
  assert.equal(b.root.querySelectorAll('#linkedBanner .hold-banner').length, 1);

  b.page.fire(b.root, 'click', { target: b.root.querySelector('#linkedBanner [data-linked-end]') });
  await b.settle();
  assert.equal(b.banner(), null);
  assert.deepEqual(b.counts(), [['new', '1'],['review', '1'], ['progress', '1'], ['todo', '3'], ['done', '3']]);
  assert.equal(b.lane('done').open, false, 'the lane folds again, its stored state untouched');
  b.view.unmount();
});

test('typed search narrows within the chain, the banner staying; Esc in the search ends the search, then Esc ends the chain', async () => {
  const b = linkedOnDom();
  await b.settle();
  await b.choose('T-594', 'Linked');
  await b.press('/');
  await b.type('polls');
  assert.deepEqual(b.shown(), ['w/T-601', 'w/T-598'], 'T-610 holds the word, not the link');
  assert.deepEqual(b.counts(), [['new', '0 of 1'], ['todo', '1 of 3'], ['done', '1 of 3']]);
  assert.equal(b.banner(), 'Linked to T-594');
  await b.press('Escape', { target: b.field() });
  assert.deepEqual([b.bar().hidden, b.banner()], [true, 'Linked to T-594']);
  await b.press('Escape');
  assert.equal(b.banner(), null);
  assert.equal(b.shown().length, 9);
  b.view.unmount();
});

test('a link to a card the chain hides asks to reset filters: yes ends the chain and opens the card', async () => {
  const b = linkedOnDom({ width: 1280, confirm: true });
  await b.settle();
  await b.choose('T-594', 'Linked');
  b.page.win.location.hash = '#selectedCard=w%2FT-610';
  b.page.fire(vm.runInContext('window', b.page.win), 'hashchange');
  await b.settle();
  assert.deepEqual([b.confirms, b.banner()], [['This task is not currently visible, reset filters?'], null]);
  assert.equal(b.root.querySelector('details.item[data-key="w/T-610"]').open, true);
  b.view.unmount();
});

// docs/adr/2026-11-17-1230-search-also-finds-old-done-tasks-in-the-archive.md
test('typing asks the archive for matching Done tasks 250 ms after the last key; they follow the loaded Done cards, count in x of y, page 100 at a time, and clearing drops them', async () => {
  const day = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
  const archive = Array.from({ length: 130 }, (_, n) => workCard(`A${n}`, { ref: `T-${500 + n}`, title: `Old search ${n}`, lane: 'done', sortAt: day(100 + n) }));
  const b = searchOnDom({ board: { ...searchBoard(), doneArchived: 400 } });
  const asked = [];
  b.server.done = (params) => {
    asked.push([params.get('q'), params.get('before')]);
    const from = params.get('before') ? archive.findIndex((c) => `${c.sortAt}|${c.key}` === params.get('before')) + 1 : 0;
    const cards = archive.slice(from, from + 100);
    return { cards, left: archive.length - from - cards.length };
  };
  await b.settle();
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#searchOpen') });
  await b.type('o');
  await b.type('old search');
  assert.deepEqual(asked, [], 'nothing is asked until the typing pauses');
  b.page.runTimers(250);
  await b.settle();
  assert.deepEqual(asked, [['old search', null]], 'one request, for the words as they stand');
  const done = () => b.lane('done');
  const keys = () => done().querySelectorAll('details.item').map((el) => el.dataset.key);
  assert.deepEqual(keys().slice(0, 2), ['w/T-40', 'w/A0'], 'the matches follow the loaded Done cards');
  assert.equal(keys().length, 10);
  assert.equal(done().querySelector(':scope > summary .count').textContent, '101 of 402', 'x counts the matches, y stays the true total');
  assert.equal(done().querySelector('[data-lane-more]').textContent, 'Show more · 121 older tasks');
  for (let i = 0; i < 9; i++) { b.page.fire(b.root, 'click', { target: done().querySelector('[data-lane-more]') }); await b.settle(); }
  assert.equal(done().querySelector('[data-lane-more]').textContent, 'Show more · 31 older tasks', 'the older tasks are the matches past those shown, fetched or not');
  const tap = async () => { b.page.fire(b.root, 'click', { target: done().querySelector('[data-lane-more]') }); await b.settle(); };
  await tap();
  assert.deepEqual(asked.at(-1), ['old search', `${day(199)}|w/A99`], 'the next page pages the matches, past the last one held');
  assert.equal(asked.length, 2);
  await b.type('');
  assert.deepEqual(keys().length, 2, 'clearing drops the fetched matches');
  assert.equal(done().querySelector(':scope > summary .count').textContent, '402');
  b.view.unmount();
});

test('on a phone the search bar is fixed just above the bottom bar, mirroring the desktop, and its shadow no longer paints the status bar', () => {
  const css = boardCss;
  const phone = css.match(/@media \(max-width: 899px\) \{\n  \.search-bar \.search-hint[^]*?\n\}/)[0];
  assert.match(phone, /\.search-bar \{[^}]*position: fixed; top: auto;[^}]*bottom: max\(var\(--app-bottom, 0px\), var\(--kb, 0px\)\);[^}]*left: 0; right: 0;[^}]*border-top: 1px solid var\(--line\); border-bottom: 0; box-shadow: none/);
});

// docs/adr/2026-11-17-2100-a-sent-answer-clears-its-cards-questions-marks-at-once.md
// A card asking `n` questions, as the board draws it: its open questions and a blue Questions button.
const asking = (n) => workCard('T1', { questions: { first: 'q1', open: n, answered: 0, replied: 0, state: 'open' }, action: { kind: 'questions', url: 'questions.html#q1', label: `Answer ${n} questions` } });
const marks = (v) => {
  const card = v.root.querySelector('details.item[data-key="w/T1"]');
  const chip = v.root.querySelector('.pane-chip[data-pane-show="questions"] b')?.textContent;
  return [card.querySelector('.card-open-items') !== null,card.querySelector('.action-row button[data-questions]')?.getAttribute('class').split(' ').includes('asks'), chip];
};

test("sending answers to every open question of a card clears its open questions and its Questions button's blue at once, before the board replies, and counts it out of the questions chip", async () => {
  const gate = { promise: new Promise(() => {}) };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'T1: Search' }], items: [asking(2)], questions: [rowQuestion('q1', 'item:w/T1'), rowQuestion('q2', 'item:w/T1')], at: 'q1', gate });
  await v.settle();
  assert.deepEqual(marks(v), [true, true, '1']);
  v.answer('q1');
  v.answer('q2');
  assert.deepEqual(marks(v), [true, true, '1'], 'answered but not sent');
  await v.send();
  assert.equal(v.sent.length, 1, 'the board has not replied');
  assert.deepEqual(marks(v), [false, false, '0']);
  v.unmount();
});

test("answering one of a card's two open questions leaves its open questions and blue button", async () => {
  const gate = { promise: new Promise(() => {}) };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'T1: Search' }], items: [asking(2)], questions: [rowQuestion('q1', 'item:w/T1'), rowQuestion('q2', 'item:w/T1')], at: 'q1', gate });
  await v.settle();
  v.answer('q1');
  await v.send();
  assert.deepEqual(marks(v), [true, true, '1']);
  v.unmount();
});

test("a send the board refuses brings the card's open questions and blue button back, and one that retries doesn't", async () => {
  const gate = { promise: Promise.resolve(), down: true, refuse: 'It moved on.' };
  const v = questionsOnDom({ topics: [{ id: 'item:w/T1', title: 'T1: Search' }], items: [asking(1)], questions: [rowQuestion('q1', 'item:w/T1')], at: 'q1', gate });
  await v.settle();
  v.answer('q1');
  await v.send();
  assert.match(v.footer('q1'), /retrying…$/);
  assert.deepEqual(marks(v), [false, false, '0']);
  gate.down = false;
  await retried(v);
  assert.deepEqual(marks(v), [true, true, '1']);
  await v.open('item:w/T1');
  assert.match(v.footer('q1'), /refused: It moved on\.$/);
  v.unmount();
});

// docs/adr/2026-10-30-1309-an-unstarted-card-waits-on-its-questions-in-todo.md
test("a Todo card that has had no question shows Questions disabled, titled No questions yet", async () => {
  const cards = [workCard('Q1', { lane: 'todo', questions: undefined })];
  const b = boardOnDom({ open: ['w/Q1'], board: boardOf(cards), threads: {}, confirm: true });
  await b.settle();
  const button = b.root.querySelector('details.item[data-key="w/Q1"] .action-row.workflow button[title="No questions yet"]');
  assert.equal(button.textContent.trim(), 'Questions');
  assert.ok(button.hasAttribute('disabled'));
  assert.equal(button.getAttribute('data-questions'), null);
  b.view.unmount();
});

// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
test("a landing card's glance row reads Verifying in orange with its live line saying what its merge waits on, and Not merged in red", async () => {
  const landing = (id, word, words, more = {}) => workCard(id, { lane: 'progress', builder: { phase: 'verifying', at: minsAgo(6), word, words, progress: words, ...more } });
  const board = { ...boardOf([
    landing('L1', 'Verifying', 'Verifying · waiting to test · #1068 is testing first'),
    landing('L2', 'Verifying', 'Verifying · full tests · 250 tests run, 0 failing'),
    landing('L3', 'Not merged', 'Not merged: 6 tests failed', { phase: 'working', failed: true }),
    landing('L4', 'Verifying', 'Verifying · waiting to test again · #1074 is testing first'),
    landing('L5', null, 'Verifying · rebasing onto main and testing'),
  ]), title: 'Shop', version: 'v1' };
  const wide = boardOnDom({ board, threads: {}, width: 1280 });
  await wide.settle();
  const g = glanceOf(wide.root);
  assert.deepEqual(g.building.map((r) => [r[0], r[1], r[3]]), [
    ['w/L3', 'danger', 'Not merged'],
    ['w/L1', 'notice', 'Verifying'],
    ['w/L2', 'notice', 'Verifying'],
    ['w/L4', 'notice', 'Verifying'],
    ['w/L5', 'notice', 'Verifying'],
  ]);
  assert.equal(g.lanes.find((l) => l[0] === 'progress')[2], 'In Progress4 verifying · 1 blocked');
  const line = (id) => wide.root.querySelector(`details.item[data-key="w/${id}"] summary .line3`);
  assert.match(line('L1').textContent, /^Verifying · waiting to test · #1068 is testing first \(6m\)$/);
  assert.ok(line('L1').classList.contains('in-progress') && !line('L1').classList.contains('refused'));
  assert.ok(line('L3').classList.contains('refused'), 'a failed land reads red');
  assert.match(line('L3').textContent, /^Not merged: 6 tests failed/);
  wide.view.unmount();
});

// docs/adr/2026-11-19-1100-a-board-keeps-its-open-sheets-while-another-shows.md
test("a board left with sheets open reopens them in stack order when it mounts again in the page, and a questions sheet whose questions were answered while away stays closed", async () => {
  const topics = [openQuestion('qa', 'item:w/A1')];
  const r = readerOnDom('plain log text', { topics });
  await r.settle();
  r.tap(r.root.querySelector('a[href="log.html?file=builder-A1-1.log"]'));
  await r.settle();
  // A question opened over the reader stacks on it.
  r.view.B.openQuestionsSheet('item:w/A1');
  await r.settle();
  const remount = async (board) => {
    r.view.unmount();
    const root = r.page.win.document.body.appendChild(new r.root.constructor('div'));
    root.innerHTML = r.page.win.BoardView.markup({ title: 'A' });
    const view = r.page.win.BoardView.create(root, 'https://mac.ts.net/board-a', { signal: () => () => {} });
    Object.assign(r.server, board && { board });
    view.mount();
    await r.settle();
    return { root, view, sheet: (id) => root.querySelector(id) };
  };
  const again = await remount();
  assert.deepEqual([again.sheet('#readerSheet').open, again.sheet('#questionsSheet').open], [true, true], 'both sheets are back');
  assert.equal(again.sheet('#readerSheet').querySelector('.reader-ref').textContent, 'builder-A1-1.log', 'the reader shows its log');
  assert.equal(again.view.B.questionsSheetShows('item:w/A1'), true);
  assert.equal(r.page.win.BoardUI.openSheets().at(-1), again.sheet('#questionsSheet'), 'the questions sheet is on top, as it was');
  r.view = again.view;
  const answered = { ...r.server.board, owner: r.server.board.owner.map((q) => ({ ...q, state: 'answered' })), version: 'v9' };
  const last = await remount(answered);
  assert.deepEqual([last.sheet('#readerSheet').open, last.sheet('#questionsSheet').open], [true, false], 'answered while away: only the reader returns');
  last.view.unmount();
});

// docs/adr/2026-11-22-0300-a-tag-chip-narrows-the-board-under-its-own-banner.md
function taggedOnDom(opts = {}) {
  const board = linkedBoard();
  const tags = { 'w/T-594': ['phone'], 'w/T-598': ['Phone', 'perf'], 'w/T-601': ['phone'], 'w/T-610': ['perf'] };
  for (const it of board.items) if (tags[it.key]) it.tags = tags[it.key];
  const b = linkedOnDom({ board, ...opts });
  const chip = (ref, name) => b.root.querySelector(`details.item[data-key="w/${ref}"] .tag-chip[data-tag-filter="${name}"]`);
  const tagBanner = () => { const el = b.root.querySelector('#tagBanner'); return el.hidden ? null : el.textContent.trim(); };
  return { ...b, chip, tagBanner };
}

test('tapping a tag chip narrows every lane to that tag under its own banner, case-insensitively, without opening the card; the banner\'s × ends it', async () => {
  const b = taggedOnDom();
  await b.settle();
  const before = b.shown();
  const ev = b.page.fire(b.root, 'click', { target: b.chip('T-601', 'phone') });
  await b.settle();
  assert.equal(ev.defaultPrevented, true, 'the tap does not open the card');
  assert.equal(b.tagBanner(), 'Tag: phone · 3 cardsArchive');
  assert.deepEqual(b.shown(), ['w/n1', 'w/T-601', 'w/T-594', 'w/T-598']);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#tagBanner [data-tag-end]') });
  await b.settle();
  assert.deepEqual([b.tagBanner(), b.shown()], [null, before]);
  b.view.unmount();
});

test('a tag banner stacks with the chain and the filter, all intersecting; each × ends only its own, and Esc ends the tag last', async () => {
  const b = taggedOnDom();
  await b.settle();
  await b.choose('T-594', 'Linked');
  b.page.fire(b.root, 'click', { target: b.chip('T-598', 'perf') });
  await b.settle();
  assert.deepEqual([b.banner(), b.tagBanner()], ['Linked to T-594', 'Tag: perf · 2 cardsArchive']);
  assert.deepEqual(b.shown(), ['w/n1', 'w/T-598'], 'in the chain and tagged perf');
  b.page.fire(b.root, 'click', { target: b.chip('T-598', 'Phone') });
  await b.settle();
  assert.equal(b.tagBanner(), 'Tag: Phone · 3 cardsArchive', 'another chip re-roots, never stacks');
  assert.deepEqual(b.shown(), ['w/n1', 'w/T-601', 'w/T-594', 'w/T-598']);
  b.view.B.showOnly(['blocked']);
  await b.settle();
  assert.deepEqual(b.shown(), ['w/n1'], 'the filter narrows further: no tagged card is Blocked');
  assert.equal(b.root.querySelectorAll('#linkedBanner, #tagBanner, #filterBanner').filter((el) => !el.hidden).length, 3);
  b.page.fire(b.root, 'click', { target: b.root.querySelector('#linkedBanner [data-linked-end]') });
  await b.settle();
  assert.notEqual(b.tagBanner(), null, 'ending the chain leaves the tag');
  await b.press('Escape');
  assert.equal(b.tagBanner(), null);
  b.view.unmount();
});

// docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md
test("the tag banner's Archive, or Restore for an archived tag, sends a tag-archive for the card whose chip was tapped, with no confirm", async () => {
  const b = taggedOnDom({ confirm: true });
  await b.settle();
  const button = () => b.root.querySelector('#tagBanner button[data-tag-archive]');
  b.page.fire(b.root, 'click', { target: b.chip('T-594', 'phone') });
  await b.settle();
  assert.equal(button().textContent, 'Archive');
  b.page.fire(b.root, 'click', { target: button() });
  await b.settle();
  b.view.B.state.board.archivedTags = ['Perf'];
  b.page.fire(b.root, 'click', { target: b.chip('T-598', 'perf') });
  await b.settle();
  assert.equal(b.tagBanner(), 'Tag: perf · 2 cardsRestore');
  b.page.fire(b.root, 'click', { target: button() });
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['tag-archive', { key: 'w/T-594', tag: 'phone', on: true }], ['tag-archive', { key: 'w/T-598', tag: 'perf', on: false }]]);
  assert.deepEqual(b.confirms, []);
  b.view.unmount();
});

test("a name in the open card's Tags row opens that tag's banner, whose Archive sends for that card, even a tag behind +N; its × still takes the tag off", async () => {
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1', { bumpable: false, tags: ['one', 'two', 'three'] })]), threads: {}, confirm: true });
  await b.settle();
  const detail = () => b.root.querySelector('details.item[data-key="w/T1"] .detail');
  b.page.fire(b.root, 'click', { target: detail().querySelector('[data-tag-filter="three"]') });
  await b.settle();
  const banner = b.root.querySelector('#tagBanner');
  assert.match(banner.textContent, /Tag: three · 1 card\s*Archive/);
  assert.equal(b.root.querySelector('details.item[data-key="w/T1"]').open, true);
  b.page.fire(b.root, 'click', { target: banner.querySelector('button[data-tag-archive]') });
  await b.settle();
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-chip-remove="three"]') });
  await undoTimePasses(b);
  assert.deepEqual(sentNoIds(b), [['tag-archive', { key: 'w/T1', tag: 'three', on: true }], ['card-tag', { key: 'w/T1', tag: 'three', on: false }]]);
  b.view.unmount();
});

test("an archived tag's name typed in + Add tag opens that tag's banner, whose Restore sends for the open card", async () => {
  const b = boardOnDom({ open: ['w/T1'], board: { ...boardOf([workCard('T1', { bumpable: false })]), archivedTags: ['old'] }, threads: {}, confirm: true });
  await b.settle();
  const detail = () => b.root.querySelector('details.item[data-key="w/T1"] .detail');
  b.page.fire(b.root, 'click', { target: detail().querySelector('button[data-add-open="tags"]') });
  const field = detail().querySelector('[data-add-field="tags"]');
  field.value = 'OLD';
  b.page.fire(b.root, 'input', { target: field });
  b.page.fire(b.root, 'click', { target: detail().querySelector('[data-add-pick="old"]') });
  await b.settle();
  const banner = b.root.querySelector('#tagBanner');
  assert.match(banner.textContent, /Tag: old · 0 cards\s*Restore/);
  assert.deepEqual(sentNoIds(b), [], 'the tap puts no tag on');
  b.page.fire(b.root, 'click', { target: banner.querySelector('button[data-tag-archive]') });
  await b.settle();
  assert.deepEqual(sentNoIds(b), [['tag-archive', { key: 'w/T1', tag: 'old', on: false }]]);
});

test('a link to a card the tag hides asks to reset filters: yes ends the tag and opens the card', async () => {
  const b = taggedOnDom({ width: 1280, confirm: true });
  await b.settle();
  b.page.fire(b.root, 'click', { target: b.chip('T-601', 'phone') });
  await b.settle();
  b.page.win.location.hash = '#selectedCard=w%2FT-33';
  b.page.fire(vm.runInContext('window', b.page.win), 'hashchange');
  await b.settle();
  assert.deepEqual([b.confirms, b.tagBanner()], [['This task is not currently visible, reset filters?'], null]);
  assert.equal(b.root.querySelector('details.item[data-key="w/T-33"]').open, true);
  b.view.unmount();
});

// docs/adr/2026-11-24-0030-hovering-a-task-link-shows-its-title.md
test("hovering a task link with a fine pointer shows that task's title after a delay; a task the page doesn't hold, a touch device, and leaving or scrolling closes it", async () => {
  const b = boardOnDom({ board: boardOf([workCard('B1', { title: 'Ship the thing' })]), threads: {}, width: 1200 });
  await b.settle();
  let fine = true;
  b.page.win.matchMedia = (q) => ({ matches: q.includes('hover: hover') ? fine : false, addEventListener() {}, removeEventListener() {} });
  const shown = [];
  const open = b.page.win.Popup.open;
  b.page.win.Popup.open = (el, anchor, opts) => { shown.push([el.querySelector('span').textContent, anchor]); open(el, anchor, opts); };
  const closed = [];
  b.page.win.Popup.close = () => closed.push(1);
  const linkTo = (key) => { const a = { getAttribute: () => `#selectedCard=${encodeURIComponent(key)}`, contains: (n) => n === a, getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, right: 10 }) }; a.closest = () => a; return a; };
  const hover = (a) => { b.page.fire(b.root, 'pointerover', { target: a }); b.page.runTimers(); };

  const known = linkTo('w/B1');
  hover(known);
  assert.deepEqual(shown.map(([t, a]) => [t, a === known]), [['Ship the thing', true]]);

  b.page.fire(b.root, 'pointerout', { target: known, relatedTarget: null });
  const before = shown.length;
  hover(linkTo('w/missing'));
  assert.equal(shown.length, before, 'a task the page does not hold shows nothing');

  fine = false;
  hover(linkTo('w/B1'));
  assert.equal(shown.length, before, 'a touch device shows nothing');
  fine = true;

  b.page.fire(b.root, 'pointerover', { target: known });
  b.page.fire(b.root, 'pointerout', { target: known, relatedTarget: null });
  b.page.runTimers();
  assert.equal(shown.length, before, 'leaving before the delay shows nothing');

  hover(known);
  const open1 = closed.length;
  b.page.fire(vm.runInContext('window', b.page.win), 'scroll');
  assert.ok(closed.length > open1, 'a scroll closes it');
  b.view.unmount();
});

// docs/adr/2026-11-12-0000-a-topic-pill-tap-keeps-the-page-scroll.md
for (const width of [390, 1280]) {
  test(`at ${width}px a link onto a card scrolls it to the top, whether or not its title row is on screen already`, async () => {
    const b = boardOnDom({ board: boardOf([workCard('T1'), workCard('T2')]), threads: {}, width });
    await b.settle();
    const view = flowOut(b);
    const scrolled = [];
    b.root.constructor.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.dataset.key); };
    const follow = async (hash) => { b.page.win.location.hash = hash; b.page.fire(vm.runInContext('window', b.page.win), 'hashchange'); await b.settle(); };
    view.scrollY = 0;
    await follow('#selectedCard=w%2FT1');
    assert.deepEqual(scrolled, ['w/T1'], 'a card on screen scrolls to the top');
    // The owner scrolls away, which ends the landed card's hold.
    b.page.fire(vm.runInContext('window', b.page.win), 'wheel');
    view.scrollY = 5000;
    await follow('#selectedCard=w%2FT2');
    assert.deepEqual(scrolled, ['w/T1', 'w/T2'], 'a card off screen scrolls into view');
    b.view.unmount();
  });
}

// docs/adr/2026-11-16-0916-the-topmost-card-on-screen-stays-put-through-any-reorder-or-resize.md
for (const width of [390, 1280]) {
  test(`at ${width}px an open card that changes lane stays open while its thread's box has focus, and closes otherwise`, async () => {
    const msgs = [{ at: '2026-10-30T09:00:00.000Z', who: 'claude', text: 'hi' }];
    const b = boardOnDom({ board: boardOf([workCard('T1'), workCard('P1')]), threads: { 'w/T1': msgs, 'w/P1': msgs }, width, open: ['w/T1', 'w/P1'] });
    await b.settle();
    const card = (k) => b.root.querySelector(`details.item[data-key="${k}"]`);
    const box = b.root.querySelector('form[data-reply="w/T1"] textarea');
    box.focus();
    await b.change({ board: boardOf([workCard('T1', { lane: 'progress' }), workCard('P1', { lane: 'progress' })]) });
    assert.deepEqual([card('w/T1').open, card('w/P1').open], [true, false]);
    assert.equal(b.doc.activeElement.closest('form')?.dataset.reply, 'w/T1', 'the box keeps focus');
    b.view.unmount();
  });
}

// docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
const ringOf = (el, ref) => new RegExp(`${ref}<span class="status link-lane (\\w+)"`).exec(el.innerHTML)?.[1];
const withLane = (board, key, lane) => ({ ...board, items: board.items.map((it) => (it.key === key ? { ...it, lane } : it)) });

test('an open thread draws the ring of a card it names in that card\'s new lane when the card moves, with no new line and no reload', async () => {
  const board = boardOf([workCard('A1', { lane: 'progress' }), workCard('B1', { lane: 'todo', ref: 'INT-2' })]);
  const b = boardOnDom({ open: ['w/A1'], board, threads: { 'w/A1': [{ ts: '2026-11-13T09:00:00.000Z', who: 'claude', text: 'Waiting on INT-2.' }] } });
  await b.settle();
  const msgs = () => b.root.querySelector('[data-thread="w/A1"] .msgs');
  assert.equal(ringOf(msgs(), 'INT-2'), 'todo');
  await b.change({ board: withLane(board, 'w/B1', 'review') });
  assert.equal(ringOf(msgs(), 'INT-2'), 'review');
  b.view.unmount();
});

test('a card an open thread does not name moving lanes leaves the thread as it is', async () => {
  const board = boardOf([workCard('A1', { lane: 'progress' }), workCard('B1', { lane: 'todo', ref: 'INT-2' }), workCard('C1', { lane: 'todo', ref: 'INT-3' })]);
  const b = boardOnDom({ open: ['w/A1'], board, threads: { 'w/A1': [{ ts: '2026-11-13T09:00:00.000Z', who: 'claude', text: 'Waiting on INT-2.' }] } });
  await b.settle();
  // The thread's signature changes with every repaint it makes.
  const sig = () => b.root.querySelector('[data-thread="w/A1"]').dataset.sig;
  const drawn = sig();
  assert.ok(drawn);
  await b.change({ board: withLane(board, 'w/C1', 'review') });
  assert.equal(sig(), drawn, 'the thread was not drawn again');
  await b.change({ board: withLane(board, 'w/B1', 'review') });
  assert.equal(ringOf(b.root.querySelector('[data-thread="w/A1"] .msgs'), 'INT-2'), 'review', 'a card it names moving draws it again');
  b.view.unmount();
});

test('the open notes draw the ring of a card they name in that card\'s new lane when the card moves', async () => {
  const r = readerOnDom('log', { notes: { 'w/A1': '# Plan\n\nAfter INT-2.' } });
  await drain(() => r.view.B.state.notesCache.size === 1, "the card's notes load");
  await r.change({ board: { ...r.server.board, items: r.server.board.items.concat(workCard('B1', { lane: 'todo', ref: 'INT-2' })) } });
  r.tap(r.root.querySelector('a[href="notes.html?item=w%2FA1"]'));
  await r.settle();
  r.view.B.state.notesCache.set('w/A1', '# Plan\n\nAfter INT-2.');
  r.view.B.refreshNotes();
  assert.equal(ringOf(r.inSheet('.reader-md'), 'INT-2'), 'todo');
  await r.change({ board: withLane(r.server.board, 'w/B1', 'review') });
  assert.equal(ringOf(r.inSheet('.reader-md'), 'INT-2'), 'review');
  r.view.unmount();
});

test('the open questions sheet draws the ring of a card a question names in that card\'s new lane when the card moves', async () => {
  const base = questionsBoard([openQuestion('qa', 'item:w/A1', { context: 'Blocked on INT-2' })], []);
  const board = { ...base, items: [workCard('A1', { lane: 'progress', questions: { topic: 'item:w/A1', first: 'qa', open: 1, state: 'open' } }), workCard('B1', { lane: 'todo', ref: 'INT-2' })] };
  const s = sheetOnDom({ board });
  await s.settle();
  s.view.B.openQuestionsSheet('item:w/A1');
  await s.settle();
  assert.equal(ringOf(s.sheet(), 'INT-2'), 'todo');
  await s.change({ board: withLane(board, 'w/B1', 'review') });
  assert.equal(ringOf(s.sheet(), 'INT-2'), 'review');
  s.view.unmount();
});

// docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md
// A send's 15 s with no answer: the board is asked at 12 whether it holds it (ui.js sendWithin).
async function unanswered(b) {
  for (const ms of [12_000, 15_000]) {
    b.page.runTimers(ms);
    await b.settle();
  }
}

test("a reply or a Start with no answer in 15 s that the board holds ends as sent, never red; one it doesn't hold retries, and clears once a load of its thread shows its sendId, the send behind it waiting until then", async () => {
  let send = () => new Promise(() => {});
  const b = boardOnDom({ open: ['w/T1', 'w/T2'], board: boardOf([workCard('T1'), workCard('T2')]), threads: { 'w/T1': [], 'w/T2': [] }, send: (...args) => send(...args) });
  await b.settle();
  const form = (key) => b.root.querySelector(`form[data-reply="${key}"]`);
  const tap = async (key, text, intent) => { form(key).querySelector('textarea').value = text; b.page.fire(b.root, 'submit', { target: form(key), submitter: form(key).querySelector(`button[data-intent="${intent}"]`) }); await b.settle(); };
  const late = () => unanswered(b);
  const outbox = () => JSON.parse(b.storage.get(OUTBOX)).map((m) => [m.text || m.intent, b.page.win.BoardUI.stateOf(m).state]);
  const red = (key) => Boolean(b.root.querySelector(`details.item[data-key="${key}"] [data-try]`));

  await tap('w/T1', 'First', 'reply');
  const first = b.sent.at(-1)[1].sendId;
  b.server.recorded = [first];
  b.server.threads['w/T1'] = [{ ts: '2026-10-30T10:06:00.000Z', who: 'love', text: 'First', files: [], sendId: first }];
  await late();
  assert.deepEqual([outbox(), red('w/T1')], [[], false]);

  await tap('w/T2', '', 'build');
  const staged = b.sent.at(-1)[1].sendId;
  await late();
  assert.deepEqual([unsentTaps(b, 'w/T2'), red('w/T2')], [[['Marked as staged', 'retrying']], true], 'the board holds nothing under it yet');
  await tap('w/T2', 'Behind', 'reply');
  assert.deepEqual([outbox(), b.sent.at(-1)[1].sendId], [[['build', 'retrying'], ['Behind', 'retrying']], staged], 'the reply waits behind the failed Start');

  await b.change({ threads: { ...b.server.threads, 'w/T2': [{ ts: '2026-10-30T10:06:00.000Z', who: 'claude', kind: 'command', command: 'staged', request: true, mark: 'Marked as staged', text: 'Marked as staged', sendId: staged }] } });
  assert.deepEqual([outbox(), b.sent.at(-1)[1].text, red('w/T2')], [[['Behind', 'sending']], 'Behind', false], "the thread's staged line clears it, and the reply goes");
  b.view.unmount();
});

test("a New task with no answer in 15 s that the board holds ends as sent; one it doesn't hold reads retrying…, and clears once the board lists its ask under its sendId", async () => {
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: () => new Promise(() => {}) });
  await b.settle();
  const outbox = () => outboxStates(b);
  await askTap(b, 'Fix the header', 'quick');
  b.server.recorded = [b.sent.at(-1)[1].sendId];
  await unanswered(b);
  assert.deepEqual(outbox(), []);

  await askTap(b, 'Fix the footer', 'quick');
  const { sendId } = b.sent.at(-1)[1];
  await unanswered(b);
  assert.deepEqual([outbox(), askOut(b)], [['retrying'], [['Fix the footer', 'retrying…']]]);
  await b.change({ board: boardOf([{ ...newAsk('n1', '2026-10-30T10:06:00.000Z', 'waiting', 'Fix the footer'), ask: { eventId: 'n1', sendId, state: 'waiting', askedAt: '2026-10-30T10:06:00.000Z', text: 'Fix the footer', files: [], canEdit: true } }]) });
  assert.deepEqual(outbox(), []);
  assert.deepEqual(askOut(b), []);
  b.view.unmount();
});

test("a questions sheet's set with no answer in 15 s that the board holds ends as sent; one it doesn't hold reads retrying…, and clears once its card's thread shows the set's sendId", async () => {
  for (const held of [true, false]) {
    const s = sheetOnDom({ gate: { promise: new Promise(() => {}) } });
    await s.settle();
    const sets = () => outboxStates(s, 'site:board-a:answer-sets');
    const answerFoot = () => s.root.querySelectorAll('[data-thread="w/A1"] .msg').find((m) => m.textContent.includes('Question qa?'))?.querySelector('.msg-foot').textContent || '';
    s.page.fire(s.root, 'click', { target: s.line(), button: 0 });
    s.pick('qa', 'A');
    s.page.fire(s.sheet(), 'submit', { target: s.sheet().querySelector('form') });
    await s.settle();
    const sendId = s.sent.at(-1)[1].answers[0].sendId;
    const line = { ts: '2026-11-14T11:00:00.000Z', who: 'love', via: 'questions', kind: 'owner-answer', text: 'Question 1 · Question qa?\n→ A. Yes', files: [], eventId: 'e-qa', status: 'answers submitted', state: 'waiting', sendId };
    if (held) {
      s.server.recorded = [sendId];
      s.server.threads['w/A1'].push(line);
    }
    await unanswered(s);
    if (held) {
      assert.deepEqual(sets(), [], 'held');
      assert.doesNotMatch(answerFoot(), /retrying/);
    } else {
      assert.deepEqual([sets(), /retrying…$/.test(answerFoot())], [['retrying'], true], 'not held');
      await s.change({ threads: { 'w/A1': [...s.server.threads['w/A1'], line] } });
      assert.deepEqual(sets(), [], 'cleared by the thread');
      assert.doesNotMatch(answerFoot(), /retrying/);
    }
    s.view.unmount();
  }
});

test("the Done lane's tally drops a part with a zero count: only merges read 3 merged today, only closings 2 closed today, a grey mark", async () => {
  const done = (id, m, extra = {}) => workCard(id, { lane: 'done', sortAt: minsAgo(m), phase: 'closed', ...extra });
  const tallyOf = async (items) => {
    const wide = boardOnDom({ board: { ...boardOf(items), version: 'v1' }, threads: {}, width: 1280 });
    await wide.settle();
    const row = glanceOf(wide.root).lanes.find((l) => l[0] === 'done');
    wide.view.unmount();
    return row;
  };
  const sha = { commit: { sha: 'abc1234', url: null } };
  assert.deepEqual(await tallyOf([done('A', 5, sha), done('B', 6, sha), done('C', 7, sha)]), ['done', 'quiet', 'Done3 merged today', '3']);
  assert.deepEqual(await tallyOf([done('A', 5), done('B', 6)]), ['done', 'quiet', 'Done2 closed today', '2']);
});

test("a Done row's time counts up on the page's tick with no repaint: the row stays the same element", async () => {
  const wide = boardOnDom({ board: glanceBoard(), threads: {}, width: 1280 });
  await wide.settle();
  const pane = wide.root.querySelector('#boardPane');
  const d1 = pane.querySelector('.glance-landed [data-glance-open="w/D1"]');
  const time = () => d1.querySelector('.glance-end').textContent;
  assert.equal(time(), 'merged 14m ago');
  wide.page.advance(10 * 60_000);
  wide.page.runIntervals(15000);
  assert.equal(time(), 'merged 24m ago');
  assert.equal(pane.querySelector('.glance-landed [data-glance-open="w/D1"]'), d1, 'no redraw');
  wide.view.unmount();
});

// docs/adr/2026-12-01-2200-only-a-send-the-owner-tapped-toasts-when-it-fails.md
for (const onScreen of [true, false]) test(`a refused send left in the outbox by an earlier page says why on its line${onScreen ? '' : ", and in a toast while that isn't on screen"}`, async () => {
  const send = () => { throw Object.assign(new Error('send failed: 400'), { status: 400, reason: 'It moved on.' }); };
  const left = { sendId: 'old-1', key: 'w/T1', kind: 'item-message', text: 'From before', files: [], ts: '2026-10-30T10:00:00.000Z' };
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send, stored: [[OUTBOX, JSON.stringify([left])]] });
  if (onScreen) Object.getPrototypeOf(b.root).getBoundingClientRect = () => ({ top: 10, bottom: 30, left: 10, right: 90, width: 80, height: 20 });
  await b.settle();
  assert.deepEqual(threadLines(b, 'w/T1'), ['From before (refused: It moved on.)']);
  assert.deepEqual(b.root.querySelectorAll('.toast').map((t) => t.textContent), onScreen ? [] : ['Not sent: It moved on.']);
  b.view.unmount();
});

test("a tap made while the board was out of reach is still the owner's: it toasts why when it is refused after the link comes back", async () => {
  let down = true;
  const send = () => { throw down ? Object.assign(new TypeError('Failed to fetch'), { unreachable: true }) : Object.assign(new Error('send failed: 400'), { status: 400, reason: 'It moved on.' }); };
  const b = boardOnDom({ open: ['w/T1'], board: boardOf([workCard('T1')]), threads: { 'w/T1': [] }, send });
  await b.settle();
  const toasts = () => b.root.querySelectorAll('.toast').map((t) => t.textContent);
  b.view.B.linkDown();
  const form = b.root.querySelector('form[data-reply="w/T1"]');
  form.querySelector('textarea').value = 'While away';
  b.page.fire(b.root, 'submit', { target: form, submitter: form.querySelector('button[data-intent="reply"]') });
  await b.settle();
  assert.deepEqual(toasts(), [], 'a try that failed toasts nothing');
  down = false;
  b.view.B.linkUp();
  await b.settle();
  assert.deepEqual([outboxStates(b), toasts()], [['refused'], ['Not sent: It moved on.']]);
  b.view.unmount();
});

test("a 5xx that isn't JSON, the hub's page while a board restarts, is a send out of reach, and one that is JSON is the board's refusal", async () => {
  const code = fs.readFileSync(new URL('../starter/public/claude.js', import.meta.url), 'utf8');
  const sendWith = async (response) => {
    const win = { location: { href: 'http://x/' }, fetch: async () => response };
    vm.runInNewContext(code, { window: win, ...win, document: { currentScript: null }, URL, console });
    return win.ClaudeSite.send('item-message', {}).then(() => null, (e) => e);
  };
  const page = (status) => ({ ok: false, status, json: async () => { throw new SyntaxError('html'); } });
  assert.equal((await sendWith(page(502))).unreachable, true);
  assert.equal((await sendWith(page(400))).unreachable, undefined, 'a 4xx is a refusal');
  const refused = await sendWith({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
  assert.deepEqual([refused.unreachable, refused.reason], [undefined, 'boom']);
  const restarting = await sendWith({ ...page(503), headers: new Headers({ 'x-kickflip-restarting': '1' }) });
  assert.deepEqual([restarting.unreachable, restarting.restarting], [true, true], 'the outbox keeps it, and any other sender knows nothing was done');
});

test("Show more's fetch of older tasks failing reads Couldn’t load. Tap to retry in place, with no toast, and a tap tries again", async () => {
  const day = (n) => new Date(Date.parse('2026-11-04T10:00:00Z') - n * 60000).toISOString();
  const card = (n) => workCard(`D${n}`, { lane: 'done', sortAt: day(n) });
  const b = boardOnDom({ board: { ...boardOf(Array.from({ length: 100 }, (_, n) => card(n))), doneArchived: 30 } });
  b.server.done = () => { throw new Error('down'); };
  await b.settle();
  const lane = () => b.root.querySelector('#lanes details.lane[data-lane="done"]');
  const more = () => lane().querySelector('[data-lane-more]');
  for (let i = 0; i < 10; i++) { b.page.fire(b.root, 'click', { target: more() }); await b.settle(); }
  assert.equal(more().hasAttribute('data-fetch'), true);
  b.page.fire(b.root, 'click', { target: more() });
  await b.settle();
  assert.deepEqual([more().textContent, b.root.querySelectorAll('.toast').length], ['Couldn’t load. Tap to retry', 0]);
  b.view.unmount();
});

// A page opened from its saved copy is 'fresh' before its first load, so land's first-load resend never ran: a New task and a
// reply an earlier visit left in the outbox read sending… for as long as the page stayed open.
for (const answer of [200, 304]) {
  test(`a page opened from its saved copy resends its outbox when the first load answers ${answer}: a New task and a thread reply both go out`, async () => {
    const { storage, localStorage } = memoryStorage();
    const page = fakePage(localStorage);
    const win = /** @type {any} */ (page.win);
    win.indexedDB = memoryIndexedDB();
    const site = 'https://mac.ts.net/board-a';
    const board = { ...boardOf([workCard('A1', { lane: 'progress' })]), version: 1762400000005 };
    win.fetch = async (url) => {
      const u = new URL(url);
      return { ok: true, status: 200, json: async () => (u.pathname.endsWith('/api/board') ? board : u.pathname.endsWith('/api/sync') ? syncOf(board, u.searchParams.get('cards')) : []) };
    };
    const left = win.BoardView.create(new page.El(), site);
    left.mount();
    await drain(() => left.B.state.threadCache.has('w/A1'), 'the board loads');
    left.unmount();
    for (let turn = 0; turn < 50; turn++) await new Promise(setImmediate);

    const outbox = [
      { sendId: 's-ask', kind: 'ask', text: 'Kept', files: [], fields: { quick: true }, ts: '2026-11-13T11:00:00.000Z' },
      { sendId: 's-reply', key: 'w/A1', text: 'Reply', files: [], ts: '2026-11-13T11:01:00.000Z' },
    ];
    storage.set(OUTBOX, JSON.stringify(outbox));
    const sent = [];
    const was = win.ClaudeSite.site;
    win.ClaudeSite.site = (r) => ({ ...was(r), send: async (kind, data) => { sent.push([kind, data.sendId]); return { id: `e${sent.length}`, board: structuredClone(board) }; } });
    const changed = answer === 200 ? { ...board, version: 1762400000006 } : board;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    win.fetch = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/api/board')) {
        await gate;
        if (answer === 304 && opts.headers?.['if-none-match']) return { ok: false, status: 304, json: async () => { throw new Error('a 304 has no body'); } };
        return { ok: true, status: 200, json: async () => structuredClone(changed) };
      }
      if (u.pathname.endsWith('/api/sent')) return { ok: true, status: 200, json: async () => ({ recorded: false }) };
      return { ok: true, status: 200, json: async () => [] };
    };
    const { Element } = miniDom(page.Target, win.document);
    const root = win.document.body.appendChild(new Element('div'));
    root.innerHTML = win.BoardView.markup({ title: 'A' });
    const back = win.BoardView.create(root, site);
    back.mount();
    await drain(() => root.dataset.board === 'fresh', 'the copy paints');
    assert.deepEqual(sent, [], 'nothing goes out before the first load');
    release();
    await drain(() => sent.length === 2, 'both unsent taps go out');
    assert.deepEqual(sent, [['ask', 's-ask'], ['item-message', 's-reply']]);
    back.unmount();
  });
}

test("a failed send in the outbox doesn't hold the ones behind it: the second and third go out while the first reads retrying…, and it goes after them", async () => {
  const sends = heldSends();
  const b = boardOnDom({ board: boardOf([]), threads: {}, send: sends.send });
  await b.settle();
  await askTap(b, 'First', 'quick');
  await askTap(b, 'Second', 'quick');
  await askTap(b, 'Third', 'quick');
  sends.answer(false);
  await b.settle();
  assert.deepEqual(b.sent.map(([, d]) => d.text), ['First', 'Second']);
  sends.answer();
  await b.settle();
  assert.deepEqual(b.sent.map(([, d]) => d.text), ['First', 'Second', 'Third']);
  sends.answer();
  await b.settle();
  const first = b.sent[0][1].sendId;
  assert.deepEqual(askOut(b).filter(([t]) => t === 'First'), [['First', 'retrying…']]);
  assert.deepEqual(JSON.parse(b.storage.get(OUTBOX)).map((m) => m.text), ['First']);
  await retried(b);
  sends.answer();
  await b.settle();
  assert.deepEqual([b.sent.length, b.sent.at(-1)[1].sendId, outboxStates(b)], [4, first, []]);
  b.view.unmount();
});

// docs/adr/2026-12-09-1400-a-card-link-lands-through-one-focuscard-and-the-anchor-holds-it.md
test("a task link always lands: a ticketed card in any lane or past Done's Show more, a New task in the shut New strip, which opens, and a New task the search hides asks to reset it", async () => {
  const done = Array.from({ length: 15 }, (_, i) => workCard(`D${i}`, { lane: 'done', sortAt: `2026-10-${String(29 - i).padStart(2, '0')}T00:00:00.000Z` }));
  const ticketed = workCard('T-1', { ref: '#12', repo: 'o/r', ticket: { id: '#12', url: 'https://github.com/o/r/issues/12' } });
  const filed = { ...newAsk('a1', '2026-10-30T09:00:00.000Z'), ref: '#13', ticket: { id: '#13', url: 'https://github.com/o/r/issues/13' } };
  const b = boardOnDom({ board: boardOf([ticketed, workCard('R1', { lane: 'review' }), workCard('P1', { lane: 'progress' }), ...done, filed, newAsk('a2', '2026-10-30T09:10:00.000Z')]), threads: {}, width: 1280 });
  await b.settle();
  const scrolled = [];
  b.root.constructor.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.dataset.new ? `new:${this.dataset.new}` : this.dataset.key); };
  const follow = async (hash) => { b.page.win.location.hash = hash; b.page.fire(vm.runInContext('window', b.page.win), 'hashchange'); await b.settle(); };
  for (const k of ['T-1', 'R1', 'P1', 'D0', 'D14']) await follow(`#selectedCard=w%2F${k}`);
  assert.deepEqual(scrolled, ['w/T-1', 'w/R1', 'w/P1', 'w/D0', 'w/D14']);
  const group = () => b.root.querySelector('#newStrip details.new-lane');
  group().open = false;
  b.page.fire(b.root, 'toggle', { target: group() });
  await b.settle();
  assert.equal(group().open, false, 'the New strip is shut');
  scrolled.length = 0;
  await follow('#selectedCard=w%2Fa1');
  assert.deepEqual([scrolled, group().open, group().querySelector('.new-entry[data-new="a1"]').classList.contains('tint')], [['new:a1'], true, true]);
  // The search keeps a2's row out of the strip: the link asks to reset it, and the yes lands on the row.
  const field = b.root.querySelector('#searchField');
  field.value = 'nothing-matches';
  b.page.fire(b.root, 'input', { target: field });
  await b.settle();
  assert.equal(b.root.querySelector('#newStrip .new-entry[data-new="a2"]'), null);
  scrolled.length = 0;
  b.answers.confirm = true;
  await follow('#selectedCard=w%2Fa2');
  assert.deepEqual([b.confirms.at(-1), scrolled], ['This task is not currently visible, reset filters?', ['new:a2']]);
  b.view.unmount();
});

test("a board numbered higher draws though the host's clock stepped back, and one numbered lower never does", async () => {
  const numbered = (version, generatedAt, title) => ({ ...boardOf([workCard('A1', { title })]), version, generatedAt });
  const b = boardOnDom({ board: numbered(7, '2026-10-30T10:00:00.000Z', 'First'), threads: {} });
  await b.settle();
  const shows = () => b.root.querySelector('#lanes').textContent;
  await b.change({ board: numbered(8, '2026-10-30T09:00:00.000Z', 'Second') });
  assert.match(shows(), /Second/);
  await b.change({ board: numbered(6, '2026-10-30T11:00:00.000Z', 'Older') });
  assert.match(shows(), /Second/);
  b.view.unmount();
});

// A sidebar as /_hub/sidebar.json and the stream's `sidebar` carry it, its one board titled title.
const stampedSidebar = (stamp, title) => ({ stamp, sites: [{ route: 'shop', title, board: true, icon: '' }] });

test("a sidebar fetch that answers after a newer one was pushed changes nothing: the sidebar, the shell and this device's copy keep the pushed one", async () => {
  let answer;
  let ctx;
  const sources = [];
  class EventSource extends HandSource { constructor() { super(); sources.push(this); } }
  const storage = memoryStorage();
  const { win, doc } = /** @type {any} */ (await shellPage('/shop/', { sidebarData: stampedSidebar(1, 'First'), storage, EventSource,
    fetch: (url) => (url === '/_hub/sidebar.json' ? new Promise((resolve) => { answer = (body) => resolve({ ok: true, json: async () => body }); }) : new Promise(() => {})) }));
  win.AppViews.hub.create = (_root, _siteRoot, given) => { ctx = given; return { B: {}, mount() {}, unmount() {} }; };
  win.AppShell.open('/_hub/');
  await hubSettle();
  ctx.sidebarChanged();
  sources[0].emit('sidebar', stampedSidebar(3, 'Pushed'));
  answer(stampedSidebar(2, 'Slow'));
  await hubSettle();
  assert.equal(JSON.parse(storage.storage.get('hub:sidebar')).stamp, 3);
  assert.match(doc.getElementById('sidebar').textContent, /Pushed/);
  assert.doesNotMatch(doc.getElementById('sidebar').textContent, /Slow/);
  win.AppShell.open('/shop/');
  await hubSettle();
  assert.equal(doc.title, 'Pushed');
});

test("a shell saved with an older sidebar written into it draws this device's newer copy", async () => {
  const storage = memoryStorage([['hub:sidebar', JSON.stringify(stampedSidebar(5, 'Kept'))]]);
  const { doc } = /** @type {any} */ (await shellPage('/shop/', { sidebarData: stampedSidebar(2, 'Saved shell'), storage, fetch: () => new Promise(() => {}) }));
  assert.equal(doc.title, 'Kept');
  assert.match(doc.getElementById('sidebar').textContent, /Kept/);
});
