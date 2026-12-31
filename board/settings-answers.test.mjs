// docs/adr/2026-12-18-1215-board-settings-draws-its-saved-answers-then-the-live-ones.md: Board Settings in a real browser,
// with the app's own scripts and a fake host whose answers a gate holds.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, setScreen, sharedChrome } from '../shared/test-helpers.mjs';
import { openTab } from '../shared/chrome.mjs';

const pub = fileURLToPath(new URL('./public/', import.meta.url));
const app = fs.readFileSync(path.join(pub, 'app.html'), 'utf8');
const files = (re) => [...app.matchAll(re)].map((m) => m[1]);
const CSS = files(/<link rel="stylesheet" href="(\/_hub\/[^"]+)"/g);
const SCRIPTS = files(/<script src="(\/_hub\/app\/[^"]+)"/g);

// The fake host, in the page. api: each URL's answer. A GET waits on the gate, then answers api; gate() holds the ones
// from now on and release() lets every held one answer. down refuses every request. A POST but a draft's is kept in posts and changes
// api as the board's server does.
const HOST = () => {
  const w = /** @type {any} */ (window);
  const auto = { auto_merge: false, auto_close: false, auto_start: false, pull_issues: 'off', linear_mirror: false };
  w.api = {
    '/orch/api/settings': { settings: { ...auto, tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'p1' } }, overrides: {}, defaults: auto },
    '/orch/api/board': { kind: 'web', title: 'Orch', version: 1, generatedAt: '2026-12-18T10:00:00.000Z', items: [], files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0, reviewers: [{ id: 'r1', name: 'Ann', picked: true }, { id: 'r2', name: 'Bo', picked: false }] },
    '/orch/api/rules': { board: [{ id: 'one', text: 'Saved rule', by: 'owner' }], hub: [] },
    '/orch/api/schedules': { schedules: [{ id: 's1', text: 'Sweep the board', cadence: 'every 4h', due_at: '2026-12-18T20:00:00Z' }] },
    '/orch/api/permissions': { permissions: [{ id: 'draftPr', name: 'Open draft PRs', allows: 'Opens drafts.', rule: 'Bash(gh pr create --draft *)', on: false }] },
    '/orch/api/description': { description: 'Sells shoes', source: 'settings', at: '2026-12-01T12:00:00Z' },
    '/orch/api/build-targets': { targets: ['ios'] },
    '/orch/api/scripts': { repo: [], repo_text: {}, scripts: [{ name: 'build', text: 'make' }], saved_at: { build: '2026-12-01T12:00:00Z' }, off: [], back_on: [], to_repo: {}, shared: [] },
    '/_hub/board-repo/orch': { github: 'o/r', branch: 'main', repo: '/clone' },
    '/_hub/close-board/orch': { title: 'Orch', prs: [], builders: [] },
    '/_hub/api/linear': { set: true, workspace: 'acme', url_key: 'acme', teams: [{ key: 'ENG', name: 'Engineering' }], projects: [{ id: 'p1', name: 'Saved project', team: 'ENG' }] },
    '/_hub/api/settings': { linear: { set: true, title: 'Acme workspace' } },
  };
  w.posts = [];
  w.asked = [];
  w.down = false;
  // when(check) resolves once check() holds: it looks now, and again on each change to the page, copy saved and GET asked.
  const looks = new Set();
  const changed = () => { for (const look of looks) look(); };
  new MutationObserver(changed).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const { pageCopy } = w.BoardUI;
  const save = pageCopy.save;
  pageCopy.save = (...args) => save(...args).then(changed);
  w.when = (check) => new Promise((resolve, reject) => {
    const look = () => check().then((holds) => { if (holds) { looks.delete(look); resolve(true); } }, reject);
    looks.add(look);
    look();
  });
  let held = Promise.resolve(), open = () => {};
  w.gate = () => { held = new Promise((resolve) => { open = () => resolve(undefined); }); };
  w.release = () => open();
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const takes = {
    '/orch/api/settings': (b) => { const s = w.api['/orch/api/settings']; s.settings = { ...s.settings, ...b }; for (const k of Object.keys(b)) if (k in auto) s.overrides[k] = b[k]; return { settings: s.settings, overrides: s.overrides, defaults: s.defaults, id: 1 }; },
    '/orch/api/rules': (b) => { const had = w.api['/orch/api/rules'].board; w.api['/orch/api/rules'].board = b.rules.map((r) => ({ id: r.id, text: r.text ?? had.find((h) => h.id === r.id).text, by: 'owner' })); return { rules: w.api['/orch/api/rules'].board, id: 1 }; },
    '/orch/api/permissions': (b) => { for (const p of w.api['/orch/api/permissions'].permissions) if (p.id === b.id) p.on = b.on; return w.api['/orch/api/permissions']; },
    '/orch/api/scripts': (b) => { const v = w.api['/orch/api/scripts']; v.saved_at = { ...v.saved_at, [b.name]: new Date().toISOString() }; v.scripts = [...v.scripts.filter((s) => s.name !== b.name), { name: b.name, text: b.text }]; return v; },
    '/orch/api/description': (b) => (w.api['/orch/api/description'] = { ...b, source: 'settings', at: '2026-12-02T12:00:00Z' }),
  };
  // beat(ms) runs each interval of that length at once.
  const beats = new Map();
  const { setInterval: every, clearInterval: stop } = window;
  w.setInterval = (fn, ms) => { const id = every(fn, ms); beats.set(id, { fn, ms }); return id; };
  w.clearInterval = (id) => { beats.delete(id); stop(id); };
  w.beat = (ms) => { for (const b of [...beats.values()]) if (b.ms === ms) b.fn(); };
  w.fetch = async (url, opts = {}) => {
    const { pathname } = new URL(url, location.href);
    if (w.down) throw new TypeError('Failed to fetch');
    if (pathname === '/_hub/presence') return answer(200, {});
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      if (pathname === '/orch/api/drafts') return answer(200, { ...body, at: new Date().toISOString() });
      w.posts.push([pathname, body]);
      return answer(200, structuredClone(takes[pathname](body)));
    }
    w.asked.push(pathname);
    changed();
    await held;
    return pathname in w.api ? answer(200, w.api[pathname]) : answer(200, []);
  };
  // One open of Board Settings, as shell.js mounts it.
  w.openSettings = () => {
    w.dismissed = 0;
    w.openedAt = new Date().toISOString();
    const root = document.createElement('div');
    root.className = 'view-settings';
    root.innerHTML = w.AppViews.settings.markup({}, { siteTitle: 'Orch' });
    document.body.append(root);
    w.view = w.AppViews.settings.create(root, '/orch', { dismiss: () => { w.dismissed++; }, siteTitle: 'Orch', reload() {} });
    w.view.mount();
  };
  // Resolves on the modal's close event, when the sheet stack lets it go.
  w.closeSettings = () => new Promise((resolve) => {
    document.querySelector('#boardSettingsModal').addEventListener('close', () => resolve(true), { once: true });
    w.view.unmount();
    document.querySelector('.view-settings').remove();
  });
  const copyAt = async (url) => await w.BoardUI.pageCopy.read(new URL(url, location.href).href) ?? await w.BoardUI.pageCopy.read(url);
  w.copied = async (url) => (await copyAt(url))?.body.data ?? null;
  // Whether every part's live answer has landed since Settings opened, which saves its copy once its hold is off.
  w.landed = async () => (await Promise.all(Object.keys(w.api).map(copyAt))).every((c) => c?.savedAt > w.openedAt);
  w.text = (sel) => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim();
};
const PAGE = `<!doctype html><html data-shape="1"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${CSS.map((href) => `<link rel="stylesheet" href="${href}">`).join('')}<style>*, ::backdrop { animation: none !important; transition: none !important; }</style></head><body>
<aside id="sidebar" class="sidebar"></aside><div id="sidebarScrim" class="sidebar-scrim"></div>
<script id="sidebarData" type="application/json">{"sites":[{"route":"orch","title":"Orch","board":true,"icon":""}]}</script>
${SCRIPTS.map((src) => `<script src="${src}"></script>`).join('')}<script>(${HOST})();</script></body></html>`;

