import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';
import { prototypePage, prototypeStage } from './prototype-page.mjs';

const listeners = [];
const capture = (opts) => opts === true || Boolean(opts?.capture);
class Target {
  addEventListener(type, fn, opts) { listeners.push({ target: this, type, fn, capture: capture(opts) }); }
  removeEventListener(type, fn, opts) {
    const i = listeners.findIndex((l) => l.target === this && l.type === type && l.fn === fn && l.capture === capture(opts));
    if (i >= 0) listeners.splice(i, 1);
  }
}
// What each ResizeObserver still watching calls, which it does on its first look and as a size changes.
const watching = new Set();
class Observer {
  constructor(fn) { this.fn = fn; }
  observe() { watching.add(this.fn); this.fn(); }
  disconnect() { watching.delete(this.fn); }
}
const timers = new Set();
let timerIds = 0;
const stages = [];
function stage() {
  const s = { id: 'stage', innerHTML: '', style: {}, dataset: {}, offsetHeight: 400, boxes: [], cloneNode: () => stage(), replaceWith: (next) => { current = next; },
    querySelectorAll: (sel) => (sel === '*' ? s.boxes : []) };
  stages.push(s);
  return s;
}
let current = stage();
const toastEl = { hidden: true, textContent: '' };
const document = Object.assign(new Target(), {
  documentElement: { dataset: {}, classList: { add() {} } },
  getElementById: (id) => (id === 'stage' ? current : id === 'protoToast' ? toastEl : null),
});
let mounted = null;
const scrolls = [];
Object.assign(globalThis, {
  EventTarget: Target, window: globalThis, parent: globalThis, innerWidth: 1280, innerHeight: 900, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: Observer, requestAnimationFrame: (fn) => fn(), document, scrollY: 250, scrollTo: (...args) => scrolls.push(args),
  setTimeout: () => { timers.add(++timerIds); return timerIds; }, clearTimeout: (id) => timers.delete(id),
  setInterval: () => { timers.add(++timerIds); return timerIds; }, clearInterval: (id) => timers.delete(id),
  PrototypeSwitcher: { startOption: (keys, wanted, initial) => (keys.includes(wanted) ? wanted : initial) },
});
const dir = tempDir('kit-');
globalThis.location = { href: pathToFileURL(path.join(dir, 'prototype-x.stage.html')).href, search: '' };
const load = (file) => vm.runInThisContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
for (const file of ['ui-icon-text.js', 'ui.js','ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-page-header.js', 'ui-icon-text.js', 'ui-sidebar.js', 'ui-hub.js', 'ui-frames.js', 'prototype-kit.js']) load(file);
const kit = globalThis.PrototypeKit;
Object.assign(document, { createElement: () => ({}), head: { append() {} } });
load('prototype-kit-old.js');
const old = globalThis.OldPrototypeKit;

const optionDir = path.join(dir, 'prototypes', 'x');
fs.mkdirSync(optionDir, { recursive: true });
fs.writeFileSync(path.join(optionDir, 'A.js'), `export function render(stage, kit) {
  stage.innerHTML = 'A ' + Object.keys(kit).sort().join(' ');
  document.addEventListener('keydown', function onKey() {});
  window.addEventListener('resize', () => {});
  setInterval(() => {}, 1000);
  kit.on(stage, 'click', () => {});
  return () => { globalThis.cleanedA = (globalThis.cleanedA || 0) + 1; };
}`);
fs.writeFileSync(path.join(optionDir, 'B.js'), 'export async function render(stage) { stage.innerHTML = "B"; }');
fs.writeFileSync(path.join(optionDir, 'D.js'), 'export function render() { throw new Error("no <stage>"); }');
// E and F draw the same page with a scrolled list and a strip; F's strip sits one level deeper.
const boxes = (deep) => `(stage) => {
  const box = (tagName, className, parentElement) => ({ tagName, className, parentElement, scrollTop: 0, scrollLeft: 0 });
  const main = box('MAIN', 'page', stage);
  const lists = [box('UL', 'list', main), box('UL', 'list', main)];
  const wrap = box('DIV', 'wrap', main);
  const strip = box('DIV', 'strip', ${deep} ? wrap : main);
  stage.boxes = [main, ...lists, wrap, strip];
  stage.innerHTML = 'boxes';
}`;
fs.writeFileSync(path.join(optionDir, 'E.js'), `export const render = ${boxes(false)};`);
fs.writeFileSync(path.join(optionDir, 'F.js'), `export const render = ${boxes(true)};`);
const options = [{ key: 'A', label: 'Keys', src: 'prototypes/x/A.js?v=1', file: 'prototypes/x/A.js' }, { key: 'B', label: 'Plain', src: 'prototypes/x/B.js?v=1', file: 'prototypes/x/B.js' },
  { key: 'C', label: 'Missing', src: null, file: 'prototypes/x/C.js' }, { key: 'D', label: 'Broken', src: 'prototypes/x/D.js?v=1', file: 'prototypes/x/D.js' },
  { key: 'E', label: 'Boxes', src: 'prototypes/x/E.js?v=1', file: 'prototypes/x/E.js' }, { key: 'F', label: 'Deeper', src: 'prototypes/x/F.js?v=1', file: 'prototypes/x/F.js' }];

