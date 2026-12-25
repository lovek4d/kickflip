// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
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
// answers the exit its Exit asks for, and win.wake() is the board after that exit, with a wait that starts a new session.
function mount() {
  const win = /** @type {any} */ (window);
  localStorage.clear();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const card = { key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'progress', title: 'Audit log filters keep their place on reload', internal: true, working: true,
    deps: [], blockedBy: [], manualSteps: [], othersAt: [], tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [], next: 'Land it' };
  const answer = () => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [card], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, holdChoices: [],
    join: { command: 'claude attach 3f9a1c7e', running: true }, checks: {}, orchestrator: 'working', wakingSince: null, ...win.after });
  win.fetch = async (to, init) => {
    const p = new URL(String(to), location.href).pathname;
    if (p.startsWith('/_hub/exit-orchestrator')) {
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
  let changed;
  win.wake = () => {
    win.after = { join: null, orchestrator: 'waking', wakingSince: new Date().toISOString(), items: [{ ...card, working: false }] };
    changed({});
  };
  // [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
  // The board at Claude's usage limit, whose session still runs, under the hub's pause banner.
  win.limit = (until) => {
    win.after = { join: { command: 'claude attach 8b2d4e61', running: true }, orchestrator: 'paused', limitResets: until, items: [{ ...card, working: false }] };
    win.pause = { paused: true, banner: { kind: 'paused', until, text: 'Work paused: Claude’s 5‑hour usage is at 100%. Resumes at {until}.' } };
    changed({});
  };
  win.BoardView.create(root, '/shop', { signal: (fn) => { changed = fn; return () => {}; }, streaming: () => true, pause: () => win.pause, context: () => ({ window: 84, tone: 'notice', at: new Date().toISOString() }) }).mount();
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

// Runs in the page: how the button selector finds is painted, and the page's danger red to hold its fill against.
function look(selector) {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = 'var(--color-danger)';
  const red = getComputedStyle(probe).color;
  probe.remove();
  const { backgroundColor: fill, fontWeight: weight, opacity } = getComputedStyle(/** @type {Element} */ (document.querySelector(selector)));
  return { red, fill, weight, opacity };
}

for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [390, 844, 'dark'], [1280, 900, 'light'], [1280, 900, 'dark']])) {
  test(`at ${width}px ${scheme} the board menu's Orchestrator row opens a panel that holds its state, joining it and a red Exit, says a failed exit's reason in itself, and reads Asleep, then Waking up, then Paused at the usage limit`, { skip: !chromeInstalled }, async () => {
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
      assert.deepEqual(panel.words.slice(-2), ['It will restart automatically when needed.', 'Exit']);
      const { red, ...exitLook } = await ev(`(${look})('[data-exit]')`);
      assert.deepEqual(exitLook, { fill: red, weight: '600', opacity: '1' });
      await shot('panel');

      const exit = async () => {
        await press('[data-exit]');
        const card = await at('.confirm-list li');
        assert.deepEqual([card.words.length, card.hidden, card.sideways], [2, [], 0]);
        assert.equal((await ev(`(${look})('[data-confirm-yes]')`)).fill, red, 'the confirm’s Exit is red too');
        await shot('confirm');
        await press('[data-confirm-yes]');
        assert.ok(await seen(`document.querySelector('[data-exit]').disabled`), 'the exit is out');
      };
      await exit();
      assert.deepEqual([(await at('#joinBody .join-state')).words, (await at('[data-exit]')).words], [['Working'], ['Exiting…']]);
      assert.equal((await ev(`(${look})('[data-exit]')`)).opacity, '1');
      await shot('exiting');

      await ev(`window.finish(500, { error: 'claude stop failed: session 3f9a1c7e did not stop' })`);
      assert.deepEqual(await at('.orch-failed'), { words: ['claude stop failed: session 3f9a1c7e did not stop'], hidden: [], sideways: 0 });
      assert.equal(await ev(`document.querySelector('.toast')`), null);
      await shot('failed');

      await exit();
      assert.equal(await ev(`document.querySelector('.orch-failed')`), null);
      await ev(`window.finish(200, { route: 'shop' })`);
      assert.ok(await seen(`!document.querySelector('[data-exit]')`), 'nothing left to exit');
      assert.deepEqual([(await at('#joinBody .join-state')).words, await ev(`document.querySelector('#joinBody code, .toast')`)], [['Asleep'], null]);
      await shot('asleep');

      await ev(`window.wake()`);
      assert.ok(await seen(`document.querySelector('#joinBody .gray-pulse')`), 'a wait wakes it');
      const waking = await at('#joinSheet h2, #joinBody .join-state, #joinBody p');
      assert.deepEqual([waking.hidden, waking.sideways], [[], 0]);
      assert.match(waking.words[1], /^Waking up/);
      await shot('waking');
      await press('#joinClose');
      assert.ok(await seen(`!document.querySelector('#joinSheet').open`), 'the panel closes');
      await press('#boardMenuOpen');
      assert.match((await at('#boardMenu [data-join-open]')).words[0], /^Orchestrator Waking up/);
      await shot('menu-waking');

      const until = new Date(Date.now() + 3600_000).toISOString();
      await ev(`window.limit(${JSON.stringify(until)})`);
      assert.ok(await seen(`document.querySelector('#boardMenu [data-join-open]').innerText.includes('Paused')`), 'the limit pauses it');
      assert.deepEqual((await at('#boardMenu [data-join-open]')).words, ['Orchestrator Paused'], 'the menu gives no time');
      await shot('menu-limit');
      await press('[data-join-open]');
      const clock = await ev(`BoardUI.usageClock(${JSON.stringify(until)})`);
      const limit = await at('#joinSheet h2, #joinBody .join-state, #joinBody .join-state + p');
      assert.deepEqual(limit, { words: ['Orchestrator', `Paused · resets ${clock}`, `Claude’s usage limit is reached, so it can’t answer until ${clock}. What waits on it waits until then, your messages too.`], hidden: [], sideways: 0 });
      assert.equal(await ev(`document.querySelector('#joinBody .orch-ctx').getBoundingClientRect().top >= document.querySelector('#joinBody .join-state + p').getBoundingClientRect().bottom`), true, 'the context line is clear of the words above it');
      assert.equal(await ev(`getComputedStyle(document.querySelector('#pauseBanner svg')).color === getComputedStyle(document.querySelector('#joinBody .muted')).color`), true, 'the banner is grey');
      await shot('limit');
    } finally { await tab.close(); }
  });
}
