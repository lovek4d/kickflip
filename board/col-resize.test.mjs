// The desktop columns drag: the sidebar's edge and the lanes | pane seam (docs/adr/2026-11-10-1600-the-desktop-columns-drag-and-this-device-keeps-their-widths.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`./public/${f}`, import.meta.url), 'utf8');

function load({ stored = {}, width = 1600 } = {}) {
  const store = new Map(Object.entries(stored));
  const vars = {};
  const listeners = {};
  const classes = new Set();
  const said = [];
  const win = {
    innerWidth: width,
    addEventListener: (t, f) => { listeners[t] = f; },
    matchMedia: () => ({ matches: width >= 900 }),
  };
  const doc = {
    documentElement: { style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } }, dataset: {}, classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
    addEventListener: (t, f) => { listeners[`doc:${t}`] = f; },
    dispatchEvent: (e) => said.push(e.type),
  };
  const ctx = { window: win, document: doc, Event, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  ctx.globalThis = ctx;
  vm.runInNewContext(read('col-resize.js'), ctx);
  // A handle pressed, moved through xs and, unless held, let go (or cancelled).
  function drag(col, xs, { end = 'pointerup' } = {}) {
    const on = {};
    const el = { dataset: { col }, classList: { add() {}, remove() {} }, addEventListener: (t, f) => { on[t] = f; }, removeEventListener: (t) => { delete on[t]; } };
    listeners['doc:pointerdown']({ target: { closest: () => el }, button: 0, pointerId: 1, preventDefault() {} });
    for (const x of xs) on.pointermove({ clientX: x });
    if (end) on[end]({ type: end });
  }
  return { api: win.ColResize, vars, store, listeners, win, classes, said, sliver: () => doc.documentElement.dataset.sliver, drag };
}

test('a sidebar width clamps to 220–420px', () => {
  const { api } = load();
  assert.equal(api.clamp('sidebar', 100, 1600, 272), 220);
  assert.equal(api.clamp('sidebar', 300, 1600, 272), 300);
  assert.equal(api.clamp('sidebar', 900, 1600, 272), 420);
});

test('a pane width keeps the lanes and the pane each at 360px or more', () => {
  const { api } = load();
  assert.equal(api.clamp('pane', 100, 1600, 272), 360);
  assert.equal(api.clamp('pane', 5000, 1600, 272), 1600 - 272 - 360);
  assert.equal(api.clamp('pane', 500, 1600, 272), 500);
});

test('a stored width is applied at load and clamped to a narrower window', () => {
  const { vars } = load({ stored: { 'hub:sidebarWidth': '300', 'hub:paneWidth': '900' }, width: 1000 });
  assert.equal(vars['--sb-w'], '300px');
  assert.equal(vars['--pane-w'], '360px');
});

test('no stored width leaves the stylesheet defaults', () => {
  const { vars } = load();
  assert.deepEqual(vars, {});
});

test('setting a width stores it for this device; reset forgets it', () => {
  const { api, vars, store } = load();
  api.set('pane', 600);
  assert.equal(store.get('hub:paneWidth'), '600');
  assert.equal(vars['--pane-w'], '600px');
  api.reset('pane');
  assert.equal(store.has('hub:paneWidth'), false);
  assert.equal(vars['--pane-w'], undefined);
});

test('the CSS reads the widths from the variables, desktop only', () => {
  const style = read('style.css');
  const side = read('sidebar.css');
  assert.match(style, /grid-template-columns: minmax\(0, 1fr\) var\(--pane-w, minmax\(0, 1fr\)\)/);
  assert.match(style, /body\.has-sidebar \{ --sidebar-w: var\(--sb-w, 272px\); \}/);
  assert.match(style, /\.view-board \.fab \{ right: calc\(var\(--pane-w, calc\(50% - var\(--sidebar-w, 0px\) \/ 2\)\) \+ var\(--fab-edge\)\); \}/);
  assert.match(side, /body\.has-sidebar \{ padding-left: var\(--sidebar-w, 272px\); \}/);
  assert.doesNotMatch(side, /272px; \}\n\s*body\.has-sidebar \.sidebar \{ width: 272px/);
  assert.match(style, /\.col-handle \{ display: none; \}/);
});

test('both handles are in the markup and the page loads the helper', () => {
  assert.match(read('app.html'), /class="col-handle"[^>]*data-col="sidebar"/);
  assert.match(read('app.html'), /col-resize\.js/);
  assert.match(read('app.js'), /class="col-handle"[^>]*data-col="pane"/);
});

