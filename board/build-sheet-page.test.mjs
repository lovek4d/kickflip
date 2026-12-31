// [One Build button carries a task's build](../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
// The open card's Build button and its build sheet in headless Chrome, at phone and desktop widths, web and app: the
// board's real scripts and styles over a board the page answers itself, driven with real clicks. With KICKFLIP_SHOTS
// naming a folder, each state is also saved there as a PNG to look at.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { STILL, untilInPage } from '../shared/page-wait.mjs';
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

// Runs in the page: mounts a board of one card, whose build is win.build and its output win.log; win.show(build, log)
// shows another, and win.posts holds what the taps sent. win.main is the base branch's, null with none.
function mount() {
  const win = /** @type {any} */ (window);
  Object.assign(win, { build: {}, log: '', posts: [], main: null });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const card = () => ({ key: 'w/T-21', id: 'T-21', ref: 'T-21', kind: 'work', lane: 'review', title: 'Audit log filters keep their place on reload', internal: true, holdable: true, hasNotes: true, deps: [], blockedBy: [],
    manualSteps: [], othersAt: [], tags: [], reviewers: [], extraReviewers: [], prs: [], footer: [], try: { script: true, changes: true, state: null, since: null, sha: 'a1b2c3d4', stale: false, url: null, port: null, ...win.build } });
  const answer = () => ({ title: 'Shop', generatedAt: new Date().toISOString(), items: [card()], main: win.main, files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  win.fetch = async (to, opts = {}) => {
    const { pathname: p, searchParams } = new URL(String(to), location.href);
    if (opts.method === 'POST' && p.includes('/api/try')) { win.posts.push(p.replace('/shop', '')); return json({ status: 'started' }); }
    if (p.endsWith('/api/logs')) {
      // Line i came i × 9 s into the build, which started 700 s ago and last printed 250 s ago.
      const now = Date.now();
      const output = () => ({ text: win.log, start: 0, line: win.log.lastIndexOf('\n') + 1, size: win.log.length, times: win.log ? win.log.replace(/\n$/, '').split('\n').map((_, i) => i * 9000) : [], started: now - 700_000, last: win.log ? now - 250_000 : null, now });
      return json({ runs: [], scripts: [], builds: JSON.parse(searchParams.get('held')).builds.map(output) });
    }
    return json(p.endsWith('/api/board') ? answer() : p.endsWith('/api/thread') ? [] : p.endsWith('/api/sync') ? { threads: {}, notes: {}, questions: {} } : {});
  };
  win.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };
  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'Shop' });
  let signalled = () => {};
  win.show = (build, log = win.log) => { Object.assign(win, { build, log }); signalled(); };
  win.BoardView.create(root, '/shop', { signal: (fn) => { signalled = fn; return () => {}; }, streaming: () => true }).mount();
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

const TASK = 'details.item[data-key="w/T-21"]';
const BUTTON = `${TASK} .action-row.workflow [data-build], ${TASK} .action-row.workflow [data-build-open]`;
const LONG = `node_modules/${'a-long-path-with-no-spaces/'.repeat(12)}index.js`;
const LOG = [...Array.from({ length: 90 }, (_, i) => `transforming (${i}) src/components/Part${i}.tsx`), LONG].join('\n');

// Runs in the page: how list's rows of timed lines (ui-timed-lines.js) lie. clear is the least gap between the column of
// times and a row's text, over how far the text runs past the list, and dropped the rows whose text starts below the line
// their time is on.
function laidOut(list) {
  const lines = list.querySelector('.tlines');
  const column = lines.getBoundingClientRect().left + parseFloat(getComputedStyle(lines).paddingLeft) - 8;
  const rows = [...lines.children].filter((row) => row.textContent).map((row) => {
    const range = document.createRange();
    range.selectNodeContents(row);
    return { top: row.getBoundingClientRect().top, rects: [...range.getClientRects()].filter((c) => c.width > 0) };
  });
  const rects = rows.flatMap((r) => r.rects);
  return { clear: Math.min(...rects.map((c) => c.left)) - column, over: Math.max(...rects.map((c) => c.right)) - list.getBoundingClientRect().right,
    dropped: rows.filter((r) => Math.min(...r.rects.map((c) => c.top)) - r.top > 9).length };
}

