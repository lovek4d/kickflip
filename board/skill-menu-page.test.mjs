// [Typing / and a letter lists the skills, best match next to the box](../docs/adr/2026-12-24-0150-typing-a-slash-and-a-letter-lists-the-skills.md)
// The skill menu in headless Chrome, at phone and desktop widths, in a thread's reply box and New task's: the board's
// real scripts and styles over what a fixture board's server answers, driven with real keys, clicks and touches. With
// KICKFLIP_SHOTS naming a folder, the main states are also saved there as PNGs to look at.
import { home } from '../shared/scratch-home.mjs';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const shared = fileURLToPath(new URL('../shared/', import.meta.url));

// The board's scripts and styles in app.html's order, but the shell, which the page mounts the board in place of, and
// attach.js, which the page stubs.
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);

const LONG = `${'Reads every document in the folder and says what each one holds. '.repeat(18)}The end.`;
const ANSWER = {
  skills: ['tdd', 'triage', 'research', 'doctor', 'grill-me', 'improve-architecture', 'tools:review', 'tools:docs', 'code-review', 'prototype', 'run', ...Array.from({ length: 14 }, (_, i) => `extra-${String.fromCharCode(97 + i)}`)],
  descriptions: { research: 'Investigate a question.', 'tools:review': 'Review <b>a branch</b>.', 'tools:docs': LONG, 'grill-me': 'A relentless interview.' },
};

/** @type {{server: http.Server, settled: () => Promise<any>, close: () => Promise<any>}} */
let board;
/** @type {http.Server} */
let pages;
let url = '';
const listening = (server) => /** @type {import('node:net').AddressInfo} */ (server.address()).port;

// Runs in the page: mounts the board over the fixture server's answer. skills is what api/skills gives, null for a
// failure; asked counts the times it was asked, and sent holds each event the page sends.
function mount(answer, skills) {
  const win = /** @type {any} */ (window);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  Object.assign(win, { skills, asked: 0, sent: [] });
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    if (p.endsWith('/api/skills')) { win.asked++; return win.skills ? json(win.skills) : json({ error: 'no list' }, 409); }
    return json(p.endsWith('/api/board') ? answer : p.endsWith('/api/thread') ? [] : p.endsWith('/api/sync') ? { threads: {}, notes: {}, questions: {} } : { cards: [], left: 0 });
  };
  // A send is answered with the board, as the real one does: any other answer is a failed send, which goes again.
  const send = async (kind, data) => { win.sent.push([kind, data]); return { board: answer }; };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send, events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: answer.title });
  win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true }).mount();
}

before(async () => {
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const at = new Date(Date.now() - 3600_000).toISOString();
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, github: 'o/r', cmd: ['node', path.join(pub, '..', 'server.mjs'), site] } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'owner.json'), { topics: [], items: [] });
  write(path.join(site, 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'B1', title: 'feat: checkout shows the saved address', created: at, lane: 'todo', lane_at: at, phase: 'discussing' }] });
  const { startServer } = await import('./server.mjs');
  const options = { site, signedIn: () => true };
  board = await startServer(options);
  await board.settled();
  const answer = await (await fetch(`http://127.0.0.1:${listening(board.server)}/api/board`)).json();
  const literal = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})(${literal(answer)}, ${literal(ANSWER)})</script></body></html>`;
  pages = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url || '/', 'http://x').pathname);
    if (name === 'page.html') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    const file = [pub, shared].map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { pages.listen(0, '127.0.0.1', () => ok(null)); });
  url = `http://127.0.0.1:${listening(pages)}/page.html`;
});
after(async () => { pages.close(); await board.close(); });

