// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
// The state each logo shows, and a real Chrome with the shared sidebar.js and sidebar.css: its colour and its pulse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const pub = fileURLToPath(new URL('./public/', import.meta.url));
const colors = fileURLToPath(new URL('../shared/colors.css', import.meta.url));
const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-header.js', 'ui-page-header.js', 'ui-sidebar.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
const { logoState } = context.BoardUI;
const ORDER = ['fault', 'busy', 'paused', 'working', 'thinking', 'idle'];
const site = (route, doing, more = {}) => ({ route, title: route, board: true, icon: '', state: 'up', doing, ...more });
const host = (...sites) => ({ sites, hub: { tone: 'ok', word: 'healthy' }, pause: { state: 'normal' } });
const state = (...args) => logoState(...args)?.state;

test("a board's logo shows its own board's state, and a page of no board and the sidebar the highest on the host", () => {
  for (const [i, high] of ORDER.entries()) {
    for (const low of ORDER.slice(i)) {
      const data = host(site('a', low), site('b', high));
      assert.equal(state(data, { here: 'a' }), low, `${low} beside ${high}`);
      assert.equal(state(data), high, `${high} over ${low}`);
      for (const here of ['_hub/', '_hub/settings']) assert.equal(state(data, { here }), high);
    }
  }
  assert.equal(state(host()), 'idle', 'no board at all');
  assert.equal(state(host({ route: 'p', title: 'P', board: false, doing: null })), 'idle');
});

test('a page that cannot reach the host is a fault on both logos, a site down on the host’s alone, and nothing shows before any data', () => {
  const data = host(site('a', 'working'));
  for (const scope of [{ here: 'a' }, {}]) assert.deepEqual({ ...logoState(data, { ...scope, offline: true }) }, { state: 'fault', words: "can't reach the host" });
  const down = { ...data, hub: { tone: 'down' } };
  assert.deepEqual([state(down, { here: 'a' }), state(down)], ['working', 'fault']);
  assert.equal(logoState(null), null);
});

test('each state has its words, a fault saying which it is', () => {
  const words = (data, opts) => logoState(data, opts).words;
  assert.deepEqual(ORDER.slice(1).map((s) => words(host(site('a', s)))), ['the host is busy', 'paused', 'working', 'thinking', 'idle']);
  const deaf = host(site('a', 'fault', { listen: 'deaf' }));
  assert.deepEqual([words(deaf, { here: 'a' }), words(deaf)], ['Claude not listening', 'Claude not listening on a board']);
  const down = { ...host(site('a', 'fault', { state: 'down' })), hub: { tone: 'down' } };
  assert.deepEqual([words(down, { here: 'a' }), words(down)], ["the board's server is down", 'a site is down']);
});

const SCRIPTS = ['ui-progress-bar.js', 'ui-icon-text.js', 'ui.js', 'ui-page-header.js', 'ui-sidebar.js', 'popup.js', 'col-resize.js', 'sidebar.js'];
const FIXTURE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
${[colors, ...['style.css', 'base.css', 'sidebar.css', 'page.css'].map((f) => `${pub}${f}`)].map((f) => `<link rel="stylesheet" href="${f}">`).join('')}</head>
<body class="has-sidebar"><aside id="sidebar" class="sidebar"></aside><div id="sidebarScrim" class="sidebar-scrim"></div>
<script>localStorage.clear();</script>
${SCRIPTS.map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>
document.body.insertAdjacentHTML('afterbegin', BoardUI.header({ lead: 'logo', title: 'Shop' }));
BoardUI.focusLeftPane = () => {}; // ui.js's, which the app shell loads besides
BoardUI.changes = { of: () => null, watch() {} }; // changes.js's, likewise
const data = (a, b) => ({ sites: [['a', a], ['b', b]].map(([route, doing]) => ({ route, title: route, board: true, icon: '', state: 'up', doing })), hub: { tone: 'ok', word: 'healthy' }, pause: { state: 'normal' } });
const arrows = (side) => [...document.querySelectorAll('.top a.hub .logo-arrows')].find((el) => Boolean(el.closest('.sidebar')) === side);
const bare = arrows(false) && getComputedStyle(arrows(false)).fill;
const side = Sidebar.mount({ here: 'a', data: data('idle', 'idle') });
const first = [arrows(false), arrows(true)];
const color = (name) => { const el = document.createElement('i'); el.style.color = name; document.body.append(el); const got = getComputedStyle(el).color; el.remove(); return got; };
const look = () => [arrows(false), arrows(true)].map((el) => { const s = getComputedStyle(el); return { fill: s.fill, moves: s.animationName, lasts: s.animationDuration, fades: s.transitionDuration, label: el.closest('a').getAttribute('aria-label'), title: el.closest('a').title }; });
const show = (a, b) => { side.setData(data(a, b)); for (const el of first) for (const t of el.getAnimations()) if (t instanceof CSSTransition) t.finish(); return look(); };
const kept = () => arrows(false) === first[0] && arrows(true) === first[1];
const dot = () => { const s = getComputedStyle(arrows(false).closest('a'), '::after'); const o = getComputedStyle(arrows(true).closest('a'), '::after'); return { drawn: s.content !== 'none', fill: s.backgroundColor, size: s.width, top: s.top, right: s.right, sidebars: o.content !== 'none' }; };
</script></body></html>`;

const chrome = sharedChrome();
async function withPage({ motion = 'no-preference', scheme = 'light' }, use) {
  const file = path.join(tempDir('logo-arrows-'), 'page.html');
  fs.writeFileSync(file, FIXTURE);
  const tab = await openTab(chrome.port);
  try {
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 700, deviceScaleFactor: 1, mobile: false });
    await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }, { name: 'prefers-color-scheme', value: scheme }] });
    await tab.cdp('Page.enable');
    const loaded = new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(undefined); } }); });
    await tab.cdp('Page.navigate', { url: `file://${file}` });
    await loaded;
    await use(async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
      return result.value;
    });
  } finally { await tab.close(); }
}
const skip = { skip: !chromeInstalled };
const ORANGE = 'rgb(240, 173, 84)';
const COLOURS = { fault: '--color-danger', busy: '--color-quiet', paused: '--color-quiet', thinking: '--color-info', idle: '--color-quiet' };
const STILL = ['fault', 'idle'];

