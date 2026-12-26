// docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md
// The visual shell's sample is the markup the board's own scripts draw, and in Chrome its links dress that markup as the
// board does, in both themes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { VISUAL_SHELL } from './agent-briefs.mjs';
import { linkedSheets } from './board-css.mjs';

const shell = fs.readFileSync(VISUAL_SHELL, 'utf8');
const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js', 'ui-page-header.js', 'ui-sidebar.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

// Each element's tag and classes, in order: what the stylesheets read, with no words, times or handlers.
const skeleton = (html) => [...html.replace(/<!--[^]*?-->/g, '').matchAll(/<([a-z][\w-]*)([^>]*)>/g)]
  .map(([, tag, attrs]) => [tag, ...(/\bclass="([^"]*)"/.exec(attrs)?.[1].split(/\s+/).filter(Boolean) || [])].join('.')).join(' ');
const samples = skeleton(shell);
const holds = (html, what) => assert.ok(samples.includes(skeleton(html)), `board/visual-shell.html's ${what} is not what the board draws; copy its markup in again:\n${html}`);

const at = new Date().toISOString();

test("the shell's task card, thread and sidebar row are the board's own markup", () => {
  holds(ui.workLines({ key: 'w/C1', id: 'C1', kind: 'work', ref: 'T-12', lane: 'progress', title: 'Rate limits per API key', footer: [], tags: ['billing'], blockedBy: [], reviewers: [],
    prs: [{ number: 312, url: 'https://github.com/o/app/pull/312', status: 'open', state: 'OPEN', checks: { state: 'pass' } }],
    builder: { progress: 'Writing the limiter test', words: 'Writing the limiter test', at, started: at, phase: 'working' } }), 'task card');
  holds(ui.threadMessages([
    { ts: at, who: 'love', text: 'Can a key go over its limit?' },
    { ts: at, who: 'claude', text: 'Yes, for one minute. The limiter counts **whole minutes**.' },
    { ts: at, who: 'claude', kind: 'status', text: 'Writing the limiter test' },
  ], {}), 'thread');
  const site = { route: 'shop', title: 'Shop', board: true, count: 1, created: at, icon: '<span class="icon">S</span>',
    sub: { status: { word: 'working', colour: 'orange', shape: 'pulse', since: null }, stale: false, chips: [{ lane: 'progress', text: '3 doing' }, { lane: 'todo', text: '9 todo' }] } };
  const sidebar = ui.sidebar({ total: 1, sites: [site], hub: { tone: 'ok', word: 'healthy', detail: '' }, notifications: { state: 'on' } }, { here: 'shop' });
  holds(sidebar.match(/<a class="sb-row on"[^]*?<\/a>/)[0], 'sidebar row');
});

const chrome = sharedChrome();
// The shell as a file, with extra at the end of its main, its links pointed at the repo's stylesheets. → its URL
function pageOf(extra = '') {
  const file = path.join(tempDir('visual-shell-'), 'page.html');
  const href = (name) => new URL(name === 'colors.css' ? '../shared/colors.css' : `./public/${name}`, import.meta.url).href;
  fs.writeFileSync(file, shell.replace(/href="\.\.\/\.\.\/([\w-]+\.css)"/g, (_, name) => `href="${href(name)}"`).replace('</main>', `${extra}</main>`));
  return pathToFileURL(file).href;
}
async function look(url, width, scheme, expression) {
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Page.enable');
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(m); } }); });
    await tab.cdp('Page.navigate', { url });
    await loaded;
    return (await tab.cdp('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  } finally { await tab.close(); }
}

const LOOK = `(() => {
  const css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
  const box = (sel) => document.querySelector(sel).getBoundingClientRect();
  const probe = document.body.appendChild(document.createElement('i'));
  const colour = (name) => { probe.style.color = 'var(' + name + ')'; return getComputedStyle(probe).color; };
  const frame = document.querySelector('.sidebar').closest('.frame-body').getBoundingClientRect();
  const side = box('.sidebar');
  return {
    ground: css('body', 'backgroundColor') === colour('--bg'), card: css('.lane .list', 'backgroundColor') === colour('--panel'),
    owner: css('.msg.love', 'backgroundColor') === colour('--accent-soft'), working: css('.msg.builder-status', 'color') === colour('--color-notice'),
    resolves: css('.actions .resolves', 'backgroundColor') === colour('--color-notice'), text: css('.item .title', 'fontSize'), button: css('.actions button', 'borderRadius'),
    sidebar: css('.sidebar', 'visibility') === 'visible' && side.left >= frame.left && side.right <= frame.right && side.top >= frame.top && side.height > 40,
    bg: css('body', 'backgroundColor'),
    fits: document.documentElement.scrollWidth <= innerWidth,
  };
})()`;

test("the shell's samples take the board's own look at 390px and 1280px, in the light and the dark theme", { skip: !chromeInstalled }, async () => {
  const url = pageOf();
  for (const width of [390, 1280]) {
    for (const [scheme, bg] of [['light', 'rgb(242, 242, 247)'], ['dark', 'rgb(0, 0, 0)']]) {
      assert.deepEqual(await look(url, width, scheme, LOOK), {
        ground: true, card: true, owner: true, working: true, resolves: true, text: '14px', button: '12px', sidebar: true, bg, fits: true,
      }, `${scheme} at ${width}px`);
    }
  }
});

test('a sheet draws inside its frame, a page of lanes still scrolls, and a screen of another app in a shadow root takes none of the board\'s styles', { skip: !chromeInstalled }, async () => {
  const url = pageOf(`<figure class="frame"><div class="frame-body" id="own"><div class="view-board"></div><section class="sheet"><div class="sheet-head"><h2>Notes</h2></div></section></div></figure>
    <figure class="frame"><div class="frame-body"><div id="app"><template shadowrootmode="open"><button>Buy</button></template></div></div></figure>`);
  const seen = await look(url, 1280, 'light', `(() => {
    const frame = document.querySelector('#own').getBoundingClientRect();
    const sheet = document.querySelector('.sheet').getBoundingClientRect();
    return { sheet: sheet.top >= frame.top && sheet.bottom <= frame.bottom, scroll: getComputedStyle(document.documentElement).overflowY,
      app: getComputedStyle(document.querySelector('#app').shadowRoot.querySelector('button')).borderRadius };
  })()`);
  assert.equal(seen.sheet, true);
  assert.equal(seen.scroll, 'visible');
  assert.notEqual(seen.app, '12px');
});

test("the shell links the shared colours, the board's sheets in their one order, then the sidebar's", () => {
  const sheets = linkedSheets(shell);
  assert.equal(sheets[0], 'colors.css');
  assert.equal(sheets.at(-1), 'sidebar.css');
  assert.deepEqual([...shell.matchAll(/<link [^>]*href="([^"]+)"/g)].map((m) => m[1]), sheets.map((name) => `../../${name}`), 'each from the folder the board serves its stylesheets in');
});