// Runs in the page. → the box at selector: its value and caret, and the menu over it, null when none is open: each row's
// name top to bottom, the selected one with its description, the no-match line, where it lies, whether it is scrolled to
// its bottom, whether the selected row's name shows, and any words cut or past the screen. steps: whether the request
// row and the send buttons show.
function look(selector) {
  const box = /** @type {HTMLTextAreaElement} */ (document.querySelector(selector));
  const menu = /** @type {HTMLElement} */ (document.querySelector('.skill-menu:popover-open'));
  const shows = (s) => Boolean(box.form?.querySelector(s)?.getClientRects().length);
  const at = (/** @type {Element} */ el) => { const { top, bottom, left, right } = el.getBoundingClientRect(); return { top, bottom, left, right }; };
  const zone = at(/** @type {Element} */ (box.closest('.dz')));
  // The page's scroll, then that of each thing holding the box.
  const scrolls = [/** @type {Element} */ (document.scrollingElement).scrollTop];
  for (let el = box.parentElement; el && el !== document.documentElement; el = el.parentElement) scrolls.push(el.scrollTop);
  const seen = { value: box.value, caret: box.selectionStart, focused: document.activeElement === box, zone, scrolls, steps: [shows('.request-row'), shows('.send-actions')], wide: document.documentElement.scrollWidth - innerWidth };
  if (!menu) return { ...seen, menu: null };
  const nameOf = (row) => row.querySelector('.add-name').firstChild.parentNode.cloneNode(true);
  const rows = [...menu.querySelectorAll('.add-hit')].map((row) => { const name = nameOf(row); const about = name.querySelector('.add-sub'); about?.remove(); return { name: name.textContent, about: about?.textContent ?? null, hot: row.classList.contains('hot') }; });
  const hot = menu.querySelector('.hot');
  const box2 = at(menu);
  return {
    ...seen,
    menu: {
      names: rows.map((r) => r.name), hot: rows.filter((r) => r.hot).map((r) => [r.name, r.about]), others: rows.filter((r) => !r.hot && r.about !== null).length,
      note: menu.querySelector('.add-note')?.textContent ?? null, ...box2,
      atBottom: menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 1,
      nameShown: !hot || (at(hot).top >= box2.top - 1 && at(hot).top < box2.bottom),
      cut: menu.scrollWidth > menu.clientWidth, inScreen: box2.top >= 0 && box2.left >= 0 && box2.right <= innerWidth,
      onTop: menu.contains(document.elementFromPoint((box2.left + box2.right) / 2, box2.bottom - 8)),
    },
  };
}

// A tab with the board mounted at width × height, and what drives it.
async function openPage(width, height) {
  const tab = await openTab(chrome.port);
  const ev = async (expression) => {
    const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
    return result.value;
  };
  const settle = () => ev('new Promise((ok) => { let n = 2; const f = () => (n-- ? requestAnimationFrame(f) : ok(1)); f(); })');
  const phone = width < 900;
  await tab.cdp('Page.enable');
  // Never mobile: its viewport can go back to the page's top by itself just after a script's scroll.
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: shots ? 2 : 1, mobile: false });
  if (phone) await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
  await tab.cdp('Page.navigate', { url });
  await loaded;
  await ev(`new Promise((ok) => { const drawn = () => document.querySelector('#lanes details.item') && ok(1); new MutationObserver(drawn).observe(document, { childList: true, subtree: true }); drawn(); })`);
  const KEYS = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, Enter: 13, Tab: 9, Escape: 27 };
  const key = async (name, modifiers = 0) => {
    const press = { key: name, code: name, windowsVirtualKeyCode: KEYS[name], modifiers };
    await tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...press, ...(name === 'Enter' ? { text: '\r' } : {}) });
    await tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...press });
    await settle();
  };
  // Letters as typed, one input event each.
  const type = async (words) => { for (const text of words) await tab.cdp('Input.insertText', { text }); await settle(); };
  const tap = async (selector, last = false) => {
    const at = await ev(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(selector)})].at(${last ? -1 : 0}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 12 }; })()`);
    if (phone) {
      // The click a touch makes comes a moment after it.
      await ev(`void (window.clicked = new Promise((ok) => document.addEventListener('click', () => ok(1), { capture: true, once: true })))`);
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await tab.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await ev('clicked');
    } else for (const kind of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type: kind, ...at, button: 'left', clickCount: 1 });
    await settle();
  };
  // A finger put down on the middle of selector and left there.
  const press = async (selector) => {
    const at = await ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await tab.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await settle();
  };
  // One finger from (x, y) moving by dy and held still before it lifts, so nothing coasts.
  const drag = async ({ x, y }, dy) => {
    const start = Date.now() / 1000;
    const send = (type, ms, ...at) => tab.cdp('Input.dispatchTouchEvent', { type, timestamp: start + ms / 1000, touchPoints: at.map((to) => ({ x, y: to, id: 1 })) });
    await send('touchStart', 0, y);
    for (let i = 1; i <= 8; i++) await send('touchMove', i * 16, y + (dy * i) / 8);
    await send('touchEnd', 8 * 16 + 100);
    await settle();
  };
  const clear = async (selector, words = '', caret = words.length) => {
    await ev(`(() => { const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.value = ${JSON.stringify(words)}; box.setSelectionRange(${caret}, ${caret}); box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await settle();
  };
  const shot = async (name) => {
    if (!shots) return;
    const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  };
  const resize = async (to) => { await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: to, deviceScaleFactor: shots ? 2 : 1, mobile: false }); await settle(); };
  return { ev, settle, key, type, tap, press, drag, clear, shot, phone, resize, see: (selector) => ev(`(${look})(${JSON.stringify(selector)})`), close: () => tab.close() };
}

