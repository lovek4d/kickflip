// [One Orchestrator row holds its state, joining it and Restart](../docs/adr/2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md)
// The board menu and its Orchestrator panel in headless Chrome, at phone and desktop widths, light and dark: the board's
// real scripts and styles over a board the page answers itself, driven with real clicks. With KICKFLIP_SHOTS naming a
// folder, each state is also saved there as a PNG to look at.
import { test, before, after } from 'node:test';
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

// Runs in the page: mounts a board whose orchestrator is on a task, with a context reading. win.finish(status, body)
// answers the restart its Restart asks for.
function mount() {
  const win = /** @type {any} */ (window);
  localStorage.clear();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const card = { key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'progress', title: 'Audit log filters keep their place on reload', internal: true, working: true,
    deps: [], blockedBy: [], manualSteps: [], othersAt: [], tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [], next: 'Land it' };
  const answer = () => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [card], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, holdChoices: [],
    join: { command: 'claude attach 3f9a1c7e' }, checks: { watcher: 'running' } });
  win.fetch = async (to, init) => {
    const p = new URL(String(to), location.href).pathname;
    if (p.startsWith('/_hub/restart-board')) {
      if (init?.method === 'POST') return new Promise((ok) => { win.finish = (status, body) => ok(json(body, status)); });
      return json({ busy: true, task: { key: 'w/T-21', ref: 'T-21', lane: 'progress', title: card.title }, helpers: ['reads the audit log’s own tests'] });
    }
    return json(p.endsWith('/api/board') ? answer() : p.endsWith('/api/thread') ? [] : p.endsWith('/api/sync') ? { threads: {}, notes: {}, questions: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true, restart: () => ({ title: 'Shop' }), context: () => ({ window: 84, tone: 'notice', at: new Date().toISOString() }) }).mount();
}

/** @type {http.Server} */
let pages;
let url = '';
before(async () => {
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})()</script></body></html>`;
  pages = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url || '/', 'http://x').pathname);
    if (name === 'page.html') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
    const file = [pub, shared].map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { pages.listen(0, '127.0.0.1', () => ok(null)); });
  url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (pages.address()).port}/page.html`;
});
after(() => { pages.close(); });

// Runs in the page: the words of each element selector finds, those not wholly on screen, and how far anything scrolls
// sideways. An element is on screen when its box is inside the window and a tap at its centre reaches it.
function measure(selector) {
  const all = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(selector)]).filter((el) => el.getClientRects().length);
  const words = (el) => el.innerText.replace(/\s+/g, ' ').trim();
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && Boolean(top && (el.contains(top) || top.contains(el)));
  };
  return {
    words: all.map(words),
    hidden: all.filter((el) => !shown(el)).map(words),
    sideways: Math.max(document.documentElement.scrollWidth - innerWidth, ...all.map((el) => el.scrollWidth - el.clientWidth)),
  };
}

for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [390, 844, 'dark'], [1280, 900, 'light'], [1280, 900, 'dark']])) {
  test(`at ${width}px ${scheme} the board menu's Orchestrator row opens a panel that holds its state, joining it and Restart, and says the restart's answer over itself`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    try {
      const ev = async (expression) => {
        const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
        return result.value;
      };
      // What the page expression answers in the first frame it is truthy with nothing sliding, or null after 1800 frames.
      const seen = (expression) => ev(`new Promise((ok, no) => { let frames = 1800; const look = () => { try {
        const still = document.getAnimations().every((a) => a.playState !== 'running' || a.effect.getComputedTiming().endTime === Infinity);
        const found = still && (${expression});
        if (found || !frames--) ok(found || null); else requestAnimationFrame(look);
      } catch (e) { no(e); } }; look(); })`);
      const at = async (selector) => {
        assert.ok(await seen(`document.querySelector(${JSON.stringify(selector)})?.getClientRects().length > 0`), `${selector} shows`);
        return ev(`(${measure})(${JSON.stringify(selector)})`);
      };
      const shot = async (name) => {
        if (!shots) return;
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${scheme}-${name}.png`), Buffer.from(data, 'base64'));
      };
      const press = async (selector) => {
        const point = await ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      };
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await tab.cdp('Page.navigate', { url });
      assert.ok(await seen(`document.querySelector('details.item[data-key="w/T-21"]') && !document.querySelector('#boardMenuOpen').disabled`), 'the board is drawn');

      await press('#boardMenuOpen');
      assert.deepEqual(await at('#boardMenu .board-menu-item'), { words: ['Filters All ›', 'Waits 0', 'Orchestrator Working', 'Settings'], hidden: [], sideways: 0 });
      await shot('menu');

      await press('[data-join-open]');
      const panel = await at('#joinSheet h2, #joinBody p, #joinBody code, #joinBody button');
      assert.deepEqual([panel.hidden, panel.sideways], [[], 0]);
      assert.deepEqual(panel.words.slice(0, 5), ['Orchestrator', 'Working', 'Context window 84% used', 'To join, run this in a terminal on the Mac that runs the hub:', 'claude attach 3f9a1c7e']);
      assert.deepEqual(panel.words.slice(-2), ['Restarting stops the work under way.', 'Restart']);
      await shot('panel');

      await press('[data-restart-board]');
      const card = await at('.confirm-list li');
      assert.deepEqual([card.words.length, card.hidden, card.sideways], [2, [], 0]);
      await shot('confirm');
      await press('[data-confirm-yes]');
      assert.ok(await seen(`document.querySelector('[data-restart-board]').disabled`), 'the restart is out');
      assert.deepEqual((await at('#joinBody .join-state')).words, ['Restarting…']);
      await shot('restarting');

      await ev(`window.finish(200, { route: 'shop', title: 'Shop' })`);
      assert.deepEqual(await at('#joinSheet .toast'), { words: ['Shop is back.'], hidden: [], sideways: 0 });
      assert.deepEqual([(await at('#joinBody .join-state')).words, await ev(`document.querySelector('#joinBody code')`)], [['No session yet'], null]);
      await shot('back');
    } finally { await tab.close(); }
  });
}