test('each option renders into a fresh stage, the first the URL names, and switching ends what the last option added and keeps the scroll position', async () => {
  const before = listeners.length;
  mounted = kit.stage({ topic: 'x', title: 'X', options });
  const kitListeners = listeners.slice(before);
  await kit.drawn;
  assert.equal(current.innerHTML, 'A esc on toast', 'the kit has no screen of any board');
  assert.equal(document.documentElement.dataset.option, 'A');
  const added = listeners.slice(before + kitListeners.length);
  assert.deepEqual(added.map((l) => [l.target === document ? 'document' : l.target === globalThis ? 'window' : 'stage', l.type]), [['document', 'keydown'], ['window', 'resize'], ['stage', 'click']]);
  assert.equal(timers.size, 1);

  await mounted.render('B');
  assert.equal(globalThis.cleanedA, 1);
  assert.deepEqual(listeners.slice(before), kitListeners);
  assert.equal(timers.size, 0);
  assert.equal(current.innerHTML, 'B');
  assert.notEqual(current, stages[1]);
  assert.equal(current.style.minHeight, '');
  assert.deepEqual(scrolls.at(-1), [0, 250]);

  await mounted.render('C');
  assert.equal(current.innerHTML, '<p class="kit-missing">Option C has no file yet: write public/prototypes/x/C.js, exporting render(stage, kit).</p>');
  await mounted.render('D');
  assert.equal(current.innerHTML, '<p class="kit-missing">Option D failed: no &lt;stage&gt;</p>');
});

// docs/adr/2026-11-05-1302-a-questions-prototypes-open-in-a-full-page-viewer.md
test("a switch keeps each scrolled box inside the option where it was, matched by its place in the stage, as well as the page's scroll", async () => {
  await mounted.render('E');
  const [, , second, , strip] = current.boxes;
  second.scrollTop = 140;
  strip.scrollLeft = 60;
  await mounted.render('E');
  assert.deepEqual(current.boxes.map((b) => [b.scrollTop, b.scrollLeft]), [[0, 0], [0, 0], [140, 0], [0, 0], [0, 60]]);
  assert.deepEqual(scrolls.at(-1), [0, 250]);
  await mounted.render('F');
  assert.deepEqual(current.boxes.map((b) => [b.scrollTop, b.scrollLeft]), [[0, 0], [0, 0], [140, 0], [0, 0], [0, 0]]);
  await mounted.render('B');
  assert.equal(current.innerHTML, 'B');
});

// docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md
test('one file of every option is drawn once and told which shows, now and at each switch; its listeners and timers stay, and a box swapped in scrolls where the one in its place was', async () => {
  fs.writeFileSync(path.join(optionDir, 'design.js'), `export async function render(stage, kit) {
    const box = (className) => ({ tagName: 'UL', className, parentElement: stage, scrollTop: 0, scrollLeft: 0 });
    const shared = box('shared');
    globalThis.drawn = { times: (globalThis.drawn?.times || 0) + 1, heard: [], shared };
    document.addEventListener('keyup', () => {});
    setInterval(() => {}, 1000);
    await null;
    kit.onOption((key) => { globalThis.drawn.heard.push([key, stage.dataset.option]); stage.boxes = [shared, box('part')]; });
    kit.onOption(() => { if (globalThis.breaks) throw new Error('breaks'); });
  }`);
  const design = (src) => ({ topic: 'x', title: 'X', design: 'design.js', options: ['A', 'B'].map((key) => ({ key, label: key, src, file: 'prototypes/x/design.js' })) });
  current = stage();
  const el = current;
  const { render } = kit.stage(design('prototypes/x/design.js?v=1'));
  await render('A');
  const { drawn } = /** @type {any} */ (globalThis);
  const [listening, running] = [listeners.length, timers.size];
  el.boxes[0].scrollTop = 30;
  el.boxes[1].scrollTop = 140;
  const swapped = el.boxes[1];
  await render('B');
  assert.equal(document.documentElement.dataset.option, 'B');
  assert.deepEqual([drawn.times, drawn.heard, current], [1, [['A', 'A'], ['B', 'B']], el]);
  assert.deepEqual([listeners.length, timers.size], [listening, running]);
  assert.notEqual(el.boxes[1], swapped);
  assert.deepEqual(el.boxes.map((b) => b.scrollTop), [30, 140]);

  // One that throws at a switch leaves the page as it is.
  const { error } = console;
  const errors = [];
  console.error = (e) => errors.push(e.message);
  globalThis.breaks = true;
  try { await render('A'); } finally { console.error = error; delete globalThis.breaks; }
  assert.deepEqual([errors, drawn.heard.at(-1), el.boxes.length], [['breaks'], ['A', 'A'], 2]);

  current = stage();
  await kit.stage(design(null)).render('B');
  assert.equal(current.innerHTML, '<p class="kit-missing">This prototype has no file yet: write public/prototypes/x/design.js, exporting render(stage, kit).</p>');
});

