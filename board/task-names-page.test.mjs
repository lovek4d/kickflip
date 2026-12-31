// [Every task name on a page goes through the link seam](../docs/adr/2026-12-18-2103-every-task-name-on-a-page-goes-through-the-link-seam.md):
// the real board page in headless Chrome over a stub server, at a phone's width and a desktop's, its every stored text
// naming a live task and an archived one that have ticket numbers now. No old id shows in an open card, its thread, the
// New strip or the questions sheet, a name in a button or a label keeps its ring and its line, and the sheet redraws a
// name once its task moves or takes a number.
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
  const SAYS = 'Once T-1 lands, as w/T-9 did';
  const AT = '2026-10-30T10:00:00.000Z';
  const card = (id, ref, over = {}) => ({ key: `w/${id}`, file: 'w', id, kind: 'work', lane: 'todo', phase: 'ready', title: `Task ${ref}`, ref, deps: [], manualSteps: [], othersAt: [], footer: [], related: [], blockers: [], tags: [], ...over });
  const one = card('T-1', '#101', { lane: 'progress' });
  const two = card('T-2', '#102', { title: SAYS, next: SAYS, condition: SAYS, footer: [{ kind: 'pause', paused: true, words: SAYS }],
    questions: { topic: 'item:w/T-2', first: 'q1', open: 2, state: 'open' } });
  const question = (id, over) => ({ id, topic: 'item:w/T-2', question: SAYS, context: SAYS, source: 'Planner', answers: [], state: 'open', options: [{ id: 'A', label: SAYS, detail: SAYS, recommended: true }, { id: 'B', label: `Not ${SAYS}`, detail: SAYS }], ...over });
  const asked = [question('q1'), question('q2')];
  const done = question('q0', { state: 'resolved', resolved: SAYS, resolved_at: AT, answers: [{ ts: AT, choice: 'A', note: SAYS, reply: { md: SAYS } }] });
  let version = 1;
  const board = () => ({ title: 'A', version, generatedAt: AT, items: [one, two], files: [], needs: [], answers: [], owner: asked, offBoard: { 'w/T-9': '#109' },
    ownerTopics: [{ id: 'item:w/T-2', title: 'T', state: 'open', questions: ['q0', 'q1', 'q2'], open: 2, answered: 0, resolved: 1 }], doneArchived: 0 });
  const line = (over) => ({ ts: AT, who: 'claude', kind: 'hub', text: SAYS, ...over });
  const added = (id, ts) => line({ ts, line: 'questions-added', mark: 'questions', link: `questions.html#${id}`, questions: [id], open: true });
  const thread = [line({}), line({ detail: 'exit 1' }), line({ kind: 'move' }), line({ kind: 'visual', link: 'visuals/T-2/flow.html' }), line({ kind: undefined }), added('q1', '2026-10-30T10:01:00.000Z'), added('q2', '2026-10-30T10:02:00.000Z')];
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const win = /** @type {any} */ (window);
  win.fetch = async (url) => {
    const p = new URL(url, location.href).pathname;
    if (p.endsWith('/api/board')) return json(board());
    if (p.endsWith('/api/thread')) return json(thread);
    if (p.endsWith('/api/sync')) return json({ threads: {}, notes: {}, questions: {} });
    if (p.endsWith('/api/questions')) return json({ questions: [done] });
    return json({});
  };
  win.ClaudeSite ={ site: (root) => ({ root, url: (p) => new URL(`${root}/${p}`, location.origin).href, send: async () => ({}), events: async () => [], syncBadge() {}, watch: () => ({ stop() {} }) }) };
  win.BoardAttach ={ files: () => [], busy: () => false, settled: async () => true, restore() {}, clear() {}, paint() {}, paintAll() {}, list: () => [], move() {}, saved: () => [], retryFailed() {}, resume() {}, onChange: () => () => {} };

  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const drawn = async (ok) => { for (let i = 0; i < 600 && !ok(); i++) await frame(); if (!ok()) throw new Error(`never drawn: ${ok}`); for (let i = 0; i < 4; i++) await frame(); };
  let signal = null;
  const root = /** @type {any} */ (document.body.appendChild(document.createElement('div')));
  root.className = 'view-board';
  root.innerHTML = win.BoardView.markup({ title: 'A' });
  const view = win.BoardView.create(root, '/board-a', { signal: (fn) => { signal = fn; return () => {}; } });
  view.mount();
  // What el shows, its old ids, and each name that can't be read whole: wrapped off its ring, or past the screen's edge.
  const read = (el) => ({
    old: [...el.innerText.matchAll(/.*\bT-\d+\b.*/g)].map((m) => m[0]),
    now: ['#101', '#109'].filter((ref) => el.innerText.includes(ref)),
    rings: el.querySelectorAll('.task-ref .link-lane').length,
    broken: [...el.querySelectorAll('.task-ref')].filter((s) => s.offsetParent && (s.getClientRects().length > 1 || s.getBoundingClientRect().right > innerWidth)).map((s) => s.parentElement.outerHTML.slice(0, 300)),
    sideways: el.scrollWidth - el.clientWidth,
  });
  const out = /** @type {any} */ ({});
  (async () => {
    const item = () => root.querySelector('details.item[data-key="w/T-2"]');
    out.stage = 'card';
    await drawn(item);
    item().open = true;
    await drawn(() => item().querySelector('.status-line button[data-questions]'));
    out.card = read(item());
    out.title = item().querySelector('.line1.title .task-ref')?.outerHTML;
    out.stage = 'sheet';
    item().querySelector('.status-line button[data-questions]').click();
    const sheet = root.querySelector('#questionsSheet');
    await drawn(() => sheet.open && sheet.querySelector('.qs-res-head:not([disabled])'));
    sheet.querySelector('.qs-res-head').click();
    await drawn(() => sheet.querySelector('.qs-row .pick'));
    out.row = sheet.querySelector('.qs-row').innerText;
    sheet.querySelector('.qs-row').click();
    await drawn(() => sheet.querySelector('section.q[data-q="q0"]'));
    out.sheet = read(sheet);
    out.head = sheet.querySelector('.reader-ref').innerText;
    out.round = sheet.querySelector('h3.qs-round').innerText;
    out.label = sheet.querySelector('section.q[data-q="q1"] .lbl').innerText;
    // A tap on a name in an option's label picks the option.
    const name = sheet.querySelector('section.q[data-q="q1"] .opt:last-of-type .lbl .task-ref');
    name.click();
    out.picked = name.closest('.opt').querySelector('input').checked;
    out.stage = 'moved';
    one.lane = 'review';
    one.ref = '#201';
    version += 1;
    signal();
    await drawn(() => sheet.querySelector('.reader-ref').innerText.includes('#201'));
    out.moved = { label: sheet.querySelector('section.q[data-q="q1"] .lbl').innerText, ring: sheet.querySelector('.reader-ref .link-lane').className, old: sheet.innerText.includes('#101') };
  })().catch((e) => { out.error = String(e?.stack || e); }).finally(() => {
    document.body.append(Object.assign(document.createElement('pre'), { id: 'probe', textContent: JSON.stringify(out) }));
  });
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/shared/colors.css"><link rel="stylesheet" href="/app/style.css"></head><body>
${SCRIPTS.map((f) => `<script src="/app/${f}"></script>`).join('\n')}
<script>(${scenario})()</script></body></html>`;

async function serve(run) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/page.html') return res.setHeader('content-type', 'text/html').end(PAGE);
    const file = p.startsWith('/shared/') ? path.join(pub, '../..', p) : path.join(pub, p.replace(/^\/app\//, ''));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(null)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try { return await run(`http://127.0.0.1:${port}/page.html`); } finally { server.close(); }
}