for (const scheme of ['light', 'dark']) {
  test(`in ${scheme} mode each logo's arrows take its own state's colour and pulse unless it is a fault or idle, and no header is redrawn`, skip, async () => {
    await withPage({ scheme }, async (ev) => {
      assert.equal(await ev('bare'), ORANGE, 'the drawing’s orange before any data');
      for (const doing of ORDER) {
        const [page, sidebar] = await ev(`show('${doing}', 'idle')`);
        const colour = COLOURS[doing] ? await ev(`color('var(${COLOURS[doing]})')`) : ORANGE;
        for (const logo of [page, sidebar]) {
          assert.equal(logo.fill, colour, doing);
          assert.deepEqual([logo.moves, logo.lasts], STILL.includes(doing) ? ['none', '0s'] : ['sb-pulse', '1.4s'], doing);
        }
      }
      assert.equal(await ev('kept()'), true);
    });
  });
}

test("another board's state shows on the sidebar's logo and not on the header's, each named in its own label", skip, async () => {
  await withPage({}, async (ev) => {
    const [red, quiet] = [await ev("color('var(--color-danger)')"), await ev("color('var(--color-quiet)')")];
    const [page, sidebar] = await ev("show('working', 'fault')");
    assert.deepEqual([page.fill, page.label, page.title], [ORANGE, 'Boards, working', 'Working']);
    assert.deepEqual([sidebar.fill, sidebar.label], [red, 'Hide boards, Claude not listening on a board']);
    const held = await ev("show('idle', 'busy')");
    assert.deepEqual(held.map((l) => [l.fill, l.moves]), [[quiet, 'none'], [quiet, 'sb-pulse']], 'only the other board has something held');
    assert.equal(await ev('kept()'), true);
  });
});

test('with reduced motion nothing moves or fades, and the colours stay', skip, async () => {
  await withPage({ motion: 'reduce' }, async (ev) => {
    for (const doing of ORDER) for (const logo of await ev(`show('${doing}', '${doing}')`)) assert.deepEqual([logo.moves, logo.fades], ['none', '0s'], doing);
    assert.equal((await ev("show('working', 'idle')"))[0].fill, ORANGE);
  });
});

test("a new version ready is a blue dot at the top right of the header's logo alone, and no state draws one", skip, async () => {
  await withPage({}, async (ev) => {
    for (const doing of ORDER) assert.equal(await ev(`show('${doing}', 'idle'), dot().drawn`), false, doing);
    await ev("side.setUpdate('ready')");
    assert.deepEqual(await ev('dot()'), { drawn: true, fill: await ev("color('var(--accent)')"), size: '10px', top: '3px', right: '3px', sidebars: false });
    assert.equal(await ev('look()[0].label'), 'Boards, idle, new version ready');
  });
});
