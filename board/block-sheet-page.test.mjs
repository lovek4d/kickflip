// [A block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)
// The Block sheet and its Forever field in headless Chrome, at phone and desktop widths: the board's real scripts and
// styles over a board the page answers itself, driven with real clicks and keys. With KICKFLIP_SHOTS naming a folder,
// each state is also saved there as a PNG to look at.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOLD_CHOICES } from '../hub/duration.mjs';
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

// Runs in the page: mounts a board of one card In Progress, open, and keeps what its taps send in win.sent.
function mount(holdChoices) {
  const win = /** @type {any} */ (window);
  win.sent = [];
  // The tabs share one Chrome's storage, where an unanswered tap waits to be sent again.
  localStorage.clear();
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const card = { key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'progress', title: 'Audit log filters keep their place on reload', internal: true, holdable: true, finishable: true, hasNotes: true,
    deps: [], blockedBy: [], manualSteps: [], othersAt: [], tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [], next: 'Land it' };
  const answer = () => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [card], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, holdChoices });
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    return json(p.endsWith('/api/board') ? answer() : p.endsWith('/api/thread') ? [] : p.endsWith('/api/sync') ? { threads: {}, notes: {}, questions: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async (kind, data) => { win.sent.push([kind, data]); return {}; }, events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true }).mount();
}

/** @type {http.Server} */
let pages;
let url = '';
before(async () => {
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})(${JSON.stringify(HOLD_CHOICES)})</script></body></html>`;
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

const BLOCK = 'details.item[data-key="w/T-21"] .detail .actions [data-confirm="hold"]';
const FOREVER = '#holdPicker [value="forever"]';

// Runs in the page: the sheet as drawn, its field, and whether anything of it is cut off.
function measure() {
  const at = (selector) => /** @type {any} */ (document.querySelector(selector));
  const sheet = at('#holdSheet');
  const inside = (el) => { const [r, s] = [el.getBoundingClientRect(), sheet.getBoundingClientRect()]; return r.width > 0 && r.left >= s.left && r.right <= s.right && r.bottom <= Math.min(s.bottom, innerHeight); };
  return {
    open: sheet.open && !sheet.classList.contains('closing'),
    field: at('#holdWords').getClientRects().length > 0,
    fits: !at('#holdWords').getClientRects().length || (inside(at('#holdWords')) && inside(at('#holdSend'))),
    focused: document.activeElement === at('#holdWords'),
    words: at('#holdWords').value,
    ready: !at('#holdSend').disabled,
    sideways: Math.max(document.documentElement.scrollWidth - innerWidth, sheet.scrollWidth - sheet.clientWidth),
    sent: /** @type {any} */ (window).sent.map(([kind, data]) => [kind, data.key, data.until, data.on]),
  };
}

for (const [width, height] of [[390, 844], [1280, 900]]) {
  test(`at ${width}px Forever opens a field that fits the sheet and takes the keys, and Block sends its words`, { skip: !chromeInstalled }, async () => {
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
      // The sheet as measured once the condition holds of it, or as it stands when it never does.
      const reach = async (condition) => await seen(`((at) => (${condition})(at) && at)((${measure})())`) || ev(`(${measure})()`);
      const shot = async (name) => {
        if (!shots) return;
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${name}.png`), Buffer.from(data, 'base64'));
      };
      const press = async (selector) => {
        const at = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      };
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
      await tab.cdp('Page.navigate', { url });
      assert.ok(await seen(`document.querySelector('details.item[data-key="w/T-21"] > summary')`), 'the card is drawn');
      if (!await ev(`document.querySelector('details.item[data-key="w/T-21"]').open`)) await press('details.item[data-key="w/T-21"] > summary');
      assert.ok(await seen(`document.querySelector(${JSON.stringify(BLOCK)})?.getClientRects().length > 0`), 'its Block shows');
      await shot('card');
      await press(BLOCK);
      const chips = await reach((at) => at.open);
      assert.deepEqual([chips.open, chips.field, chips.sideways], [true, false, 0]);
      await shot('chips');
      await press(FOREVER);
      const empty = await reach((at) => at.field && at.focused);
      assert.deepEqual(empty, { open: true, field: true, fits: true, focused: true, words: '', ready: false, sideways: 0, sent: [] });
      await shot('field');
      await tab.cdp('Input.insertText', { text: 'the API key arrives' });
      const typed = await reach((at) => at.ready);
      assert.deepEqual([typed.words, typed.ready], ['the API key arrives', true]);
      await shot('typed');
      await press('#holdSend');
      const sent = await reach((at) => !at.open && at.sent.length);
      assert.deepEqual([sent.open, sent.sent], [false, [['card-block', 'w/T-21', 'the API key arrives', true]]]);
      await shot('sent');
    } finally { await tab.close(); }
  });
}