for (const width of [390, 1280]) {
  test(`at ${width}px an open card and its questions sheet name every task by its number now, with its ring`, { skip: !chromeInstalled }, async () => {
    const got = await serve((url) => chrome.probe(url, width));
    assert.equal(got.error, undefined, `${got.stage}: ${got.error}`);
    for (const place of ['card', 'sheet']) {
      const { old, now, rings, broken, sideways } = got[place];
      assert.deepEqual([old, now, broken], [[], ['#101', '#109'], []], place);
      assert.ok(rings > 0, `${place} draws rings`);
      assert.ok(sideways <= 0, `${place} scrolls ${sideways}px sideways`);
    }
    assert.match(got.title, /data-task="w%2FT-1">#101<span class="status link-lane progress">/);
    assert.equal(got.head, '#102 · Once #101 lands, as #109 did');
    assert.match(got.round, /^Once #101 lands, as #109 did/);
    assert.match(got.row, /Once #101 lands, as #109 did[^]*→ A\. Once #101 lands, as #109 did · Once #101/, 'a Resolved row, its question and pick');
    assert.equal(got.label, 'A. Once #101 lands, as #109 did');
    assert.equal(got.picked, true, 'a tap on a name in a label picks its option');
    assert.deepEqual(got.moved, { label: 'A. Once #201 lands, as #109 did', ring: 'status link-lane review', old: false });
  });
}
