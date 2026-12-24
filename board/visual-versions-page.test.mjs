// [A revised visual keeps its earlier versions](../docs/adr/2026-12-24-2055-a-revised-visual-keeps-its-earlier-versions.md)
// A visual's versions in headless Chrome, at phone and desktop widths, light and dark: the board's real scripts and
// styles, the thread's lines and the reader sheet over a real framed page. With KICKFLIP_SHOTS naming a folder, each
// state is also saved there as a PNG to look at.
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

const TITLE = 'What the name search is for, today and after, with a title long enough to wrap on a phone';
const at = (minute) => `2026-12-24T10:${String(minute).padStart(2, '0')}:00.000Z`;
const visual = (minute, n, replaces) => ({ ts: at(minute), who: 'claude', kind: 'visual', text: TITLE, link: `visuals/T-21/flow-${n}.html`, actedBy: 'visual agent', ...(replaces ? { replaces: `visuals/T-21/flow-${replaces}.html` } : {}) });
const THREAD = [
  visual(1, 1), visual(2, 2, 1),
  { ts: at(3), who: 'claude', kind: 'move', text: 'Moved to In Review' },
  { ts: at(4), who: 'claude', text: 'Drawing the saved copy in now.' },
  visual(5, 3, 2),
];

// Runs in the page: mounts a board of one open task whose thread is win.thread; win.show(thread) shows another.
function mount(thread) {
  const win = /** @type {any} */ (window);
  win.thread = thread;
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const card = { key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'review', title: 'Search reads names', internal: true, hasNotes: false, deps: [], blockedBy: [], manualSteps: [], othersAt: [], tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [] };
  const board = () => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [card], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    return json(p.endsWith('/api/board') ? board() : p.endsWith('/api/thread') ? win.thread : p.endsWith('/api/sync') ? { threads: { 'w/T-21': win.thread }, notes: {}, questions: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  win.view = win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true });
  win.view.B.state.openItems.add('w/T-21');
  win.view.mount();
  win.show = (next) => { win.thread = next; return win.view.B.loadThread('w/T-21', { force: true }); };
  // The shell's part: a visual's link opens in the reader sheet.
  root.addEventListener('click', (ev) => {
    const a = /** @type {Element} */ (ev.target).closest('.thread a[href^="visuals/"]');
    if (a) { ev.preventDefault(); win.view.B.openPage(`/shop/${a.getAttribute('href')}`); }
  });
}

/** @type {http.Server} */
let pages;
let origin = '';
before(async () => {
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})(${JSON.stringify(THREAD.slice(0, -1))})</script></body></html>`;
  pages = http.createServer((req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://x');
    const name = path.basename(pathname);
    const html = (body) => { res.setHeader('content-type', 'text/html'); res.end(body); };
    if (name === 'page.html') { html(page); return; }
    if (pathname.startsWith('/shop/visuals/')) { html(`<!doctype html><title>${name}</title><body style="font:16px system-ui;background:#fff;color:#111"><h1>${name}</h1><div style="height:3000px">The flow, drawn.</div></body>`); return; }
    const file = [pub, shared].map((dir) => path.join(dir, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => { pages.listen(0, '127.0.0.1', () => ok(null)); });
  origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (pages.address()).port}`;
});
after(() => { pages.close(); });

// Runs in the page: the thread's status lines and the reader sheet as they are drawn.
function measure() {
  const sheet = /** @type {HTMLDialogElement} */ (document.querySelector('#readerSheet'));
  const shown = (el) => (el?.getClientRects().length ? el.textContent.trim() : null);
  const frame = /** @type {HTMLIFrameElement | null} */ (sheet.querySelector('iframe.reader-frame'));
  const foot = sheet.querySelector('.reader-foot button');
  const box = sheet.getBoundingClientRect();
  const button = foot?.getBoundingClientRect();
  return {
    lines: [...document.querySelectorAll('.thread .status-line')].map((el) => ({ page: el.querySelector('a')?.getAttribute('href').split('/').pop() ?? null, earlier: / · v\d, earlier · /.test(` ${el.textContent}`), colour: getComputedStyle(el).color })),
    open: sheet.open && !sheet.classList.contains('closing'),
    pill: shown(sheet.querySelector('.reader-tools .ps-chip')), foot: shown(foot),
    footFits: !button?.height || (button.height >= 44 && button.left >= box.left && button.right <= box.right && button.bottom <= innerHeight),
    rows: [...sheet.querySelectorAll('.ps-sheet button')].map((b) => b.querySelector('span').textContent),
    page: frame?.contentDocument?.querySelector('h1')?.textContent ?? null, scroll: frame?.contentWindow?.scrollY ?? null,
    sideways: document.documentElement.scrollWidth - innerWidth,
  };
}