// Runs in the page: an agent's activity in a box as wide as the window, and what a selection of it copies.
function activity() {
  const box = document.body.appendChild(document.createElement('div'));
  box.id = 'activity';
  box.className = 'reader-activity';
  const at = new Date(2026, 11, 21, 12, 52).toISOString();
  const long = `/Users/someone/${'a-long-path-with-no-spaces/'.repeat(8)}notes.md`;
  box.innerHTML = /** @type {any} */ (window).BoardUI.runActivity([{ at, tool: 'Bash', arg: long }, { at, text: long }, { at, lane: 'a', start: 'Probe' }, { at, text: 'Two\n\nparagraphs.' }],
    [{ lane: 'a', state: 'done', description: 'Probe' }]).steps;
  getSelection().selectAllChildren(box);
  const copied = String(getSelection());
  getSelection().removeAllRanges();
  return { copied, times: [...box.querySelectorAll('.tl-at')].map((el) => getComputedStyle(el, '::before').content), tags: box.querySelectorAll('.act-lane').length };
}

// Runs in the page: the button's face and colour, and the sheet's layout, its buttons left to right.
function measure(selector) {
  const button = /** @type {HTMLElement} */ (document.querySelector(selector));
  const sheet = /** @type {HTMLDialogElement} */ (document.querySelector('#buildSheet'));
  const body = /** @type {HTMLElement} */ (sheet.querySelector('.reader-body'));
  const probe = document.body.appendChild(document.createElement('i'));
  const colour = (name) => { probe.style.color = `var(--${name})`; return getComputedStyle(probe).color; };
  const names = { notice: colour('color-notice'), danger: colour('color-danger'), success: colour('color-success'), accent: colour('accent'), quiet: colour('color-quiet') };
  const onAccent = colour('on-accent');
  probe.remove();
  const named = (el) => Object.entries(names).find(([, value]) => value === getComputedStyle(el).backgroundColor)?.[0] || 'plain';
  const box = sheet.getBoundingClientRect();
  return {
    button: [button.textContent, named(button), Boolean(button.querySelector('.it-spinner'))],
    open: sheet.open && !sheet.classList.contains('closing'),
    // The text colour, border and opacity of the task's button and of the sheet's right one.
    looks: [button, sheet.querySelector('.send-actions > :last-child')].map((el) => { if (!el) return null; const s = getComputedStyle(el); return [s.color === onAccent, s.borderTopColor === s.backgroundColor, s.opacity, s.textDecorationLine]; }),
    foot: [...sheet.querySelectorAll('.send-actions > *')].map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, colour: named(el), off: /** @type {HTMLButtonElement} */ (el).disabled === true, width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top), inside: r.left >= box.left && r.right <= box.right && r.bottom <= innerHeight }; }),
    note: sheet.querySelector('.build-note')?.textContent || '',
    sideways: Math.max(document.documentElement.scrollWidth - innerWidth, body.scrollWidth - body.clientWidth),
    end: body.scrollHeight - body.scrollTop - body.clientHeight, scrolls: body.scrollHeight > body.clientHeight,
    confirm: document.querySelector('dialog.confirm-modal[open] .confirm-message')?.textContent || null,
    posts: /** @type {any} */ (window).posts,
  };
}

