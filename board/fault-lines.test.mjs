// [A red line per hub fault tops every board](../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
// The lines' drawing (board/public/ui-hub.js faultLines) in node:vm, and how they lie on the board in headless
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
// A fault as hub/faults.mjs sends it (hub/faults.test.mjs holds each kind's words).
const fault = (kind, head, says, label, href, fields = {}) => ({ kind, ...fields, words: { head, says, tap: { label, href } } });
const RUN = 'https://github.com/o/kickflip/actions/runs/1';
/** @type {Record<string, any>} */
const FAULTS = {
  login: fault('login', 'Claude is logged out', 'it does nothing on Shop, Blog', 'Reauth', '/_hub/', { since }),
  down: fault('down', 'Shop is down', 'its server isn’t running', 'Open Shop', '/shop/', { route: 'shop', since }),
  server: fault('server', 'Blog’s server didn’t come back', 'the hub restarted it and it still doesn’t answer', 'Open Blog', '/blog/', { route: 'blog' }),
  orchestrator: fault('orchestrator', 'Blog’s orchestrator didn’t come back', 'the hub restarted it and it still isn’t listening', 'Open Blog', '/blog/', { route: 'blog', exit: true }),
  context: fault('context', 'Shop’s context is full', 'its orchestrator stopped listening', 'Open Shop', '/shop/', { route: 'shop', since, exit: true }),
  listening: fault('listening', 'Shop isn’t listening', 'an event has waited', 'Open Shop', '/shop/', { route: 'shop', since, exit: true }),
  main: { kind: 'main', words: { head: 'kickflip’s main failed its test run', says: 'first failing test: a <down> board pushes once', tap: { label: 'Open run', href: RUN, out: true } } },
  slack: fault('slack', 'Slack is not ready', 'Slack sends and reads wait until Claude’s connector answers: Slack connector refused', 'Open settings', '/_hub/#slack', { warn: true }),
};

const context = vm.createContext({});
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-progress-bar.js','ui-hub.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
const unescaped = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
// Each line drawn as [its words, its button's label, where the button goes], the last two null with no button.
function lines(faults, options) {
  return context.HubUI.faultLines(faults, options).split(/<div class="hold-banner (?:fault|warn)"/).slice(1).map((html) => {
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
    ['Slack is not ready · Slack sends and reads wait until Claude’s connector answers: Slack connector refused', 'Open settings', '/_hub/#slack'],
  ]);
  assert.match(context.HubUI.faultLines([FAULTS.main]), /target="_blank" rel="noopener"/, "the run opens beside the hub's app");
  assert.equal(context.HubUI.faultLines([]), '');
});

test('a fault of a kind the page has never heard of still draws its line, its words written as text', () => {
  const unknown = fault('disk', 'The disk is <full>', 'A <b> & C', 'Open <it>', '/_hub/#"disk"', { since });
  assert.deepEqual(lines([unknown]), [['The disk is <full> · A <b> & C (12m)', 'Open &lt;it&gt;', '/_hub/#&quot;disk&quot;']]);
});

test('a fault an older hub sent with no words draws no line, and leaves the others theirs', () => {
  assert.deepEqual(lines([{ kind: 'down', route: 'shop', title: 'Shop', since }, FAULTS.slack]).map(([, label]) => label), ['Open settings']);
});

test("a logged-out Claude's line offers Reauth on every board, those it stopped too", () => {
  assert.deepEqual(lines([FAULTS.login], { here: 'shop', exit: true }), [['Claude is logged out · it does nothing on Shop, Blog (12m)', 'Reauth', '/_hub/']]);
});

// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
test("a board's own fault has no button to itself, and one about its orchestrator says where Exit is while the panel offers it", () => {
  assert.deepEqual(lines([FAULTS.down, FAULTS.context, FAULTS.listening], { here: 'shop', exit: true }), [
    ['Shop is down · its server isn’t running (12m)', null, null],
    ['Shop’s context is full · its orchestrator stopped listening (12m). Tap the board’s name, then Orchestrator, then Exit', null, null],
    ['Shop isn’t listening · an event has waited (12m). Tap the board’s name, then Orchestrator, then Exit', null, null],
  ]);
  assert.deepEqual(lines([FAULTS.server, FAULTS.orchestrator, FAULTS.listening, FAULTS.main, FAULTS.slack], { here: 'blog', exit: true }).map(([words, label]) => [/Exit/.test(words), label]),
    [[false, null], [true, null], [false, 'Open Shop'], [false, 'Open run'], [false, 'Open settings']]);
  assert.deepEqual(lines([FAULTS.orchestrator], { here: 'blog', exit: false }), [['Blog’s orchestrator didn’t come back · the hub restarted it and it still isn’t listening', null, null]]);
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
  // A token's colour as the browser computes it.
  const token = (name) => { const el = strip.appendChild(document.createElement('i')); el.style.color = `var(${name})`; const { color } = getComputedStyle(el); el.remove(); return color; };
  const tokens = { [token('--color-danger')]: 'red', [token('--color-notice')]: 'orange' };
  return {
    colours: [...strip.querySelectorAll('.hold-banner > svg, .hold-banner b')].map((el) => tokens[getComputedStyle(el).color]),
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
      // [Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md): Slack's is orange, under the red ones.
      assert.deepEqual(all.colours, Object.values(FAULTS).flatMap((f) => (f.warn ? ['orange', 'orange'] : ['red', 'red'])), "each line's sign and first words");
      assert.ok(all.wide <= 0, `no sideways scroll (${all.wide}px)`);
      assert.deepEqual(all.lines.filter((l) => l.cut).map((l) => l.words), [], 'nothing is cut');
      for (const [i, line] of all.lines.entries()) if (i) assert.ok(line.top > all.lines[i - 1].bottom, 'the lines stand apart');
      assert.ok(all.pause.top > all.lines.at(-1).bottom && all.lanes.top > all.pause.bottom, 'red first, then the pause banner, then the lanes');

      const long = await draw('long-names', [fault('orchestrator', 'Maximiliana Featherstonehaugh storefront’s orchestrator didn’t come back', `the hub couldn’t restart it: claude exited 1: ${'x'.repeat(90)}`, 'Open Maximiliana Featherstonehaugh storefront', '/blog/', { route: 'blog' })]);
      assert.deepEqual([long.wide <= 0, long.lines[0].cut], [true, false]);

      const one = await draw('one-fault', [FAULTS.listening]);
      assert.deepEqual(one.lines.map((l) => l.words.replace(/ \(.*/, '')), ['Shop isn’t listening · an event has waited']);

      const none = await draw('no-fault', []);
      assert.deepEqual([none.hidden, none.lines.length], [true, 0], 'a line goes when its fault clears');
      assert.ok(none.lanes.top < one.lanes.top, 'and leaves no gap');
    } finally { await tab.close(); }
  });
}
