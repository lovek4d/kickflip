// [A red line per hub fault tops every board](../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
// The lines' words and taps (board/public/ui-hub.js faultLines) in node:vm, and how they lie on the board in headless
// Chrome, at phone and desktop widths, light and dark, with the board's real scripts and styles. With KICKFLIP_SHOTS
// naming a folder, each state is also saved there as a PNG to look at.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { footerOf } from './domain.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const shared = fileURLToPath(new URL('../shared/', import.meta.url));

const since = new Date(Date.now() - 12 * 60_000).toISOString();
const FAULTS = {
  login: { kind: 'login', boards: ['Shop', 'Blog'], since },
  down: { kind: 'down', route: 'shop', title: 'Shop', since },
  server: { kind: 'server', route: 'blog', title: 'Blog' },
  orchestrator: { kind: 'orchestrator', route: 'blog', title: 'Blog', restarted: true, error: null },
  context: { kind: 'context', route: 'shop', title: 'Shop', since },
  listening: { kind: 'listening', route: 'shop', title: 'Shop', since },
  main: { kind: 'main', repo: 'o/kickflip', branch: 'main', workflow: 'test', failure: 'a <down> board pushes once', url: 'https://github.com/o/kickflip/actions/runs/1' },
  slack: { kind: 'slack', why: 'Slack connector refused' },
};

const context = vm.createContext({});
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-progress-bar.js','ui-hub.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
const unescaped = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
// Each line drawn as [its words, its button's label, where the button goes], the last two null with no button.
function lines(faults, options) {
  return context.HubUI.faultLines(faults, options).split('<div class="hold-banner fault"').slice(1).map((html) => {
    const [, attrs, label] = /<a class="btn quiet"([^>]*)>(.*?)<\/a>/.exec(html) || [];
    const words = html.slice(html.indexOf('>') + 1).replace(/<a .*/, '').replace(/<[^>]*>/g, '');
    return [unescaped(words), label ?? null, attrs ? /href="([^"]*)"/.exec(attrs)[1] : null];
  });
}

test('each fault says what is wrong and holds its one tap', () => {
  assert.deepEqual(lines(Object.values(FAULTS)), [
    ['Claude is logged out · it does nothing on Shop, Blog (12m)', 'Reauth', '/_hub/'],
    ['Shop is down · its server isn’t running (12m)', 'Open Shop', '/shop/'],
    ['Blog’s server didn’t come back · the hub restarted it and it still doesn’t answer', 'Open Blog', '/blog/'],
    ['Blog’s orchestrator didn’t come back · the hub restarted it and it still isn’t listening', 'Open Blog', '/blog/'],
    ['Shop’s context is full · its orchestrator stopped listening (12m)', 'Open Shop', '/shop/'],
    ['Shop isn’t listening · an event has waited (12m)', 'Open Shop', '/shop/'],
    ['kickflip’s main failed its test run · first failing test: a <down> board pushes once', 'Open run', 'https://github.com/o/kickflip/actions/runs/1'],
    ['Claude’s Slack connector didn’t answer · Slack sends and reads wait until it does: Slack connector refused', 'Open settings', '/_hub/#slack'],
  ]);
  assert.match(context.HubUI.faultLines([FAULTS.main]), /target="_blank" rel="noopener"/, "the run opens beside the hub's app");
  assert.equal(context.HubUI.faultLines([]), '');
});

test("a start that failed says why, and a run whose log names no test says so", () => {
  assert.deepEqual(lines([{ ...FAULTS.orchestrator, restarted: false, error: 'claude exited 1' }, { ...FAULTS.orchestrator, restarted: false }, { ...FAULTS.main, failure: null }]).map(([words]) => words), [
    'Blog’s orchestrator didn’t come back · the hub couldn’t start it: claude exited 1',
    'Blog’s orchestrator didn’t come back · the hub started it and it still isn’t listening',
    'kickflip’s main failed its test run · its log names no failing test',
  ]);
});

test("a logged-out Claude's line offers Reauth on every board, those it stopped too, whose titles it writes as text", () => {
  assert.deepEqual(lines([FAULTS.login], { here: 'shop', restart: true }), [['Claude is logged out · it does nothing on Shop, Blog (12m)', 'Reauth', '/_hub/']]);
  assert.deepEqual(lines([{ ...FAULTS.login, boards: ['A <b> & C'] }])[0][0], 'Claude is logged out · it does nothing on A <b> & C (12m)');
});

test("a board's own fault names its menu's Restart in place of a button to itself", () => {
  assert.deepEqual(lines([FAULTS.down, FAULTS.context], { here: 'shop', restart: true }), [
    ['Shop is down · its server isn’t running (12m). Tap the board’s name, then Restart', null, null],
    ['Shop’s context is full · its orchestrator stopped listening (12m). Tap the board’s name, then Restart', null, null],
  ]);
  assert.deepEqual(lines([FAULTS.server, FAULTS.listening], { here: 'blog', restart: true }), [
    ['Blog’s server didn’t come back · the hub restarted it and it still doesn’t answer. Tap the board’s name, then Restart', null, null],
    ['Shop isn’t listening · an event has waited (12m)', 'Open Shop', '/shop/'],
  ]);
  assert.deepEqual(lines([FAULTS.server], { here: 'blog', restart: false }), [['Blog’s server didn’t come back · the hub restarted it and it still doesn’t answer', null, null]]);
});