// docs/adr/2027-01-01-0510-a-prototype-is-drawn-once-its-frame-has-a-size.md
test('a stage in a frame with no size yet draws nothing until the frame has one, and then the option asked for by then', async () => {
  fs.writeFileSync(path.join(optionDir, 'sized.js'), 'export function render(stage, kit) { kit.onOption((key) => { stage.innerHTML = `${key} at ${innerWidth}`; }); }');
  const design = { topic: 'x', title: 'X', design: 'sized.js', options: ['A', 'B'].map((key) => ({ key, label: key, src: 'prototypes/x/sized.js?v=1', file: 'prototypes/x/sized.js' })) };
  const files = { topic: 'x', title: 'X', options: options.slice(1, 2) };
  for (const [data, asked, want] of [[design, 'B', 'B at 390'], [files, 'B', 'B']]) {
    Object.assign(globalThis, { innerWidth: 0, innerHeight: 0 });
    current = stage();
    const done = kit.stage(data).render(asked);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(current.innerHTML, '');
    Object.assign(globalThis, { innerWidth: 390, innerHeight: 700 });
    for (const report of [...watching]) report();
    await done;
    assert.equal(current.innerHTML, want);
  }
});

test('a link or form in the stage never navigates or sends, and toasts unless the option showed its own toast', () => {
  const fire = (type, target, between = () => {}) => {
    const e = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const l of listeners.filter((x) => x.target === document && x.type === type && x.capture)) l.fn(e);
    between();
    for (const l of listeners.filter((x) => x.target === globalThis && x.type === type && !x.capture)) l.fn(e);
    return e;
  };
  const inStage = (match) => ({ closest: (sel) => (match(sel) ? { getAttribute: () => 'questions.html' } : null) });
  const link = inStage((sel) => sel === '#stage a[href]');
  assert.equal(fire('click', link).defaultPrevented, true);
  assert.deepEqual([toastEl.hidden, toastEl.textContent], [false, 'Prototype: this link opens questions.html']);
  fire('click', link, () => kit.toast('Opens Hub.'));
  assert.equal(toastEl.textContent, 'Opens Hub.');
  fire('click', inStage((sel) => sel === '#stage [data-kit-inert]'));
  assert.equal(toastEl.textContent, 'Prototype: nothing happens here.');
  assert.equal(fire('submit', inStage((sel) => sel === '#stage form')).defaultPrevented, true);
  assert.equal(toastEl.textContent, 'Prototype: nothing is sent.');
  toastEl.textContent = '';
  assert.equal(fire('click', inStage(() => false)).defaultPrevented, false);
  assert.equal(toastEl.textContent, '');
});