const REPLY = 'form[data-reply="shop/B1"] textarea';
const ASK = '#askText';
const OPEN = {
  [REPLY]: async (p) => { await p.ev(`document.querySelector('#lanes details.item[data-key="shop/B1"] > summary').click()`); await p.settle(); },
  [ASK]: async (p) => { await p.ev(`document.querySelector('#compose').click()`); await p.settle(); await p.ev(`Promise.all(document.querySelector('#sheet').getAnimations().map((a) => a.finished)).then(() => 1)`); },
};

// Each case has its own tab, so they run beside each other.
describe('the skill menu', { concurrency: 3, skip: !chromeInstalled }, () => {
for (const [width, height] of [[390, 844], [1280, 900]]) for (const [name, box] of [['the reply box', REPLY], ['New task', ASK]]) {
  test(`at ${width}px ${name} lists the skills from the first letter after /, best match next to the box`, async () => {
    const p = await openPage(width, height);
    const see = () => p.see(box);
    try {
      await OPEN[box](p);
      await p.clear(box);
      await p.type('/');
      assert.equal((await see()).menu, null, 'a bare / shows nothing');
      await p.type('r');
      const r = await see();
      // Those that start with r, or whose part after "plugin:" does, are nearest the box, A to Z from it; then those holding it.
      assert.deepEqual(r.menu.names.slice(-3), ['/run', '/tools:review', '/research']);
      assert.deepEqual(r.menu.names.slice(0, -3).reverse(), ['/code-review', '/doctor', ...'abcdefghijklmn'.split('').map((c) => `/extra-${c}`), '/grill-me', '/improve-architecture', '/prototype', '/triage']);
      assert.deepEqual([r.menu.hot, r.menu.others], [[['/research', 'Investigate a question.']], 0], 'the best match alone is selected and described');
      assert.deepEqual([r.menu.atBottom, r.menu.cut, r.menu.inScreen, r.menu.onTop, r.wide <= 0], [true, false, true, true, true]);
      assert.ok(Math.abs(r.zone.top - r.menu.bottom - 4) <= 1, `the menu's foot (${r.menu.bottom}) sits on the box (${r.zone.top})`);
      assert.deepEqual(r.steps, [true, true], 'the buttons stay');
      await p.shot(`${box === ASK ? 'new' : 'reply'}-1-r`);

      await p.type('ev');
      const rev = await see();
      assert.deepEqual(rev.menu.names, ['/code-review', '/tools:review']);
      assert.deepEqual(rev.menu.hot, [['/tools:review', 'Review <b>a branch</b>.']], 'a description is text');
      assert.deepEqual([rev.zone.top, rev.menu.bottom], [r.zone.top, r.menu.bottom], 'the box and the foot stay put');
      assert.ok(rev.menu.top > r.menu.top, 'it shrinks from the top');

      // Up goes to the next best match, Down back, wrapping round, and a skill with no description shows its name alone.
      await p.key('ArrowUp');
      const up = await see();
      assert.deepEqual([up.menu.hot, up.menu.others, up.menu.bottom, up.caret], [[['/code-review', null]], 0, r.menu.bottom, 4]);
      await p.key('ArrowUp');
      assert.deepEqual((await see()).menu.hot[0][0], '/tools:review');
      await p.key('ArrowDown');
      assert.deepEqual((await see()).menu.hot[0][0], '/code-review');
      await p.key('ArrowDown');
      await p.key('Enter');
      const picked = await see();
      assert.deepEqual([picked.value, picked.caret, picked.focused, picked.menu, picked.steps], ['/tools:review ', 14, true, null, [true, true]]);
      assert.deepEqual(await p.ev('sent'), [], 'Enter picked and sent nothing');
      await p.type('the last branch');
      assert.equal((await see()).menu, null, 'words after the name keep it shut');

      // Words already there stay, after the caret.
      await p.clear(box, '/gri the flow\nBeans', 4);
      await p.key('Tab');
      const kept = await see();
      assert.deepEqual([kept.value, kept.caret, kept.focused], ['/grill-me the flow\nBeans', 10, true]);
      await p.clear(box, '/gri', 4);
      await p.key('ArrowLeft');
      assert.equal((await see()).menu.names.at(-1), '/grill-me', 'the letters before the caret are what counts');

      // Escape closes the menu alone and keeps the words; the next letter opens it again.
      await p.clear(box, '/gri');
      await p.key('Escape');
      const shut = await see();
      assert.deepEqual([shut.menu, shut.value, shut.focused], [null, '/gri', true]);
      if (box === ASK) assert.equal(await p.ev(`document.querySelector('#sheet').open`), true, 'New task stays open');
      await p.type('l');
      assert.deepEqual((await see()).menu.names, ['/grill-me']);

      await p.clear(box, '/xyz');
      const none = await see();
      assert.deepEqual([none.menu.names, none.menu.note], [[], 'No skill matches “xyz”']);
      await p.shot(`${box === ASK ? 'new' : 'reply'}-2-none`);
      await p.clear(box, '/tmp/out.log');
      assert.equal((await see()).menu, null, 'a path is no skill');
      await p.clear(box, 'see /gri');
      assert.equal((await see()).menu, null, 'nor is a later word');

      // A long description wraps whole, its name in sight, the box where it was.
      await p.clear(box, '/docs');
      const long = await see();
      assert.deepEqual([long.menu.hot, long.menu.nameShown, long.menu.cut, long.zone.top], [[['/tools:docs', LONG]], true, false, r.zone.top]);
      await p.shot(`${box === ASK ? 'new' : 'reply'}-3-long`);

      // A tap picks, with the box still focused, so the keyboard stays up.
      await p.clear(box, '/re');
      await p.tap('.skill-menu .add-hit', true);
      const tapped = await see();
      assert.deepEqual([tapped.value, tapped.focused, tapped.menu], ['/research ', true, null]);

      // Leaving the box closes it.
      await p.clear(box, '/re');
      await p.ev('document.activeElement.blur()');
      await p.settle();
      assert.deepEqual([(await see()).menu, (await see()).steps], [null, [true, true]]);
    } finally { await p.close(); }
  });
}

// The page made long enough to scroll either way, then scrolled so the box's top is `from` px down the screen. New
// task's sheet stands on the screen's bottom, so its box stays where the sheet puts it.
async function scrollable(p, box, from) {
  if (box !== REPLY) return;
  await p.ev(`(() => { document.body.style.padding = '700px 0 1200px'; const zone = document.querySelector(${JSON.stringify(box)}).closest('.dz'); scrollBy(0, zone.getBoundingClientRect().top - ${from}); })()`);
  await p.settle();
}
// Moves the box as nothing popup.js listens for does: a sheet taking its keyboard padding, a box sliding on its own.
const moveBox = (p, box, by) => p.ev(box === ASK ? `document.querySelector('#sheet').style.setProperty('--kb', '${by}px')`
  : `document.querySelector(${JSON.stringify(box)}).closest('.dz').style.transform = 'translateY(-${by}px)'`);
const gap = ({ zone, menu }) => Math.round(zone.top - menu.bottom);

for (const [width, height] of [[390, 480], [1280, 900]]) for (const [name, box] of [['the reply box', REPLY], ['New task', ASK]]) {
  test(`at ${width}×${height} the menu moves nothing in ${name} and keeps its foot on the box`, async () => {
    const p = await openPage(width, height);
    const see = () => p.see(box);
    try {
      await OPEN[box](p);
      await p.clear(box);
      await scrollable(p, box, height - 250);
      const before = await see();
      const still = (seen, when) => assert.deepEqual([seen.scrolls, seen.zone], [before.scrolls, before.zone], `nothing moves ${when}`);
      await p.type('/e');
      const open = await see();
      still(open, 'as it opens');
      assert.equal(gap(open), 4, 'at open');
      await p.type('x');
      const next = await see();
      still(next, 'as it narrows');
      assert.equal(gap(next), 4, 'after a letter');

      await moveBox(p, box, 60);
      await p.settle();
      const moved = await see();
      assert.notEqual(moved.zone.top, before.zone.top, 'the box moved');
      assert.equal(gap(moved), 4, 'after the box moves by itself');
      await moveBox(p, box, 0);
      await p.settle();

      await p.key('Escape');
      still(await see(), 'as it closes');

      await p.type('t');
      await p.resize(height - 80);
      const shorter = await see();
      assert.equal(gap(shorter), 4, 'after the visible screen changes');
    } finally { await p.close(); }
  });
}

test('with less than two rows of room above the box the menu opens under it, and scrolls nothing', async () => {
  for (const box of [REPLY, ASK]) {
    const p = await openPage(390, 480);
    try {
      await OPEN[box](p);
      await p.clear(box);
      await scrollable(p, box, 40);
      const { zone } = await p.see(box);
      if (box === ASK) await p.ev(`document.querySelector(${JSON.stringify(box)}).closest('.dz').style.transform = 'translateY(-${zone.top - 40}px)'`);
      const before = await p.see(box);
      await p.type('/e');
      const open = await p.see(box);
      assert.deepEqual([open.scrolls, open.zone], [before.scrolls, before.zone], `${box}: nothing moves`);
      assert.equal(Math.round(open.menu.top - open.zone.bottom), 4, `${box}: under the box`);
    } finally { await p.close(); }
  }
});

test('with a phone’s keyboard up the menu fits above the box, and its list scrolls under a finger without closing New task', async () => {
  for (const box of [REPLY, ASK]) {
    const p = await openPage(390, 480);
    try {
      await OPEN[box](p);
      await p.clear(box);
      await p.type('/e');
      const { menu, zone } = await p.see(box);
      assert.ok(menu.inScreen && menu.bottom - menu.top >= 130, `${box}: ${menu.bottom - menu.top}px of list`);
      assert.ok(zone.bottom <= 480, `${box}: the box ends at ${zone.bottom}`);
      await p.shot(`${box === ASK ? 'new' : 'reply'}-keyboard`);
      const scrolled = () => p.ev(`document.querySelector('.skill-menu').scrollTop`);
      const from = await scrolled();
      await p.drag({ x: 200, y: menu.top + 40 }, 90);
      assert.ok(await scrolled() < from, `${box}: the list scrolled up from ${from}`);
      // At the list's top a further pull stays the list's: it drags no sheet away.
      await p.ev(`document.querySelector('.skill-menu').scrollTop = 0`);
      await p.drag({ x: 200, y: menu.top + 40 }, 250);
      const after = await p.see(box);
      assert.deepEqual([after.menu?.names.length > 0, after.focused, after.zone], [true, true, zone], `${box}: the menu and its box stay`);
    } finally { await p.close(); }
  }
});

test('a press in its own box leaves the menu, and a press on the attach button beside it closes it as it lands', async () => {
  const p = await openPage(390, 844);
  try {
    await OPEN[REPLY](p);
    await p.clear(REPLY);
    await p.type('/e');
    await p.tap(REPLY);
    assert.notEqual((await p.see(REPLY)).menu, null, 'the box is where the typing is');
    // The finger down and not lifted, so no click follows.
    await p.press('form[data-reply="shop/B1"] .dz > .attach');
    assert.equal((await p.see(REPLY)).menu, null);
  } finally { await p.close(); }
});

test('Enter sends as before once a skill is picked, a modified Enter and a no-match Enter included, and a list that can’t be read opens no menu', async () => {
  const p = await openPage(1280, 900);
  const sent = async () => (await p.ev('sent')).map(([kind, data]) => [kind, data.skill]);
  try {
    await OPEN[REPLY](p);
    await p.clear(REPLY, '/nope');
    await p.key('Enter');
    assert.deepEqual(await sent(), []);
    assert.equal((await p.see(REPLY)).value, '/nope', 'the words stay');
    assert.match(await p.ev(`document.querySelector('.toast').textContent`), /\/nope not found, message not sent/);

    // The list is asked for each time a name is started, so an edited description shows.
    await p.ev(`skills.descriptions.research = 'Edited.'`);
    await p.clear(REPLY);
    await p.type('/rese');
    assert.deepEqual((await p.see(REPLY)).menu.hot, [['/research', 'Edited.']]);

    await p.ev('window.kept = skills, skills = null');
    await p.clear(REPLY);
    await p.type('/rese');
    const unread = await p.see(REPLY);
    assert.deepEqual([unread.value, unread.menu], ['/rese', null]);
    await p.ev('skills = kept');

    await p.clear(REPLY);
    await p.type('/tdd');
    await p.key('Enter');
    assert.deepEqual(await sent(), [], 'the first Enter picks');
    await p.key('Enter');
    assert.deepEqual(await sent(), [['skill-run', 'tdd']], 'the next sends');

    await OPEN[ASK](p);
    await p.clear(ASK);
    await p.type('/tdd');
    await p.key('Enter', 4);
    assert.deepEqual((await sent()).slice(1), [['ask', 'tdd']], '⌘↵ sends a name typed whole, the menu open or not');
    assert.equal(await p.ev(`document.querySelector('.skill-menu')`), null);
  } finally { await p.close(); }
});
});
