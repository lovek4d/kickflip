// docs/adr/2026-11-16-0915-an-open-card-closes-when-its-lane-changes.md
// The real board scripts in headless Chrome over a stub server: an expanded card stays expanded through a reload or a
// resume even when its lane changed meanwhile, two tabs keep each other's open cards, and a lane change seen live still
// closes a card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = [...fs.readFileSync(path.join(pub, 'app.html'), 'utf8').matchAll(/<script src="\/_hub\/app\/([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((f) => fs.existsSync(path.join(pub, f)) && !['shell.js', 'attach.js'].includes(f));

function scenario() {
  const card = (id, lane) => ({ key: `w/${id}`, id, kind: 'work', lane, title: `Task ${id}`, ref: `T-${id}`, fromAsk: id, deps: [], manualSteps: [], othersAt: [] });
  const lanes = Object.fromEntries(['t1', 't2', 't3', 't4', 't5', 't6'].map((id) => [id, 'todo']));
  const board = () => ({ title: 'A', version: 1, generatedAt: '2026-10-30T10:00:00.000Z', items: Object.entries(lanes).map(([id, lane]) => card(id, lane)),
    files: [], needs: [], answers: [], owner: [], ownerTopics: [], doneArchived: 0 });
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url) => {
    const p = new URL(url, location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json([]);
    if (p.endsWith('/api/notes')) return json({ notes: {} });
    return json({});
  };
  window.ClaudeSite = { site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  window.BoardAttach = { files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, onChange: () => () => {} };

  const STORED = 'site:board-a:openItems';
  const stored = () => JSON.parse(localStorage.getItem(STORED) || '[]').sort();
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  // Waits frame by frame for ok, as the board draws what the stub server answered, then settles.
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error('never drawn'); for (let i = 0; i < 4; i++) await frame(); };
  let signal = null;
  const mount = () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.className = 'view-board';
    root.innerHTML = BoardView.markup({ title: 'A' });
    const view = BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; } });
    view.mount();
    return { root, view, el: (id) => root.querySelector(`details.item[data-key="w/${id}"]`), lane: (id) => root.querySelector(`details.item[data-key="w/${id}"]`)?.closest('details.lane')?.dataset.lane };
  };
  const out = {};

  (async () => {
    // A reload: the saved copy has t1 in Todo, the fresh board has it in In Review.
    out.stage = 'first draw';
    let page = mount();
    await drawn(() => page.el('t1'));
    out.stage = 'open t1';
    page.el('t1').open = true;
    await drawn(() => stored().includes('w/t1'));
    out.stage = 'copy saved';
    page.view.unmount();
    page.root.remove();
    // The copy is saved once the board notes its version.
    await drawn(() => (localStorage.getItem('site:board-a:copyVersion') || 'null') !== 'null');
    lanes.t1 = 'review';
    out.stage = 'second draw';
    page = mount();
    await drawn(() => page.lane('t1') === 'review');
    out.reload = { open: page.el('t1').open, stored: stored() };

    // A resume: t2 moved while the page was hidden.
    page.el('t2').open = true;
    await drawn(() => stored().includes('w/t2'));
    lanes.t2 = 'review';
    document.dispatchEvent(new Event('visibilitychange'));
    await drawn(() => page.lane('t2') === 'review');
    out.resume = { open: page.el('t2').open, stored: stored() };

    // A lane change seen live still closes the card.
    page.el('t3').open = true;
    await drawn(() => stored().includes('w/t3'));
    lanes.t3 = 'review';
    signal();
    await drawn(() => page.lane('t3') === 'review');
    out.live = { open: page.el('t3').open, stored: stored() };

    // Another tab opens t5: this tab opens it, and its own toggle of t4 keeps t5 stored. The other tab's close of t5 closes it here.
    page.el('t4').open = true;
    await drawn(() => stored().includes('w/t4'));
    const withT5 = JSON.stringify([...stored(), 'w/t5']);
    localStorage.setItem(STORED, withT5);
    dispatchEvent(new StorageEvent('storage', { key: STORED, newValue: withT5 }));
    await drawn(() => page.el('t5').open);
    page.el('t4').open = false;
    await drawn(() => !stored().includes('w/t4'));
    out.tabs = { t5Open: page.el('t5').open, stored: stored() };
    const without = JSON.stringify(stored().filter((k) => k !== 'w/t5'));
    localStorage.setItem(STORED, without);
    dispatchEvent(new StorageEvent('storage', { key: STORED, newValue: without }));
    await drawn(() => !page.el('t5').open);
    out.tabsClosed = { t5Open: page.el('t5').open };
  })().catch((e) => { out.error = String(e?.stack || e); }).finally(() => {
    document.body.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify(out) }));
  });
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css">
<script>addEventListener('error', (e) => { if (!document.getElementById('probe')) document.documentElement.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify({ error: e.message + ' at ' + e.filename + ':' + e.lineno }) })); });</script>
</head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

async function serve(run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/page.html') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = path.join(pub, p.replace(/^\/app\//, ''));
    if (!p.startsWith('/app/') || !file.startsWith(pub) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, ok));
  try { return await run(`http://localhost:${server.address().port}/page.html`); } finally { server.close(); }
}

test('an expanded card stays expanded through a reload or a resume that finds it in another lane, two tabs keep each other\'s open cards, and a live lane change still closes one', { skip: !chromeInstalled }, async () => {
  const got = await serve((url) => chrome.probe(url, 1280));
  assert.equal(got.error, undefined, got.error);
  assert.deepEqual([got.reload.open, got.reload.stored.includes('w/t1')], [true, true], 'a reload keeps a card that moved while the page was closed');
  assert.deepEqual([got.resume.open, got.resume.stored.includes('w/t2')], [true, true], 'a resume keeps a card that moved while hidden');
  assert.deepEqual([got.live.open, got.live.stored.includes('w/t3')], [false, false], 'a lane change seen live closes the card');
  assert.deepEqual([got.tabs.t5Open, got.tabs.stored.includes('w/t5'), got.tabs.stored.includes('w/t4')], [true, true, false], 'a toggle here keeps the other tab\'s card');
  assert.equal(got.tabsClosed.t5Open, false, 'the other tab\'s close closes it here');
});