// The board's scripts and styles in app.html's order, but the shell, which the page mounts the board in place of, and
// attach.js, which the page stubs.
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const SCRIPTS = [...app.matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)].map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));
const STYLES = [...app.matchAll(/<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w-]+\.css)/g)].map((m) => m[1]);
/** @type {http.Server} */
let pages;
let url = '';

// Runs in the page: mounts board /shop, whose faults and pause are window.faults and window.pause. window.repaint()
// redraws its header as the shell does on each new sidebar.
function mount(answer) {
  const win = /** @type {any} */ (window);
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  win.fetch = async (to) => {
    const p = new URL(String(to), location.href).pathname;
    return json(p.endsWith('/api/board') ? answer : p.endsWith('/api/thread') ? [] : p.endsWith('/api/notes') ? { notes: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: answer.title });
  const view = win.BoardView.create(root, '/shop', { signal: () => () => {}, streaming: () => true, faults: () => win.faults, pause: () => win.pause });
  win.repaint = () => view.B.renderStatus();
  view.mount();
}

before(async () => {
  const card = { key: 'w/A1', id: 'A1', kind: 'work', lane: 'todo', title: 'feat: checkout shows the saved address', ref: 'A1', internal: true, wave: { slug: 'w', title: 'W' }, deps: [], manualSteps: [], othersAt: [], footer: footerOf({ lane: 'todo', blockedBy: [], deps: [], manualSteps: [], othersAt: [] }) };
  const answer = { title: 'Shop', generatedAt: new Date().toISOString(), items: [card], files: [], needs: [], actionNeeded: 0, answers: [], owner: [], ownerTopics: [], doneArchived: 0 };
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${STYLES.map((f) => `<link rel="stylesheet" href="/app/${f}">`).join('\n')}</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${mount})(${JSON.stringify(answer)})</script></body></html>`;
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

// Runs in the page: the lines as they lie, and what sits under them.
function measure() {
  const strip = /** @type {HTMLElement} */ (document.querySelector('#faultLines'));
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
  const pause = document.querySelector('#pauseBanner .hold-banner');
  return {
    hidden: strip.hidden,
    wide: document.documentElement.scrollWidth - innerWidth,
    lines: [...strip.querySelectorAll('.hold-banner')].map((el) => ({ ...box(el), words: el.querySelector('span')?.textContent, cut: [el, ...el.querySelectorAll('*')].some((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0) })),
    pause: pause && box(pause), lanes: box(document.querySelector('#lanes')),
  };
}

for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [390, 844, 'dark'], [1280, 900, 'light'], [1280, 900, 'dark']])) {
  test(`at ${width}px in ${scheme} the red lines sit above the pause banner and the lanes, uncut, and each goes with its fault`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    const draw = async (name, faults, pause = null) => {
      await ev(`window.faults = ${JSON.stringify(faults)}; window.pause = ${JSON.stringify(pause)}; window.repaint()`);
      await ev('new Promise((ok) => { let n = 6; const f = () => (n-- ? requestAnimationFrame(f) : ok(1)); f(); })');
      if (shots) {
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${scheme}-${name}.png`), Buffer.from(data, 'base64'));
      }
      return ev(`(${measure})()`);
    };
    try {
      for (const domain of ['Page', 'Runtime']) await tab.cdp(`${domain}.enable`);
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 900 });
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.navigate', { url });
      await loaded;
      await ev(`new Promise((ok) => { const drawn = () => document.querySelector('details.item[data-key="w/A1"]') && ok(1); new MutationObserver(drawn).observe(document, { childList: true, subtree: true }); drawn(); })`);

      const paused = { paused: true, banner: { kind: 'paused', text: 'Work paused: Claude’s 5-hour usage is at 91%. Resumes {until}', until: new Date(Date.now() + 3600_000).toISOString() } };
      const all = await draw('every-fault', Object.values(FAULTS), paused);
      assert.equal(all.lines.length, Object.keys(FAULTS).length, 'one line per fault');
      assert.ok(all.wide <= 0, `no sideways scroll (${all.wide}px)`);
      assert.deepEqual(all.lines.filter((l) => l.cut).map((l) => l.words), [], 'nothing is cut');
      for (const [i, line] of all.lines.entries()) if (i) assert.ok(line.top > all.lines[i - 1].bottom, 'the lines stand apart');
      assert.ok(all.pause.top > all.lines.at(-1).bottom && all.lanes.top > all.pause.bottom, 'red first, then the pause banner, then the lanes');

      const long = await draw('long-names', [{ ...FAULTS.orchestrator, title: 'Maximiliana Featherstonehaugh storefront', error: `claude exited 1: ${'x'.repeat(90)}` }]);
      assert.deepEqual([long.wide <= 0, long.lines[0].cut], [true, false]);

      const one = await draw('one-fault', [FAULTS.listening]);
      assert.deepEqual(one.lines.map((l) => l.words.replace(/ \(.*/, '')), ['Shop isn’t listening · an event has waited']);

      const none = await draw('no-fault', []);
      assert.deepEqual([none.hidden, none.lines.length], [true, 0], 'a line goes when its fault clears');
      assert.ok(none.lanes.top < one.lanes.top, 'and leaves no gap');
    } finally { await tab.close(); }
  });
}