// docs/adr/2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md
test("the old kit still draws the sidebar, Hub page, cards and a sheet for the prototypes that call them", () => {
  const data = old.fake.sidebar();
  assert.equal(old.sidebar(data, { here: 'hub-orchestrator' }), `<aside class="sidebar kit-sidebar" aria-label="Boards">${globalThis.BoardUI.sidebar(data, { here: 'hub-orchestrator' })}</aside>`);
  assert.match(old.sidebar(data, { switching: true, head: true, height: 500 }), /^<aside class="sidebar kit-sidebar kit-head ks-on" aria-label="Boards" style="height:500px">/);
  const usage = old.fake.usage({ claude: [10, 66], codex: null });
  assert.deepEqual(Object.keys(usage), ['claude']);
  assert.equal(usage.claude.seven_day.used_percentage, 66);
  const hub = old.hub({ usage, afterUsage: '<section id="mine"></section>', settings: [['rules', 'Rules', '1 rule']] });
  assert.ok(hub.startsWith('<div class="hub-view view-hub kit-hub"><header class="top">'));
  assert.ok(hub.includes(`${globalThis.HubUI.usageCard(usage)}<section id="mine"></section><h2 class="label">Health</h2>`));
  assert.doesNotMatch(hub, /Backend Audit|<h2 class="label">(Boards|Pages)/);
  assert.match(hub, /<button type="button" class="hub-setting" data-setting="rules" data-kit-inert aria-haspopup="dialog">/);
  assert.doesNotMatch(old.hub({ header: false, usageCard: '<div id="card"></div>' }), /<header|u-block/);
  const cards = old.cards();
  assert.deepEqual([...cards.matchAll(/data-lane="(\w+)"/g)].map((m) => m[1]), ['review', 'progress', 'todo']);
  assert.match(cards, /<details class="item" data-key="w\/C0"><summary class="work"><span class="status review"><\/span><div class="title-wrap">/);
  assert.doesNotMatch(old.cards(old.fake.items(), { lanes: false }), /data-lane/);
  assert.match(old.sheet('<p>Body</p>', { title: 'New <task>' }), /<section class="kit-sheet" role="group" aria-label="New &lt;task&gt;"><div class="sheet-head"><h2>New &lt;task&gt;<\/h2>[\s\S]*<div class="kit-sheet-body"><p>Body<\/p><\/div>/);
});

// docs/adr/2026-12-30-1758-a-frame-shows-once-its-page-has-loaded.md
test("the viewer's stage frame is unseen until its page loads", () => {
  const frame = Object.assign(new Target(), { attrs: new Set(), setAttribute() {}, toggleAttribute(k) { this.attrs.add(k); }, removeAttribute(k) { this.attrs.delete(k); },
    contentWindow: { get location() { throw new Error('a sandboxed frame'); }, postMessage() {} } });
  Object.assign(document, { createElement: () => frame });
  globalThis.PrototypeSwitcher.mount = () => ({});
  kit.start({ topic: 'x', title: 'X', options });
  assert.ok(frame.attrs.has('data-loading'));
  for (const l of listeners.filter((x) => x.target === frame && x.type === 'load')) l.fn();
  assert.ok(!frame.attrs.has('data-loading'), 'a page it cannot read has arrived');
});

// docs/adr/2026-12-23-0201-the-prototype-pages-take-the-apps-file-list.md
// docs/adr/2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md
// docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md
test("the filled viewer and stage load every stylesheet app.html does, in its order, and its scripts, the late ones too: the viewer always, the stage only what its record has; a new one's has nothing of the board's look", async () => {
  const app = fs.readFileSync(new URL('./public/app.html', import.meta.url), 'utf8');
  const styles = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([^"]+)">/g)].map((m) => m[1]);
  const scripts = [...app.matchAll(/<script src="\/_hub\/app\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(app.includes(' data-late></script>') && styles.length && scripts.length);
  const proto = { topic: 't', title: 'T', options: [] };
  const site = tempDir('kit-page-');
  const own = ['prototype-switcher.js', 'pull-relay.js', 'prototype-kit.js'];
  const plain = await prototypeStage(site, { ...proto, scripts: 'none' });
  for (const { html, wanted, look = styles } of [
    { html: await prototypePage(site, { ...proto, scripts: 'none' }), wanted: [...scripts, 'prototype-switcher.js', 'prototype-kit.js'] },
    { html: plain, wanted: own, look: [] },
    { html: await prototypeStage(site, { ...proto, scripts: 'none', styles: 'board' }), wanted: own },
    { html: await prototypeStage(site, { ...proto, scripts: 'board' }), wanted: [...scripts, ...own] },
    { html: await prototypeStage(site, proto), wanted: [...scripts, 'prototype-kit-old.js', ...own] },
  ]) {
    const linked = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
    const loaded = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    assert.deepEqual(linked, look);
    assert.doesNotMatch(html, /\{\{\w/);
    assert.deepEqual(loaded, wanted);
    for (const file of [...linked, ...loaded]) {
      assert.ok(['./public/', '../starter/public/', '../shared/'].some((root) => fs.existsSync(new URL(root + file, import.meta.url))), file);
    }
  }
  assert.doesNotMatch(plain, /var\(--|color-scheme|board look--|\.board-pane|class="toast"/);
});