// The app's words are the longer, so the phone has them.
for (const [width, height, kind] of /** @type {[number, number, string][]} */ ([[390, 844, 'app'], [1280, 900, 'web']])) {
  test(`at ${width}px the ${kind} Build button and its sheet carry a build from start to end`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    try {
      const ev = async (expression) => {
        const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
        return result.value;
      };
      // What the page expression answers in the first frame it is truthy with nothing sliding (a spinner's turn has no
      // end to wait for), or null once the wait runs out.
      const seen = (expression) => ev(untilInPage(`${STILL} && (${expression})`));
      const now = () => ev(`(${measure})(${JSON.stringify(BUTTON)})`);
      // The page as measured once the condition holds of it, or as it stands when it never does, for the assertions to name.
      const reach = async (condition) => await seen(`((at) => (${condition})(at) && at)((${measure})(${JSON.stringify(BUTTON)}))`) || now();
      const shot = async (name) => {
        if (!shots) return;
        const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shots, `${width}-${kind}-${name}.png`), Buffer.from(data, 'base64'));
      };
      const press = async (selector) => {
        const at = await ev(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(selector)})].at(-1).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      };
      const show = (build, log) => ev(`show(${JSON.stringify({ kind, ...build })}${log === undefined ? '' : `, ${JSON.stringify(log)}`})`);

      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await tab.cdp('Page.enable');
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.navigate', { url });
      await loaded;
      const drawn = (selector) => seen(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
      assert.ok(await drawn(`${TASK} > summary`), 'the task is drawn');
      await ev(`document.querySelector(${JSON.stringify(`${TASK} > summary`)}).click()`);
      assert.ok(await drawn(BUTTON), 'the open task has its Build button');
      const open = kind === 'web' ? 'Visit' : 'Install';
      const up = kind === 'web' ? { port: 8500 } : { url: 'https://m/app.apk' };

      assert.deepEqual((await now()).button, ['Build', 'plain', false]);
      await shot('1-idle');
      await press(BUTTON);
      let at = await reach((p) => p.posts.length === 1 || p.confirm);
      assert.deepEqual([at.posts, at.confirm], [['/api/try'], null], 'one tap starts it, with no question');

      await show({ state: 'running', since: 's0', waits: "next, after T-9's tests" }, '');
      assert.deepEqual((await reach((p) => p.button[0] === 'Waiting…')).button, ['Waiting…', 'accent', false]);
      await press(BUTTON);
      at = await reach((p) => p.open && p.note);
      assert.deepEqual([at.note, at.foot.map((b) => [b.text, b.off])], ["Next, after T-9's tests.", [['Kill', false], [open, true]]], 'a waiting build says behind what, and can be killed');
      await shot('1-waiting');
      await ev("document.querySelector('#buildSheet').close()");

      await show({ state: 'running', since: 's1', waits: undefined }, LOG);
      assert.deepEqual((await reach((p) => p.button[0] === 'Building…')).button, ['Building…', 'notice', true]);
      await press(BUTTON);
      at = await reach((p) => p.open && p.scrolls && p.end <= 1);
      assert.deepEqual([at.open, at.foot.map((b) => [b.text, b.colour, b.off])], [true, [['Kill', 'plain', false], [open, 'accent', true]]]);
      assert.ok(at.foot.every((b) => b.inside && b.height >= 44 && b.top === at.foot[0].top && Math.abs(b.width - at.foot[0].width) <= 1), `two halves of one row: ${JSON.stringify(at.foot)}`);
      assert.ok(at.scrolls && at.end <= 1, `the output scrolls inside the sheet and shows its end, was ${at.end} from it`);
      assert.ok(at.sideways <= 0, `nothing scrolls sideways, was ${at.sideways}`);
      await shot('2-building');
      // docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md
      const column = await ev(`(() => {
        const log = document.querySelector('#buildSheet .build-log');
        const marks = [...log.querySelectorAll('.tl-at')];
        const drawn = marks.map((el) => { const s = getComputedStyle(el, '::before'); return { at: s.content, colour: s.color, figures: s.fontVariantNumeric }; });
        const rows = (${laidOut})(log);
        const last = log.querySelector('.build-now');
        return { count: marks.length, first: drawn[0].at, last: drawn.at(-1), words: getComputedStyle(last.querySelector('.build-words'), '::after').content,
          ...rows, muted: getComputedStyle(last).color === drawn[0].colour, figures: drawn[0].figures };
      })()`);
      assert.deepEqual([column.count, column.first, column.words], [LOG.split('\n').length + 1, '"0:00"', '"no new output (4m)"']);
      assert.match(column.last.at, /^"11:4\d"$/);
      assert.ok(column.clear >= 4 && column.over <= 0 && column.dropped === 0, `every row of the output, a wrapped line's too, keeps clear of the times and inside the box, from its time's line down: ${JSON.stringify(column)}`);
      assert.deepEqual([column.muted, column.figures], [true, 'tabular-nums']);
      // This listener runs after the sheet's own, so the sheet has read the scroll once it resolves.
      await ev("new Promise((ok) => { const b = document.querySelector('#buildSheet .reader-body'); b.addEventListener('scroll', () => ok(1), { once: true }); b.scrollTop = 0; })");
      await show({ state: 'running', since: 's1' }, `${LOG}\nmore`);
      assert.ok(await seen("document.querySelector('#buildSheet .build-log').textContent.endsWith('more')"), 'the output is read again while it builds');
      assert.equal(await ev("document.querySelector('#buildSheet .reader-body').scrollTop"), 0, 'a reader who scrolled up stays there');
      // A real copy of the whole output, its counting row included: the script's own words, blank lines and all.
      const spaced = 'npm ci\n\n\nadded 412 packages\n';
      await show({ state: 'running', since: 's1' }, spaced);
      assert.ok(await seen("document.querySelector('#buildSheet .build-log').textContent.startsWith('npm ci')"));
      const copied = await ev(`(() => { const log = document.querySelector('#buildSheet .build-log'); getSelection().selectAllChildren(log); const text = String(getSelection());
        let sent = null; document.addEventListener('copy', () => { sent = String(getSelection()); }, { once: true }); document.execCommand('copy'); getSelection().removeAllRanges(); return [text, sent]; })()`);
      assert.deepEqual(copied.map((text) => text?.replace(/\n$/, '')), [spaced.trimEnd(), spaced.trimEnd()]);
      await shot('2-quiet');
      await show({ state: 'running', since: 's1' }, '');
      assert.ok(await seen(`getComputedStyle(document.querySelector('#buildSheet .build-words'), '::after').content === '"No output yet (11m)"'`));
      await shot('2-none');
      await show({ state: 'running', since: 's1' }, LOG);
      assert.ok(await seen("document.querySelectorAll('#buildSheet .tl-at').length > 50"));

      await show({ state: 'failed', since: 's1' });
      at = await reach((p) => p.button[1] === 'danger' && p.foot[0]?.text === 'Rebuild');
      assert.deepEqual([at.button, at.foot.map((b) => [b.text, b.off])], [['Build', 'danger', false], [['Rebuild', false], [open, true]]]);
      await shot('3-failed');
      await press('[data-build-rebuild]');
      at = await reach((p) => p.posts.length === 2 || p.confirm);
      assert.deepEqual([at.posts, at.confirm], [['/api/try', '/api/try'], null], 'Rebuild asks nothing');
      await show({ state: 'running', since: 's2' });
      assert.equal((await reach((p) => p.foot[0]?.text === 'Kill')).foot[0].text, 'Kill');
      await show({ state: 'ready', since: 's2', ...up });
      at = await reach((p) => p.button[1] === 'success' && p.foot[1]?.colour === 'accent');
      assert.deepEqual([at.button, at.foot.map((b) => [b.text, b.colour, b.off]), at.note], [['Built', 'success', false], [['Kill', 'plain', false], [open, 'accent', false]], '']);
      await shot('4-up');
      // A commit arrives with the sheet open: both buttons turn a solid gray, and the right one still opens the build.
      await show({ state: 'ready', since: 's2', stale: true, untested: true, ...up });
      at = await reach((p) => p.button[1] === 'quiet' && p.note);
      assert.deepEqual([at.button, at.foot.map((b) => [b.text, b.colour, b.off])], [['Built', 'quiet', false], [['Kill', 'plain', false], ['Rebuild', 'plain', false], [`${open} (stale)`, 'quiet', false]]]);
      assert.deepEqual(at.looks, [[true, true, '1', 'none'], [true, true, '1', 'none']], 'the sheet’s gray is the task’s: text, border and full strength');
      assert.equal(await ev("document.querySelector('#buildSheet .send-actions > a').getAttribute('href')"), kind === 'web' ? 'http://127.0.0.1:8500/' : up.url);
      assert.ok(at.foot.every((b) => b.inside && b.top === at.foot[0].top && b.height === 44), `three buttons on one row, each one line: ${JSON.stringify(at.foot)}`);
      assert.equal(at.note, 'Not tested yet.');
      await shot('5-stale');
      await press('[data-build-rebuild]');
      at = await reach((p) => p.posts.length === 3 || p.confirm);
      assert.deepEqual([at.posts.slice(2), at.confirm], [['/api/try'], null], 'one tap rebuilds it, with no question');
      await show({ state: 'running', since: 's3' });
      await reach((p) => p.foot.length === 2);
      await show({ state: 'ready', since: 's3', ...up });
      await reach((p) => p.button[1] === 'success');
      await press('[data-build-kill]');
      assert.match((await reach((p) => p.confirm)).confirm || '', /^Kill T-21’s build\? /);
      await shot('6-kill');
      await press('dialog.confirm-modal[open] [data-confirm-yes], dialog.confirm-modal[open] button');
      assert.deepEqual((await reach((p) => p.posts.length === 4)).posts.slice(3), ['/api/try/kill']);
      await show({});
      at = await reach((p) => !p.open && p.button[1] === 'plain');
      assert.deepEqual([at.open, at.button], [false, ['Build', 'plain', false]]);
    } finally { await tab.close(); }
  });
}