for (const [width, height] of [[390, 844], [1280, 900]]) for (const scheme of ['light', 'dark']) {
  test(`at ${width}px in ${scheme} an earlier version dims in the thread and leads to the newest in the reader, which leaves the page being read alone`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    try {
      const ev = async (expression) => {
        const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
        return result.value;
      };
      // The page as measured in the first frame the condition holds of it with nothing sliding, or as it stands after
      // 1800 frames, for the assertions to name.
      const reach = (condition) => ev(`new Promise((ok, no) => { let frames = 1800; const look = () => { try {
        const still = document.getAnimations().every((a) => a.playState !== 'running' || a.effect.getComputedTiming().endTime === Infinity);
        const at = (${measure})();
        if ((still && (${condition})(at)) || !frames--) ok(at); else requestAnimationFrame(look);
      } catch (e) { no(e); } }; look(); })`);
      const shot = async (name) => {
        if (!shots) return;
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${scheme}-${name}.png`), Buffer.from(data, 'base64'));
      };
      const press = async (selector) => {
        const spot = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'nearest' }); const r = el.getClientRects()[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 });
      };

      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await tab.cdp('Page.enable');
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.navigate', { url: `${origin}/page.html` });
      await loaded;
      let at = await reach((p) => p.lines.length === 2);
      assert.deepEqual(at.lines.map((l) => [l.page, l.earlier]), [['flow-2.html', false], [null, false]], 'two adjacent versions are one line, the newest so far');

      await press('.thread a[href="visuals/T-21/flow-2.html"]');
      at = await reach((p) => p.open && p.page === 'flow-2.html');
      assert.deepEqual([at.pill, at.foot], ['Version 2 of 2', null]);
      await ev("document.querySelector('iframe.reader-frame').contentWindow.scrollTo(0, 700)");
      await ev(`show(${JSON.stringify(THREAD)})`);
      at = await reach((p) => p.foot);
      assert.deepEqual([at.page, at.scroll, at.pill, at.foot], ['flow-2.html', 700, 'Version 2 of 3', 'Earlier version · Open v3, the newest →'], 'the page stays where it was read to');
      assert.ok(at.footFits && at.sideways <= 0, JSON.stringify(at));
      await shot('2-earlier');
      await press('.reader-tools .ps-chip');
      at = await reach((p) => p.rows.length === 3);
      assert.deepEqual(at.rows, ['Version 3', 'Version 2 · showing', 'Version 1']);
      await shot('3-versions');
      await press('.reader-foot button');
      at = await reach((p) => p.page === 'flow-3.html');
      assert.deepEqual([at.pill, at.foot, at.rows], ['Version 3 of 3', null, []]);
      await press('#readerSheet [data-reader="close"]');
      at = await reach((p) => !p.open);
      assert.equal(at.open, false);

      const [earlier, move, newest] = at.lines;
      assert.deepEqual([earlier.page, earlier.earlier, newest.page, newest.earlier], ['flow-2.html', true, 'flow-3.html', false]);
      assert.equal(earlier.colour, move.colour, 'dimmed to the grey of a board line');
      assert.notEqual(newest.colour, earlier.colour);
      await ev("document.querySelector('.thread').scrollIntoView({ block: 'center' })");
      await shot('1-thread');
    } finally { await tab.close(); }
  });
}
