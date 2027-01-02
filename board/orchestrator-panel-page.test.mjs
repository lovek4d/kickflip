// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
// [The orchestrator's waits are in its one sheet](../docs/adr/2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md)
// The board menu and its Orchestrator sheet in headless Chrome, at phone and desktop widths, light and dark: the board's
// real scripts and styles over a board the page answers itself, driven with real clicks. With KICKFLIP_SHOTS naming a
// folder, each state is also saved there as a PNG to look at.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openTab } from '../shared/chrome.mjs';
import { STILL, untilInPage } from '../shared/page-wait.mjs';
import { chromeInstalled, setScreen, sharedChrome } from '../shared/test-helpers.mjs';
import { appPage, servePages } from './app-page.mjs';

const chrome = sharedChrome();
const shots = process.env.KICKFLIP_SHOTS;

// Runs in the page: mounts a board whose orchestrator is on a task, with a context reading. win.finish(status, body)
// answers the exit its Exit asks for, and win.wake() is the board after that exit, with a wait that starts a new session.
function mount() {
  const win = /** @type {any} */ (window);
  localStorage.clear();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const card = { key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'progress', title: 'Audit log filters keep their place on reload', internal: true, working: true,
    deps: [], blockedBy: [], manualSteps: [], othersAt: [], tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [], next: 'Land it' };
  // More waits than any screen here shows at once, the first of them on a second card.
  const ago = (minutes) => new Date(Date.now() + minutes * -60_000).toISOString();
  const other = { ...card, key: 'w/T-22', id: 'T-22', ref: 'T-22', title: 'Exports name their time zone', working: false };
  const orchestratorWaits = Array.from({ length: 24 }, (_, i) => ({ key: i ? `w/E-${i}` : 'w/T-22', ref: i ? `E-${i}` : 'T-22', title: i ? `Question ${i} from another board, long enough to wrap on a phone` : other.title,
    kind: 'reply', since: ago(i + 3), owed: ago(i + 3), step: 'act on the owner’s reply', tone: 'grey' }));
  const answer = () => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [{ ...card, workingSince: ago(2) }, other], orchestratorWaits, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, holdChoices: [],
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
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  let changed;
  win.wake = () => {
    win.after = { join: null, orchestrator: 'waking', wakingSince: new Date().toISOString(), items: [{ ...card, working: false }] };
    changed({});
  };
  win.logOut = () => {
    win.after = { join: { command: 'claude attach 8b2d4e61', running: true }, orchestrator: 'loggedout', items: [{ ...card, working: false }, other] };
    changed({});
  };
  win.calm = () => {
    win.after = { join: { command: 'claude attach 8b2d4e61', running: true }, orchestrator: 'awake', orchestratorWaits: [], items: [{ ...card, working: false }, other] };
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

/** @type {Awaited<ReturnType<typeof servePages>>} */
let pages;
let url = '';
before(async () => {
  const page = appPage(mount);
  pages = await servePages((at) => at === '/page.html' && page);
  url = `${pages.origin}/page.html`;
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

for (const [width, height, scheme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [1280, 900, 'dark']])) {
  test(`at ${width}px ${scheme} the board menu's Orchestrator row opens a sheet with its state, what it is on, a list of waits that scrolls between them, and joining it and a red Exit always in reach; it says a failed exit's reason in itself, reads Asleep, Waking up, Paused at the usage limit and Logged out, and a tapped wait opens its task`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    try {
      const ev = async (expression) => {
        const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
        return result.value;
      };
      // What the page expression answers in the first frame it is truthy with nothing sliding, or null once the wait runs out.
      const seen = (expression) => ev(untilInPage(`${STILL} && (${expression})`));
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
      await setScreen(tab, { width, height, scale: 2, touch: width < 600 });
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await tab.cdp('Page.navigate', { url });
      assert.ok(await seen(`document.querySelector('details.item[data-key="w/T-21"]') && !document.querySelector('#boardMenuOpen').disabled`), 'the board is drawn');

      await press('#boardMenuOpen');
      assert.deepEqual(await at('#boardMenu .board-menu-item'), { words: ['Filters All ›', 'Orchestrator Thinking 24', 'Settings'], hidden: [], sideways: 0 });
      await shot('menu');

      await press('[data-join-open]');
      const parts = '#joinSheet h2, #joinState p, #joinFoot p, #joinFoot code, #joinFoot button';
      const sheet = await at(parts);
      assert.deepEqual([sheet.hidden, sheet.sideways], [[], 0]);
      assert.deepEqual(sheet.words.slice(0, 5), ['Orchestrator', 'Thinking', 'Context window 84% used', 'To join, run this in a terminal on the Mac that runs the hub:', 'claude attach 3f9a1c7e']);
      assert.deepEqual(sheet.words.slice(-2), ['It will restart automatically when needed.', 'Exit']);
      const { red, ...exitLook } = await ev(`(${look})('[data-exit]')`);
      assert.deepEqual(exitLook, { fill: red, weight: '600', opacity: '1' });
      assert.deepEqual((await at('#joinWaits h3')).words, ['NOW', 'WAITING · 24 in the order it takes them']);
      assert.match((await at('.waits-now')).words[0], /^T-21 Audit log filters keep their place on reload thinking \(2m\)$/);
      await shot('sheet');
      assert.ok(await ev(`(() => { const list = document.querySelector('#joinWaits'); list.scrollTop = list.scrollHeight; return list.scrollTop > 0; })()`), 'the list scrolls');
      const end = await at(`${parts}, #joinWaits .waits-row:last-child .waits-title`);
      assert.deepEqual([end.hidden.filter((words) => !words.startsWith('Audit log')), end.sideways], [[], 0], 'the last wait shows, with the state and Exit still on screen');
      await shot('scrolled');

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
      assert.deepEqual([(await at('.join-state')).words, (await at('[data-exit]')).words], [['Thinking'], ['Exiting…']]);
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
      assert.deepEqual([(await at('.join-state')).words, await ev(`document.querySelector('#joinSheet code, .toast')`)], [['Asleep'], null]);
      await shot('asleep');

      await ev(`window.wake()`);
      assert.ok(await seen(`document.querySelector('#joinState .gray-pulse')`), 'a wait wakes it');
      const waking = await at('#joinSheet h2, #joinState p, #joinFoot p');
      assert.deepEqual([waking.hidden, waking.sideways], [[], 0]);
      assert.match(waking.words[1], /^Waking up/);
      await shot('waking');
      await press('#joinClose');
      assert.ok(await seen(`!document.querySelector('#joinSheet').open`), 'the sheet closes');
      await press('#boardMenuOpen');
      assert.match((await at('#boardMenu [data-join-open]')).words[0], /^Orchestrator Waking up/);
      await shot('menu-waking');

      const until = new Date(Date.now() + 3600_000).toISOString();
      await ev(`window.limit(${JSON.stringify(until)})`);
      assert.ok(await seen(`document.querySelector('#boardMenu [data-join-open]').innerText.includes('Paused')`), 'the limit pauses it');
      assert.deepEqual((await at('#boardMenu [data-join-open]')).words, ['Orchestrator Paused 24'], 'the menu gives no time');
      await shot('menu-limit');
      await press('[data-join-open]');
      const clock = await ev(`BoardUI.usageClock(${JSON.stringify(until)})`);
      const limit = await at('#joinSheet h2, .join-state, .orch-says');
      assert.deepEqual(limit, { words: ['Orchestrator', `Paused · resets ${clock}`, `Claude’s usage limit is reached, so it can’t answer until ${clock}. What waits on it waits until then, your messages too.`], hidden: [], sideways: 0 });
      assert.equal(await ev(`getComputedStyle(document.querySelector('#pauseBanner svg')).color === getComputedStyle(document.querySelector('#joinFoot .muted')).color`), true, 'the banner is grey');
      await shot('limit');

      await ev(`window.calm()`);
      assert.ok(await seen(`document.querySelector('.waits-none')`), 'with nothing waiting the sheet stays open and says so');
      assert.deepEqual((await at('.waits-none')).hidden, []);
      await shot('nothing-waiting');

      await ev(`window.logOut()`);
      assert.ok(await seen(`document.querySelector('.orch-says.danger')`), 'logged out');
      assert.deepEqual((await at('.join-state, .orch-says')).words, ['Logged out', 'Claude is logged out: tap Reauth on the hub page. These wait until you do.']);
      await shot('logged-out');
      await press('[data-wait-open="w/T-22"]');
      const stays = width >= 900;
      assert.ok(await seen(`document.querySelector('#joinSheet').open === ${stays} && document.querySelector('details.item[data-key="w/T-22"]').open`), stays ? 'the task opens beside the sheet' : 'the sheet makes way for the task');
      assert.deepEqual((await at('details.item[data-key="w/T-22"] > summary')).hidden, []);
      await shot('task');
    } finally { await tab.close(); }
  });
}