const chrome = sharedChrome();
let server, origin;
before(async () => {
  server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/orch/') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
    const name = path.basename(pathname);
    const elsewhere = { 'claude.js': '../starter/public/claude.js', 'colors.css': '../shared/colors.css' }[name];
    const file = elsewhere ? fileURLToPath(new URL(elsewhere, import.meta.url)) : path.join(pub, name);
    if (!pathname.startsWith('/_hub/') ||!fs.existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', file.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

// → a tab on the board's URL with no copy saved and the shell not started. when(expression, what) waits for it to hold in
// the page (HOST's when).
async function settings({ width = 1000 } = {}) {
  const tab = await openTab(chrome.port);
  await setScreen(tab, { width, height: 700, touch: width < 900 });
  // A tab behind another fires no focus or blur without it.
  await tab.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await tab.cdp('Page.enable');
  const loaded = /** @type {Promise<void>} */ (new Promise((resolve) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } }); }));
  // The tabs share one Chrome's storage, where an edit the test before left unsaved is kept as a draft.
  await tab.cdp('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage' });
  await tab.cdp('Page.navigate', { url: `${origin}/orch/` });
  await loaded;
  const run = async (expression) => {
    const r = await tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const when = (expression, what) => run(`when(async () => (${expression}))`).catch((e) => { throw new Error(`${what}: ${e.message}`); });
  await run(`new Promise((resolve) => { const r = indexedDB.deleteDatabase('kickflip-boards'); r.onsuccess = r.onerror = () => resolve(true); })`);
  const tap = (sel) => run(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const DRAWN = `!/Loading/.test(text('.settings-body')) && document.querySelector('[data-tk="project"]') && document.querySelector('[data-script="build"]') && document.querySelector('[data-perm]') && document.querySelector('[data-pick]') && document.querySelector('[data-schedule]') && document.querySelector('#rules .rule') && document.querySelector('[data-override]') && document.querySelector('#buildTarget').options.length === 2 && document.querySelector('#boardDescription').value`;
  const drawn = (what) => when(`Boolean(${DRAWN})`, what);
  // Opens once with the host answering, so every part's copy is saved, and closes.
  const seed = async () => {
    await run('openSettings()');
    await drawn('the live answers draw');
    await when(`(await Promise.all(Object.keys(api).map(copied))).every(Boolean)`, 'every answer is saved');
    await run('closeSettings().then(() => { posts.length = 0; asked.length = 0; gate(); })');
  };
  // The tab as an image in file, scrolled to sel.
  const shot = async (sel, file) => {
    await run(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'start', behavior: 'instant' })`);
    fs.writeFileSync(file, Buffer.from((await tab.cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  // A real press and release at a point, which a backdrop tap needs.
  const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
  const theme = (value) => tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  return { run, when, tap, click, theme, drawn, seed, shot, close: () => tab.close() };
}
const skip = !chromeInstalled;

// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// KICKFLIP_SETTINGS_SHOTS names a folder that keeps a shot of the section.
test("at 390px the Repo section's facts sit under the repo row, each whole on its own line, with no control among them", { skip }, async () => {
  const p = await settings({ width: 390 });
  const run = (more) => ({ minutes: 9, runs: 10, longest: '7m 0s', ...more });
  const facts = {
    folder: '~/dev/a-long-folder-name/a-repo-with-a-long-name-of-its-own', boards: ['orch', 'web'], branch: 'main',
    limits: { land: run({ changed: { at: '2026-12-20T10:00:00Z', from: 5, why: 'raised', length: '7m 0s', reason: 'the browser tests grew with the new pages' } }), nightly: run({ minutes: 5, runs: 0, longest: undefined }) },
    main: { ok: false, at: '2026-12-21T10:00:00Z', href: '/orch/#selectedCard=w%2FF' }, nightly: { ok: true, at: '2026-12-21T09:00:00Z' },
  };
  try {
    await p.run(`api['/_hub/board-repo/orch'].facts = ${JSON.stringify(facts)}`);
    await p.run('openSettings()');
    await p.drawn('the live answers draw');
    const seen = await p.run(`(() => {
      const box = document.querySelector('#repoFacts'), row = document.querySelector('#boardRepo').getBoundingClientRect();
      const lines = [...box.querySelectorAll('.repo-fact')];
      return { names: lines.map((l) => (l.querySelector('.muted') ?? l).textContent), controls: box.querySelectorAll('button, input, select, textarea').length, under: box.getBoundingClientRect().top >= row.bottom,
        over: lines.filter((l) => l.scrollWidth > l.clientWidth || l.getBoundingClientRect().right > innerWidth).length, stacked: lines.every((l, i) => !i || l.getBoundingClientRect().top >= lines[i - 1].getBoundingClientRect().bottom),
        red: getComputedStyle(box.querySelector('.bad a')).color === getComputedStyle(box.querySelector('.bad')).color && getComputedStyle(box.querySelector('.bad')).color !== getComputedStyle(lines[0]).color };
    })()`);
    assert.deepEqual(seen, { names: ['Folder', 'Boards', 'Merge test time limit', 'Nightly test time limit', 'Last tests on main', 'Last nightly', 'The same on every board of this repo.'], controls: 0, under: true, over: 0, stacked: true, red: true });
    if (process.env.KICKFLIP_SETTINGS_SHOTS) await p.shot('#boardRepo', path.join(process.env.KICKFLIP_SETTINGS_SHOTS, 'repo-facts-390.png'));
  } finally { await p.close(); }
});

test('with every answer saved and the live ones held, every part is drawn and takes changes, and what reads from the host first says why it waits', { skip }, async () => {
  const p = await settings();
  try {
    await p.seed();
    await p.run('openSettings()');
    await p.drawn('every part draws from its copy');
    assert.equal(await p.run(`text('#boardRepoValue')`), 'o/r · main');
    assert.equal(await p.run(`document.querySelectorAll('.copy-note').length`), 0, 'no copy line: the board is in reach');
    await p.tap('#boardRepo');
    assert.match(await p.run(`text('#boardSettingsModal .toast-stack')`), /The hub lists the repo’s branches, so picking one waits until it’s in reach\./, 'the toast shows in the modal');
    assert.equal(await p.run(`document.querySelectorAll('dialog[open]').length`), 1, 'no picker opens');
    await p.run(`(() => { const s = document.querySelector('[data-tk="project"]'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    assert.equal(await p.run(`document.querySelector('[data-tk="project"]').value`), 'p1', 'a picked option goes back');
    assert.deepEqual(await p.run('posts'), []);
    for (const sel of ['#boardDescription', '#rules textarea', '#scriptsList textarea', '#scriptTarget']) {
      assert.deepEqual(await p.run(`[...new Set([...document.querySelectorAll('${sel}')].map((el) => el.readOnly))]`), [false], sel);
    }
    await p.tap('[data-perm]');
    await p.when(`posts.length === 1 && document.querySelector('[data-perm]').checked`, 'a change goes at once');
    await p.run('release()');
    await p.when('landed()', 'every live answer lands');
    assert.deepEqual(await p.run(`[posts, document.querySelector('[data-perm]').checked]`), [[['/orch/api/permissions', { id: 'draftPr', on: true }]], true]);
    await p.tap('.settings-footer [data-settings-dismiss]');
    assert.equal(await p.run('dismissed'), 1, 'Done closes');
  } finally { await p.close(); }
});

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test('opened with no signal, each change is sent once the board is back, and a setting another device changed later shows its value without a reload', { skip }, async () => {
  const p = await settings();
  try {
    await p.seed();
    await p.run('release(); down = true; openSettings()');
    await p.drawn('every part draws from its copy');
    await p.when(`document.querySelector('.copy-note')`, 'the copy line shows');
    assert.equal(await p.run(`text('.copy-note')`), 'Copy of Settings as of just now. What you change is sent once the board is back.');
    await p.tap('[data-perm]');
    await p.tap('[data-override="auto_close"][value="on"]');
    await p.tap('[data-override="auto_start"][value="on"]');
    await p.run(`(() => { const d = document.querySelector('#boardDescription'); d.focus(); d.value = 'Sells hats'; d.blur(); })()`);
    await p.when(`document.querySelectorAll('#boardSettingsModal .changing.retrying').length >= 3`, 'each says it is being sent again');
    assert.deepEqual(await p.run('posts'), []);
    // Meanwhile another device turned auto_start off, later than the tap here, so the board refuses nothing and keeps its own.
    await p.run(`(() => {
      const ask = fetch;
      fetch = async (url, opts = {}) => {
        const body = opts.method === 'POST' && JSON.parse(opts.body);
        if (down || !body || !('auto_start' in body)) return ask(url, opts);
        posts.push([new URL(url, location.href).pathname, body]);
        return new Response(JSON.stringify({ already: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      api['/orch/api/settings'].overrides.auto_start = false;
      down = false;
    })()`);
    await p.when(`posts.length === 4 && !document.querySelector('#boardSettingsModal .changing') && !document.querySelector('.copy-note') && landed()`, 'each is sent, and the live answers land');
    assert.deepEqual((await p.run('posts')).map(([url, body]) => JSON.stringify([url, body])).sort(), [
      ['/orch/api/description', { description: 'Sells hats' }], ['/orch/api/permissions', { id: 'draftPr', on: true }],
      ['/orch/api/settings', { auto_close: true }], ['/orch/api/settings', { auto_start: true }],
    ].map((x) => JSON.stringify(x)));
    assert.deepEqual(await p.run(`[document.querySelector('[data-perm]').checked, document.querySelector('#boardDescription').value, ...['auto_close', 'auto_start'].map((k) => document.querySelector('[data-override="' + k + '"][aria-pressed="true"]').value)]`), [true, 'Sells hats', 'on', 'off']);
  } finally { await p.close(); }
});

test('the live answers replace the saved ones, with one ticket editor and one rules editor, and a change saves once', { skip }, async () => {
  const p = await settings();
  try {
    await p.seed();
    await p.run(`api['/orch/api/rules'].board = [{ id: 'one', text: 'Live rule', by: 'owner' }];
      api['/orch/api/permissions'].permissions[0].on = true;
      api['/_hub/api/linear'].projects.push({ id: 'p2', name: 'Live project', team: 'ENG' });
      api['/orch/api/settings'].settings.tickets.project = 'p2';
      openSettings()`);
    await p.drawn('drawn from the copy');
    assert.equal(await p.run(`text('#rules .rule-text')`), 'Saved rule');
    await p.run('release()');
    await p.when(`document.querySelector('[data-tk="project"]').value === 'p2' && document.querySelector('[data-perm]').checked && text('#rules .rule-text') === 'Live rule'`, 'the live values show');
    assert.deepEqual(await p.run(`[document.querySelectorAll('.tk-list').length, document.querySelectorAll('.rule-list').length]`), [1, 1]);
    await p.when('landed()', 'every live answer lands');
    assert.equal(await p.run(`document.querySelector('#rules textarea').readOnly || document.querySelector('#boardDescription').readOnly`), false, 'the boxes take text');
    await p.run(`(() => { const box = document.querySelector('#rules .rule-add textarea'); box.value = 'Added'; document.querySelector('#rules .rule-add').requestSubmit(); })()`);
    await p.when(`document.querySelectorAll('#rules .rule').length === 2`, 'the rule is added');
    await p.tap('[data-tk-source="none"]');
    await p.when(`text('#ticketsStatus') === 'Saved'`, 'the source saves');
    const posts = await p.run('posts');
    const { id } = posts[0][1].rules[1];
    assert.deepEqual(posts, [
      ['/orch/api/rules', { rules: [{ id: 'one' }, { id, text: 'Added' }], base: ['one', id] }],
      ['/orch/api/settings', { tickets: { source: 'none' } }],
    ]);
  } finally { await p.close(); }
});

test('a live answer equal to the saved one draws nothing, and one that differs keeps the scroll and the focus', { skip }, async () => {
  const p = await settings();
  try {
    await p.seed();
    await p.run(`api['/orch/api/permissions'].permissions.push({ id: 'two', name: 'Second', allows: 'More.', rule: 'Bash(two)', on: false });
      api['/orch/api/scripts'].scripts.push({ name: 'release', text: 'ship' });
      openSettings()`);
    await p.drawn('drawn from the copy');
    const top = await p.run(`(() => {
      const perm = document.querySelector('[data-perm="draftPr"]');
      perm.scrollIntoView({ block: 'center' });
      perm.focus({ preventScroll: true });
      window.row = document.querySelector('#schedules .rule');
      window.tk = document.querySelector('.tk-list');
      window.list = document.querySelector('[data-pick]');
      return document.querySelector('#permissions').getBoundingClientRect().top;
    })()`);
    await p.run('release()');
    await p.when(`document.querySelector('[data-perm="two"]') && document.querySelector('[data-script="release"]')?.value === 'ship'`, 'the live answers land');
    assert.deepEqual(await p.run('[row.isConnected, tk.isConnected, list.isConnected]'), [true, true, true], 'an equal answer leaves its part alone');
    assert.equal(await p.run('document.activeElement.dataset.perm'), 'draftPr');
    assert.ok(Math.abs(await p.run(`document.querySelector('#permissions').getBoundingClientRect().top`) - top) <= 1, 'the part in view stays put');
  } finally { await p.close(); }
});

test('after a save, the next open shows the new value from the copy', { skip }, async () => {
  const p = await settings();
  try {
    await p.seed();
    await p.run('release(); openSettings()');
    await p.when('landed()', 'the live answers land');
    await p.tap('[data-perm]');
    await p.tap('[data-override="auto_close"][value="on"]');
    await p.run(`(() => { const d = document.querySelector('#boardDescription'); d.focus(); d.value = 'Sells hats'; d.blur(); })()`);
    await p.tap('#rules [data-act="remove"]');
    await p.when(`posts.length === 4 && document.querySelector('[data-perm]').checked && text('#overridesCount') === '· 1' && /^Saved/.test(text('#boardDescriptionStatus')) && /No rules/.test(text('#rules'))`, 'each saves');
    await p.when(`(async () => (await copied('/orch/api/permissions')).permissions[0].on && (await copied('/orch/api/settings')).overrides.auto_close && (await copied('/orch/api/description')).description === 'Sells hats' && !(await copied('/orch/api/rules')).board.length)()`, 'each save reaches its copy');
    await p.run('closeSettings().then(() => { gate(); openSettings(); })');
    await p.when(`document.querySelector('[data-perm]')?.checked && text('#overridesCount') === '· 1' && document.querySelector('#boardDescription').value === 'Sells hats' && /No rules/.test(text('#rules'))`, 'the new values draw while the live answers are held');
    assert.equal(await p.run(`document.querySelector('[data-tk-source="linear"]').getAttribute('aria-pressed')`), 'true', 'a save keeps the rest of the answer');
  } finally { await p.close(); }
});

test('Close board’s sheet opens only on a live answer', { skip }, async () => {
  const p = await settings();
  try {
    await p.seed();
    await p.run('openSettings()');
    await p.when(`!document.querySelector('#closeBoard').disabled`, 'the row draws from the copy');
    await p.run(`api['/_hub/close-board/orch'].prs = [{ pr: 7, repo: 'o/r', file: 'hub', id: 'T-1' }]`);
    await p.tap('#closeBoard');
    assert.equal(await p.run(`document.querySelector('#closeBoardSheet').open`), false);
    await p.run('release()');
    await p.when(`document.querySelector('#closeBoardSheet').open`, 'it opens on the live answer');
    assert.match(await p.run(`text('#closeBoardWarning')`), /PR #7/);
  } finally { await p.close(); }
});

test('with no copy a part loads as before, and a copy of another shape is ignored while the board answers', { skip }, async () => {
  const p = await settings();
  try {
    await p.run('gate(); openSettings()');
    await p.when('asked.length > 5', 'the parts ask');
    assert.match(await p.run(`text('#boardTickets') + text('#boardRepoValue')`), /^Loading…Loading…$/);
    await p.run('release()');
    await p.drawn('the live answers draw');
    await p.when(`(async () => (await Promise.all(Object.keys(api).map(copied))).every(Boolean))()`, 'every answer is saved');
    await p.run(`closeSettings().then(() => { asked.length = 0; gate(); document.documentElement.dataset.shape = '2'; openSettings(); })`);
    await p.when('asked.length > 5', 'the parts ask');
    // The copies have been read once this read, asked after them, has answered.
    await p.run(`copied('/orch/api/settings').then(() => true)`);
    assert.match(await p.run(`text('#boardTickets') + text('#boardRepoValue')`), /^Loading…Loading…$/);
    await p.run('closeSettings().then(() => { down = true; openSettings(); })');
    await p.drawn('out of reach, any shape’s copy draws');
    assert.equal(await p.run(`text('.copy-note')`), 'Copy of Settings as of just now. Read only.');
    assert.equal(await p.run(`document.querySelector('.settings-body').inert`), true);
  } finally { await p.close(); }
});

// docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md
test('with copies that never answer, Settings still waits out a restart and draws the live answers', { skip }, async () => {
  const p = await settings();
  try {
    // The board comes back once a part, refused, has asked again.
    await p.run(`new Promise((ok) => {
      indexedDB.open = () => ({});
      down = true;
      const ask = fetch;
      const refused = new Set();
      fetch = (url, opts) => { if (refused.has(url)) ok(true); refused.add(url); return ask(url, opts); };
      openSettings();
    }).then(() => { down = false; })`);
    await p.drawn('the live answers draw once the board is back');
    assert.equal(await p.run(`document.querySelectorAll('.copy-note').length`), 0);
  } finally { await p.close(); }
});

// [Board Settings opens the scripts on a page of their own](../docs/adr/2026-12-24-1210-board-settings-opens-the-scripts-on-a-page-of-their-own.md)
// Each state the Scripts page draws: only the repo's, several targets and a release in a mix of homes, one missing and
// one whose task is filed. The first script runs to a few hundred lines, one line wider than any screen.
const LONG = Array.from({ length: 300 }, (_, i) => `echo "step ${i + 1} ${i === 9 ? 'wide '.repeat(80) : ''}"`).join('\n');
const HOMES = {
  repo: { repo: ['build', 'test'], repo_text: { build: LONG, test: 'npm test\n' }, scripts: [{ name: 'build', text: '' }, { name: 'test', text: '' }], saved_at: {}, off: [], back_on: [], to_repo: {}, shared: [] },
  mixed: { repo: ['build', 'build-watch', 'release', 'test'], repo_text: { build: 'repo build', 'build-watch': LONG, release: 'repo release', test: 'npm test' },
    scripts: [{ name: 'build', text: LONG }, { name: 'build-ios', text: 'ios' }, { name: 'build-watch', text: LONG }, { name: 'test', text: '' }], saved_at: { build: '2026-12-01T12:00:00Z', 'build-ios': '2026-12-01T12:00:00Z', 'build-watch': '2026-12-01T12:00:00Z' }, off: ['build-watch'], back_on: ['build-ios'], to_repo: {}, shared: ['Shop', 'Billing'] },
  gaps: { repo: [], repo_text: {}, scripts: [{ name: 'build', text: '' }, { name: 'build-ios', text: 'ios' }, { name: 'test', text: '' }], saved_at: { 'build-ios': '2026-12-01T12:00:00Z' }, off: [], back_on: [], to_repo: { 'build-ios': { key: 'orch/T-9', title: 'chore(kickflip): build-ios script into the repo for Orch' } }, shared: [] },
};
const FACTS = {
  repo: ['Runs the repo’s', 'Runs the repo’s'],
  mixed: ['Runs kickflip’s copy', 'Runs kickflip’s copyTurned back on', 'Runs the repo’s', 'Runs the repo’s', 'Runs the repo’s'],
  gaps: ['Missing', 'Runs kickflip’s copyTask filed to add it to the repo', 'Missing'],
};
async function scriptsPage(p, state = 'mixed') {
  await p.run(`api['/orch/api/scripts'] = ${JSON.stringify(HOMES[state])}; openSettings()`);
  await p.when(`!document.querySelector('#scriptsOpen').disabled && document.querySelector('#scriptTarget').readOnly === false`, 'the scripts land');
  await p.tap('#scriptsOpen');
}
// KICKFLIP_SETTINGS_SHOTS names a folder that keeps a shot of each state, light and dark.
for (const width of [1280, 390]) {
  test(`at ${width}px the Scripts page shows its list ${width > 699 ? 'beside' : 'above'} the picked script in every state, and nothing scrolls sideways`, { skip }, async () => {
    for (const state of Object.keys(HOMES)) {
      const p = await settings({ width });
      try {
        await scriptsPage(p, state);
        assert.deepEqual(await p.run(`[...document.querySelectorAll('[data-script-facts]')].map((el) => el.textContent)`), FACTS[state], state);
        const rows = await p.run(`[...document.querySelectorAll('[data-script-row]')].map((el) => el.dataset.scriptRow)`);
        for (const name of rows) {
          await p.tap(`[data-script-row="${name}"]`);
          const seen = await p.run(`(() => {
            const page = document.querySelector('#scriptsPage'), body = page.querySelector('.settings-body'), rows = document.querySelector('.scripts-pick').getBoundingClientRect(), list = document.querySelector('#scriptsList').getBoundingClientRect();
            const shown = [...document.querySelectorAll('[data-script-box]')].filter((el) => el.offsetHeight);
            return { shown: shown.map((el) => el.dataset.scriptBox), beside: list.left >= rows.right, above: list.top >= rows.bottom, code: shown[0].querySelectorAll('.script-code').length,
              over: [document.scrollingElement, page, body, ...shown[0].querySelectorAll('*:not(.script-code)')].filter((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).display !== 'inline').map((el) => el.className || el.tagName),
              wide: page.getBoundingClientRect().right > innerWidth || page.getBoundingClientRect().width };
          })()`);
          assert.deepEqual(seen, { shown: [name], beside: width > 699, above: width <= 699, code: state === 'mixed' && name === 'build-watch' ? 2 : 1, over: [], wide: width > 699 ? 1080 : 390 }, `${state} ${name}`);
        }
        if (process.env.KICKFLIP_SETTINGS_SHOTS) {
          for (const theme of ['light', 'dark']) {
            await p.theme(theme);
            await p.tap(`[data-script-row="${state === 'mixed' ? 'build-watch' : 'build'}"]`);
            await p.shot('#scriptsTitle', path.join(process.env.KICKFLIP_SETTINGS_SHOTS, `scripts-${state}-${width}-${theme}.png`));
          }
        }
      } finally { await p.close(); }
    }
  });
}

test('an edit stays as the owner moves between scripts, its row says Not saved, and a save under way lands on its own script', { skip }, async () => {
  const p = await settings();
  try {
    await scriptsPage(p);
    const type = (name, text) => p.run(`(() => { const box = document.querySelector('[data-script="${name}"]'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const facts = (name) => p.run(`text('[data-script-facts="${name}"]')`);
    await type('build', 'edited');
    assert.match(await facts('build'), /Not saved$/);
    await p.tap('[data-script-row="build-ios"]');
    await type('build-ios', 'ios edited');
    await p.tap('[data-script-save="build-ios"]');
    await p.tap('[data-script-row="build"]');
    await p.when(`/^Saved\\. Pick it/.test(text('[id="script-build-iosStatus"]'))`, 'it saves');
    assert.deepEqual([await p.run(`document.querySelector('[data-script="build"]').value`), await facts('build'), await facts('build-ios')], ['edited', 'Runs kickflip’s copyNot saved', 'Runs kickflip’s copyTurned back on']);
    assert.deepEqual(await p.run(`[...document.querySelectorAll('[data-script-box]')].filter((el) => el.offsetHeight).map((el) => el.dataset.scriptBox)`), ['build'], 'the save leaves the picked script showing');
  } finally { await p.close(); }
});

// [Board Settings keeps unsaved edits as drafts, with Discard beside Save](../docs/adr/2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md)
test('every way off the Scripts page keeps an unsaved edit and asks nothing, back to Board settings or, from ✕, closing both', { skip }, async () => {
  const p = await settings({ width: 1280 });
  const open = () => p.run(`[document.querySelector('#scriptsPage').open, document.querySelector('#boardSettingsModal').open, dismissed]`);
  const ways = {
    Back: () => p.tap('[data-scripts-back]'),
    Escape: () => p.run(`document.querySelector('[data-script="build"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`),
    'a tap outside': () => p.click(20, 350),
    '✕': () => p.tap('[data-scripts-close]'),
  };
  try {
    await scriptsPage(p);
    for (const [way, leave] of Object.entries(ways)) {
      await p.run(typed('build', `edited, then ${way}`));
      await leave();
      await p.when(`!document.querySelector('#scriptsPage').open`, `${way} closes it`);
      assert.deepEqual([await open(), await p.run(`document.querySelectorAll('.confirm-modal, [data-dirty]').length`), await p.run(`text('#scriptsNames')`)],
        [[false, true, way === '✕' ? 1 : 0], 0, 'Build, Build for ios, Build for watch, Release, Test1 not savedTurned back on: Build for ios'], way);
      await p.tap('#scriptsOpen');
      assert.equal(await p.run(`document.querySelector('[data-script="build"]').value`), `edited, then ${way}`, 'the edit is there');
    }
  } finally { await p.close(); }
});

// What the owner types in a script's box, as an expression for the page.
const typed = (name, text) => `(() => { const box = document.querySelector('[data-script="${name}"]'); box.focus(); box.value = ${JSON.stringify(text)}; box.setSelectionRange(3, 3); box.dispatchEvent(new Event('input', { bubbles: true })); })()`;

// docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md
test('a save whose reads fail as the board restarts leaves Settings and the Scripts page as they are, with an edit elsewhere or none, and reads again once it answers', { skip }, async () => {
  for (const edited of [true, false]) {
    const p = await settings();
    try {
      await p.run(`api['/orch/api/scripts'] = ${JSON.stringify(HOMES.mixed)}`);
      await p.seed();
      await p.run(`release(); reloads = 0; const create = AppViews.settings.create; AppViews.settings.create = (root, site, ctx) => create(root, site, { ...ctx, reload() { reloads++; } }); openSettings()`);
      await p.when('landed()', 'the live answers land');
      await p.tap('#scriptsOpen');
      await p.run(typed('build-ios', 'ios edited'));
      if (edited) await p.run(typed('build', 'build edited'));
      // The board takes the save, then answers no read.
      await p.run(`(() => { const ask = fetch; readsDown = true; tried = 0; fetch = (url, opts = {}) => { if (readsDown && opts.method !== 'POST') { document.body.dataset.tried = ++tried; return Promise.reject(new TypeError('Failed to fetch')); } return ask(url, opts); }; })()`);
      await p.tap('[data-script-save="build-ios"]');
      await p.when(`/^Saved\\./.test(text('[id="script-build-iosStatus"]')) && tried > 5`, 'it saves, and the reads fail more than once');
      const state = `({ notes: document.querySelectorAll('.copy-note').length, inert: document.querySelector('.settings-body').inert, page: document.querySelector('#scriptsPage').open, reloads, text: document.querySelector('[data-script="build"]').value })`;
      const want = { notes: 0, inert: false, page: true, reloads: 0, text: edited ? 'build edited' : LONG };
      await p.run('beat(5000)');
      assert.deepEqual(await p.run(state), want);
      await p.run(`api['/orch/api/permissions'].permissions[0].on = true; if (${edited}) document.querySelector('[data-script="build"]').focus(); readsDown = false`);
      await p.when(`document.querySelector('[data-perm]').checked`, 'the reads land once the board answers');
      assert.deepEqual(await p.run(state), want);
      if (edited) assert.deepEqual(await p.run(`[document.activeElement.dataset.script, document.activeElement.selectionStart]`), ['build', 3], 'the caret stays');
    } finally { await p.close(); }
  }
});

// KICKFLIP_SETTINGS_SHOTS names a folder that keeps a shot of each state, light and dark.
for (const width of [1280, 390]) {
  test(`at ${width}px Save stays where it is as Discard and Undo come and go beside it, and nothing scrolls sideways`, { skip }, async () => {
    const p = await settings({ width });
    const shots = async (state, sel) => {
      if (!process.env.KICKFLIP_SETTINGS_SHOTS) return;
      for (const theme of ['light', 'dark']) { await p.theme(theme); await p.shot(sel, path.join(process.env.KICKFLIP_SETTINGS_SHOTS, `edits-${state}-${width}-${theme}.png`)); }
    };
    try {
      await scriptsPage(p);
      const seen = (save, slot) => p.run(`(() => {
        const save = document.querySelector('${save}').getBoundingClientRect(), beside = document.querySelector('${slot}').firstElementChild?.getBoundingClientRect();
        const body = document.querySelector('${save}').closest('.settings-body');
        const above = document.querySelector('${save}').closest('[data-script-box]')?.querySelector('textarea').getBoundingClientRect().bottom ?? 0;
        return { left: save.left, drop: above && Math.round(save.top - above), words: text('${slot}'), gap: beside ? Math.round(beside.left > save.left ? beside.left - save.right : save.left - beside.right) : null, level: !beside || Math.abs(beside.top + beside.bottom - save.top - save.bottom) <= 2, over: body.scrollWidth > body.clientWidth };
      })()`);
      const script = ['[data-script-save="build"]', '[data-script-slot="build"]'];
      const { left, drop } = await seen(...script);
      await p.run(typed('build', 'edited'));
      assert.deepEqual(await seen(...script), { left, drop, words: 'Discard', gap: 6, level: true, over: false });
      await shots('typed', '[data-script-box="build"]');
      await p.tap('[data-edit-discard="form:script:build"]');
      assert.deepEqual(await seen(...script), { left, drop, words: 'Undo', gap: 6, level: true, over: false });
      await shots('undo', '[data-script-box="build"]');
      await p.when(`text('[data-script-slot="build"]') === ''`, 'it goes by itself');
      await p.run(typed('build', 'edited'));
      await p.tap('[data-scripts-back]');
      // Settings is drawn smaller while it lies under the Scripts page.
      await p.when(`!document.querySelector('#boardSettingsModal[data-under]')`, 'Settings is back in front');
      await p.tap('#schedules [data-act="edit"]');
      await p.run(`(() => { const box = document.querySelector('.schedule-text'); box.value = 'Sweep it all'; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      assert.deepEqual((({ left: _, ...r }) => r)(await seen('#schedules [data-act="save"]', '#schedules [data-edit-slot]')), { drop: 0, words: 'Discard', gap: 4, level: true, over: false });
      await shots('schedule', '#schedules');
      const save = (await seen('#save', '#saveDiscard')).left;
      await p.tap('[data-pick="r2"]');
      assert.deepEqual(await seen('#save', '#saveDiscard'), { left: save, drop: 0, words: 'Discard', gap: 6, level: true, over: false });
      await shots('reviewers', '#reviewersSection');
      await shots('row', '#scriptsOpen');
    } finally { await p.close(); }
  });
}

test('while the live answer is held the Scripts page opens, moves between scripts and takes an edit', { skip }, async () => {
  const p = await settings();
  try {
    await p.run(`api['/orch/api/scripts'] = ${JSON.stringify(HOMES.mixed)}`);
    await p.seed();
    await p.run('openSettings()');
    await p.when(`!document.querySelector('#scriptsOpen').disabled`, 'the row draws from the copy');
    await p.tap('#scriptsOpen');
    await p.tap('[data-script-row="test"]');
    await p.tap('[data-script-copy="test"]');
    await p.run(typed('test', 'npm run check'));
    await p.run('release()');
    await p.when('landed()', 'every live answer lands');
    assert.equal(await p.run(`document.querySelector('[data-script="test"]').value`), 'npm run check', 'the live answer keeps what is typed');
    assert.equal(await p.run(`document.querySelectorAll('.toast').length`), 0);
  } finally { await p.close(); }
});

// On a phone's width a sheet opened in a fresh stack closes the others, so the one under Settings shows it was left alone.
for (const width of [1000, 390]) {
  test(`at ${width}px the shell reopens Settings live from another shape's copy once the board answers,the URL, the board and the sheet under it as they were`, { skip }, async () => {
    const p = await settings({ width });
    try {
      await p.run('AppShell.start()');
      await p.when(`document.querySelector('.view-board #lanes')`, 'the board draws');
      await p.run(`openedAt = new Date().toISOString(); AppShell.open('/orch/settings.html')`);
      await p.drawn('the live answers draw');
      await p.when('landed()', 'every answer is saved');
      await p.tap('.settings-footer [data-settings-dismiss]');
      assert.equal(await p.run(`document.querySelectorAll('#boardSettingsModal').length`), 0);
      await p.run(`(() => {
        window.under = BoardUI.makeSheet({ id: 'under', labelledBy: 'underTitle', html: '<h2 id="underTitle">Under</h2>' });
        down = true;
        document.documentElement.dataset.shape = '2';
        AppShell.open('/orch/settings.html');
      })()`);
      await p.when(`document.querySelector('.copy-note') && document.querySelector('[data-perm]')`, 'the copy draws, read only');
      await p.run(`board = document.querySelector('.view-board'); modal = document.querySelector('#boardSettingsModal'); entries = history.length; beat(5000)`);
      assert.equal(await p.run('modal.isConnected'), true, 'it stays while the board is out of reach');
      await p.run(`down = false; api['/orch/api/description'].description = 'Sells hats'; openedAt = new Date().toISOString(); beat(5000)`);
      await p.when(`!modal.isConnected && document.querySelector('#boardDescription')?.value === 'Sells hats'`, 'it reopens on the live answers');
      await p.when('landed()', 'every live answer lands');
      assert.deepEqual(await p.run(`(() => {
        const open = document.querySelectorAll('#boardSettingsModal');
        return { sheets: open.length, modal: open[0].matches(':modal'), inert: document.querySelector('.settings-body').inert, notes: document.querySelectorAll('.copy-note').length,
          focused: open[0].contains(document.activeElement), path: location.pathname, entries: history.length - entries, board: board.isConnected, under: under.open };
      })()`), { sheets: 1, modal: true, inert: false, notes: 0, focused: true, path: '/orch/settings.html', entries: 0, board: true, under: true });
      await p.tap('[data-perm]');
      await p.when(`document.querySelector('[data-perm]').checked && posts.length === 1`, 'a change saves');
      assert.deepEqual(await p.run('posts'), [['/orch/api/permissions', { id: 'draftPr', on: true }]]);
      await p.tap('.settings-footer [data-settings-dismiss]');
      assert.deepEqual(await p.run(`[document.querySelectorAll('#boardSettingsModal').length, location.pathname, under.open]`), [0, '/orch/', true], 'Done closes it onto the board');
    } finally { await p.close(); }
  });
}
