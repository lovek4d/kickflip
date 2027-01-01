// Where the sidebar's list is scrolled to ([The hub stays at the sidebar's top](../docs/adr/2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md)):
// sidebar.js in node:vm over a stub whose boxes have heights. sidebar-place.test.mjs has the same in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SCRIPTS = ['ui-progress-bar.js', 'ui-icon-text.js', 'ui-page-header.js', 'ui-sidebar.js', 'popup.js', 'sidebar.js']
  .map((file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'));
const DATA = { sites: [{ route: 'a', title: 'A', board: true, icon: '' }] };

const classList = () => {
  const set = new Set();
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on = !set.has(c)) => { if (on) set.add(c); else set.delete(c); } };
};
// A box that scrolls as the browser's does, never past its end.
const scrollBox = (size) => {
  let top = 0;
  return { classList: classList(), get clientHeight() { return size().client; }, get scrollHeight() { return size().scroll; },
    get scrollTop() { return top; }, set scrollTop(v) { top = Math.max(0, Math.min(v, size().scroll - size().client)); } };
};

// A page whose sidebar is 700px high, its top and its list's cards as high as size says; session is the tab's storage.
function page({ rail = false, session = new Map(), size = { top: 100, cards: 2000, window: 800 } } = {}) {
  const heard = [];
  const hear = (type, fn) => heard.push([type, fn]);
  const body = Object.assign(scrollBox(() => ({ client: 700, scroll: size.top + size.cards })), { set innerHTML(_) { draw(); } });
  let list;
  const draw = () => { list = scrollBox(() => (body.classList.contains('sb-short') ? { client: size.cards, scroll: size.cards } : { client: 700 - size.top, scroll: size.cards })); };
  draw();
  const update = { innerHTML: '', replaceWith() {} };
  const parts = { '.sb-body': () => body, '.sb-scroll': () => list, '.sb-update': () => update, '.sb-top': () => ({ offsetHeight: size.top }) };
  const aside = { classList: classList(), style: { setProperty() {} }, addEventListener: hear, querySelector: (sel) => parts[sel]?.() ?? null };
  const el = { classList: classList(), setAttribute() {}, removeAttribute() {} };
  const win = { innerHeight: size.window, navigator: { userAgent: 'Mac' }, localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, v) },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, addEventListener: hear, matchMedia: (q) => ({ matches: rail && q === '(min-width: 900px)', addEventListener() {} }),
    document: { documentElement: el, hidden: false, getElementById: (id) => (id === 'sidebar' ? aside : null), querySelectorAll: () => [], addEventListener: hear } };
  win.window = win;
  vm.createContext(win);
  for (const script of SCRIPTS) vm.runInContext(script, win);
  win.BoardUI.changes = { of: () => null, watch() {} };
  const sidebar = win.Sidebar.mount({ data: DATA });
  const fire = (type) => { for (const [t, fn] of heard) if (t === type) fn({}); };
  return { sidebar, size, body, session, list: () => list, at: () => list.scrollTop, scrollTo(y) { list.scrollTop = y; fire('scroll'); }, leave: () => fire('pagehide') };
}
const END = 1400;

test('the list is at its end the first time the sidebar shows, a drawer and a rail alike, and then keeps its place', () => {
  assert.equal(page({ rail: true }).at(), END);
  const p = page();
  assert.equal(p.at(), END, 'before the drawer opens, so it never shows a scroll');
  p.sidebar.toggle();
  assert.equal(p.at(), END);
  p.scrollTo(300);
  p.sidebar.setData(DATA);
  assert.equal(p.at(), 300, 'a repaint');
  p.sidebar.close();
  p.sidebar.setHere('a');
  p.sidebar.toggle();
  assert.equal(p.at(), 300, 'closed, on another board, and open again');
});

test('a list that grows before the drawer has shown still opens at its end, and one that grows after stays put', () => {
  const p = page();
  p.size.cards = 2500;
  p.sidebar.setData(DATA);
  p.sidebar.toggle();
  assert.equal(p.at(), END + 500);
  p.size.cards = 3000;
  p.sidebar.setData(DATA);
  assert.equal(p.at(), END + 500);
});

test('a reload of the page keeps the place, and opening the app again starts at the end', () => {
  const p = page({ rail: true });
  p.scrollTo(300);
  p.leave();
  assert.equal(page({ rail: true, session: p.session }).at(), 300);
  assert.equal(page({ rail: true }).at(), END);
  const unseen = page();
  unseen.leave();
  assert.equal(unseen.session.size, 0, 'a drawer that never showed has no place to keep');
});

test('the cards stay where they are on screen as the top over them grows and shrinks', () => {
  const p = page({ rail: true });
  p.scrollTo(300);
  p.size.top = 145;
  p.sidebar.setUpdate('ready');
  assert.equal(p.at(), 345);
  p.size.top = 100;
  p.sidebar.setUpdate(null);
  assert.equal(p.at(), 300);
});

test('in a window so short that the top takes over half of it, the whole sidebar scrolls as one, its cards in the same place', () => {
  const p = page({ rail: true, size: { top: 100, cards: 2000, window: 390 } });
  assert.equal(p.body.classList.contains('sb-short'), false);
  p.scrollTo(300);
  p.size.top = 200;
  p.sidebar.setData(DATA);
  assert.deepEqual([p.body.classList.contains('sb-short'), p.body.scrollTop], [true, 400]);
});

test('a list that fits has no place to keep, so it is at its end once it has grown past the screen', () => {
  const p = page({ rail: true, size: { top: 100, cards: 200, window: 800 } });
  p.leave();
  assert.equal(p.session.size, 0);
  p.size.cards = 2000;
  p.sidebar.setData(DATA);
  assert.equal(p.at(), END);
  p.scrollTo(300);
  p.sidebar.setData(DATA);
  assert.equal(p.at(), 300);
});