// [The base branch's build has a task's Build button and sheet](../docs/adr/2026-12-30-2240-the-base-branchs-build-has-a-tasks-button-and-sheet.md)
test('on a phone and a desktop, light and dark, the base branch’s bar and its build sheet fit in every state', { skip: !chromeInstalled }, async () => {
  const MAIN = '#tryMain [data-build-open]';
  const old = { serving: { sha: '54837cd', at: new Date(Date.now() - 9 * 3_600_000).toISOString() }, port: 8500 };
  const base = { kind: 'web', slug: 'demo/shop', branch: 'main', sha: '58818ab', at: new Date(Date.now() - 3_600_000).toISOString(), since: 's1', url: null, port: null, serving: null, waits: null, tap: false, newest: false, pull: { running: false, error: null } };
  /** @type {[string, any, any[], string[]][]} */
  const STATES = [
    ['building', { state: 'running', newest: true, ...old }, ['Building…', 'notice', true], ['Bump', 'Visit (stale)']],
    ['first', { state: 'running', newest: true }, ['Building…', 'notice', true], ['Bump', 'Visit']],
    ['yours', { state: 'running', newest: true, tap: true, ...old }, ['Building…', 'notice', true], ['Visit (stale)']],
    ['waiting', { state: 'running', newest: true, waits: "next, after T-9's tests", ...old }, ['Waiting…', 'accent', false], ['Bump', 'Visit (stale)']],
    ['failed', { state: 'failed', ...old }, ['Build', 'danger', false], ['Rebuild', 'Visit (stale)']],
    ['up', { state: 'ready', port: 8500 }, ['Built', 'success', false], ['Visit']],
  ];
  for (const [width, height, theme] of /** @type {[number, number, string][]} */ ([[390, 844, 'light'], [1280, 900, 'dark']])) {
    const tab = await openTab(chrome.port);
    try {
      const ev = async (expression) => {
        const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
        return result.value;
      };
      const seen = (expression) => ev(untilInPage(`${STILL} && (${expression})`));
      await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await tab.cdp('Page.enable');
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.navigate', { url });
      await loaded;
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      assert.ok(await seen(`Boolean(document.querySelector(${JSON.stringify(TASK)}))`));
      for (const [name, change, button, foot] of STATES) {
        await ev(`main = ${JSON.stringify({ ...base, ...change })}, show({}, ${JSON.stringify(change.waits ? '' : LOG)})`);
        assert.ok(await seen(`document.querySelector(${JSON.stringify(MAIN)})?.textContent === ${JSON.stringify(button[0])}`), `${name} is on the bar`);
        const shot = async (part) => {
          if (!shots) return;
          const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(shots, `${width}-main-${name}-${part}.png`), Buffer.from(data, 'base64'));
        };
        await shot('bar');
        await ev(`document.querySelector(${JSON.stringify(MAIN)}).click()`);
        assert.ok(await seen(`document.querySelector('#buildSheet').open && document.querySelectorAll('#buildSheet .send-actions > *').length === ${foot.length}`));
        const at = await ev(`(${measure})(${JSON.stringify(MAIN)})`);
        assert.deepEqual([at.button, at.foot.map((b) => b.text)], [button, foot], name);
        const [first] = at.foot;
        const box = await ev("(() => { const s = getComputedStyle(document.querySelector('#buildSheet .send-actions')); return parseFloat(s.width); })()");
        assert.ok(at.foot.every((b) => b.inside && b.height === 44 && b.top === first.top) && (foot.length > 1 || Math.abs(first.width - box) <= 1), `${name}: one row, a lone button as wide as the foot: ${JSON.stringify(at.foot)}`);
        assert.ok(at.sideways <= 0, `${name}: nothing scrolls sideways, was ${at.sideways}`);
        await shot('sheet');
        await ev("document.querySelector('#buildSheet').close()");
      }
    } finally { await tab.close(); }
  }
});

// docs/adr/2026-12-25-0400-activity-and-build-output-share-timed-lines.md
test('on a phone, activity’s rows keep beside their times, a long unbroken word too, and a copy has no times', { skip: !chromeInstalled }, async () => {
  const tab = await openTab(chrome.port);
  try {
    const ev = async (expression) => {
      const { result, exceptionDetails } = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
      return result.value;
    };
    await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await tab.cdp('Page.enable');
    const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
    await tab.cdp('Page.navigate', { url });
    await loaded;
    const { copied, times, tags } = await ev(`(${activity})()`);
    assert.deepEqual([times, tags], [Array(4).fill('"12:52 pm"'), 4]);
    assert.doesNotMatch(copied, /12:52/);
    assert.match(copied, /Two\n\nparagraphs\./);
    const rows = await ev(`(${laidOut})(document.querySelector('#activity'))`);
    assert.ok(rows.clear >= 4 && rows.over <= 0 && rows.dropped === 0, JSON.stringify(rows));
    if (shots) {
      const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, '390-activity.png'), Buffer.from(data, 'base64'));
    }
  } finally { await tab.close(); }
});