// docs/adr/2026-12-02-0615-a-drag-past-a-columns-minimum-collapses-it.md
test('dragging the sidebar past its minimum shrinks it to a sliver at the pointer, and only the release collapses it, at its width from before the drag', () => {
  const at220 = load({ stored: { 'hub:sidebarWidth': '300' } });
  at220.drag('sidebar', [220]);
  assert.deepEqual([at220.said, at220.store.get('hub:sidebarWidth')], [[], '220'], 'at the minimum it is a resize');
  const s = load({ stored: { 'hub:sidebarWidth': '300' } });
  s.drag('sidebar', [250, 219, 40], { end: null });
  assert.deepEqual([s.sliver(), s.vars['--sb-w'], s.said], ['sidebar', '40px', []], 'held, it is a sliver and not collapsed');
  const done = load({ stored: { 'hub:sidebarWidth': '300' } });
  done.drag('sidebar', [250, 40]);
  assert.deepEqual([done.said, done.sliver(), done.store.get('hub:sidebarWidth'), done.vars['--sb-w']], [['sidebar-collapse'], undefined, '300', '300px']);
});

test('dragging back out before the release, or a cancelled drag, collapses nothing', () => {
  const back = load();
  back.drag('sidebar', [40, 260]);
  assert.deepEqual([back.said, back.sliver(), back.vars['--sb-w']], [[], undefined, '260px']);
  const cancelled = load({ stored: { 'hub:paneWidth': '500' } });
  cancelled.drag('pane', [1500], { end: 'pointercancel' });
  assert.deepEqual([cancelled.said, cancelled.sliver(), cancelled.classes.has('pane-collapsed'), cancelled.vars['--pane-w']], [[], undefined, false, '500px']);
});

test('dragging the pane past its minimum collapses it on release, the lanes taking the width, and this device remembers it', () => {
  const s = load();
  s.drag('pane', [1300, 1560], { end: null });
  assert.deepEqual([s.sliver(), s.vars['--pane-w'], s.classes.has('pane-collapsed')], ['pane', '40px', false]);
  const done = load();
  done.drag('pane', [1300, 1560]);
  assert.deepEqual([done.classes.has('pane-collapsed'), done.vars['--pane-w'], done.store.get('hub:paneCollapsed'), done.said], [true, '0px', '1', ['pane-collapse']]);
  const min = load();
  min.drag('pane', [1600 - 360]);
  assert.equal(min.classes.has('pane-collapsed'), false, 'at the minimum it is a resize');
  const again = load({ stored: { 'hub:paneCollapsed': '1', 'hub:paneWidth': '500' } });
  assert.deepEqual([again.classes.has('pane-collapsed'), again.vars['--pane-w']], [true, '0px']);
});

test('the toggle collapses the pane and restores it at the centre split, whatever width it had', () => {
  const { api, classes, vars, store } = load({ stored: { 'hub:paneWidth': '500' } });
  api.togglePane();
  assert.deepEqual([classes.has('pane-collapsed'), vars['--pane-w']], [true, '0px']);
  api.togglePane();
  assert.deepEqual([classes.has('pane-collapsed'), vars['--pane-w'], store.has('hub:paneWidth'), store.get('hub:paneCollapsed')], [false, undefined, false, '0']);
});

test('the CSS greys the sliver, hides the collapsed pane and its handle, and draws the toggle grey, from 900px only', () => {
  const style = read('style.css');
  const wide = style.slice(style.indexOf('@media (min-width: 900px) {\n  .split'));
  assert.match(wide, /html\.pane-collapsed :is\(\.board-pane, \.split > \.col-handle\) \{ display: none; \}/);
  assert.match(wide, /html\[data-sliver="pane"\] :is\(\.board-pane, \.sheet\.reader-sheet\) \{[^}]*grayscale\(1\)/);
  assert.match(read('sidebar.css'), /html\[data-sliver="sidebar"\] body\.has-sidebar \.sidebar \{[^}]*grayscale\(1\)/);
  assert.match(style, /\.top \.nav \.pane-toggle \{ display: none;[^}]*color: var\(--muted\)/);
  assert.match(wide, /\.top \.nav \.pane-toggle \{ display: inline-flex; \}/);
  assert.match(wide, /html\.pane-collapsed \.pane-toggle \.pane-fill \{ display: none; \}/);
});
