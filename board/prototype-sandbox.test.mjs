// docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md
// Loads a prototype's viewer in headless Chrome, with its stage served as the board serves it, and follows a
// switch from the viewer's pill into the sandboxed stage, where a key is the design's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { SANDBOX, SANDBOX_MODULE, prototypePage, prototypeStage } from './prototype-page.mjs';

const chrome = sharedChrome();
const board = path.dirname(fileURLToPath(import.meta.url));
const roots = [path.join(board, 'public'), path.join(board, '..', 'starter', 'public'), path.join(board, '..', 'shared')];
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };

// A draws; B, once its letter on the viewer's pill has switched to it, notes what it can reach and presses → in the
// stage, then sends the viewer its notes and the key it got, which the viewer writes into <pre id="probe">. The notes
// come after anything the stage sent for that key, so the viewer's option then is the one it leaves it on.
const OPTIONS = {
  A: 'export function render(stage) { stage.innerHTML = "<p>A</p>"; }',
  B: `export function render(stage, kit) {
  stage.innerHTML = '<p>B</p>';
  const tries = (fn) => { try { return fn(); } catch { return 'refused'; } };
  const keys = [];
  kit.on(document, 'keydown', (e) => keys.push(e.key));
  queueMicrotask(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    top.postMessage(JSON.stringify({ origin: self.origin, viewer: tries(() => typeof top.document.body), stored: tries(() => localStorage.length), cookie: tries(() => document.cookie), keys }), '*');
  });
}`,
  C: 'export function render(stage) { stage.innerHTML = "<p>C</p>"; }',
};
const PROBE = `<script>
addEventListener('message', (e) => { if (typeof e.data !== 'string') return; const d = document.createElement('pre'); d.id = 'probe';
  d.textContent = JSON.stringify({ ...JSON.parse(e.data), option: document.documentElement.dataset.option, sandbox: document.querySelector('iframe.kit-frame')?.getAttribute('sandbox'),
    stageRead: (() => { try { return typeof document.querySelector('iframe.kit-frame').contentDocument?.body; } catch { return 'refused'; } })() }); document.body.append(d); });
addEventListener('load', () => document.querySelector('[data-ps="go"][data-option="B"]').click());
</script>`;

// The viewer, or the demo page names, of a prototype of options keys, its record's other fields in more, with files as its
// folder and probe in the page, loaded at width. → what the probe wrote
async function viewed({ keys, more = {}, files, page = 'prototype-t.html', probe, width }) {
  const site = tempDir('sandbox-site-');
  const proto = { topic: 't', title: 'T', options: keys.map((key) => ({ key, label: `Option ${key}` })), ...more };
  fs.mkdirSync(path.join(site, 'public', 'prototypes', 't'), { recursive: true });
  for (const [file, src] of Object.entries(files)) fs.writeFileSync(path.join(site, 'public', 'prototypes', 't', file), src);
  const server = http.createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/prototype-t.html') return res.writeHead(200, { 'content-type': 'text/html' }).end((await prototypePage(site, proto)).replace('</body>', `${probe}</body>`));
    if (p === '/prototype-t.demo') return res.writeHead(200, { 'content-type': 'text/html', ...SANDBOX }).end((await prototypeStage(site, proto, 'demo')).replace('</body>', `${probe}</body>`));
    if (p === '/prototype-t.stage.html') return res.writeHead(200, { 'content-type': 'text/html', ...SANDBOX }).end(await prototypeStage(site, proto));
    if (p.startsWith('/prototypes/t/')) return res.writeHead(200, { 'content-type': 'text/javascript', ...SANDBOX, ...SANDBOX_MODULE }).end(fs.readFileSync(path.join(site, 'public', p)));
    for (const root of roots) {
      const file = path.join(root, p);
      if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
    }
    res.writeHead(404).end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    return await chrome.probe(`http://127.0.0.1:${server.address().port}/${page}`, width);
  } finally {
    server.close();
    fs.rmSync(site, { recursive: true, force: true });
  }
}

test('an option runs in an opaque origin framed by the viewer: the pill switches it by message, an arrow key in it is its own and switches nothing, and it reaches nothing of the board', { skip: !chromeInstalled }, async () => {
  const files = Object.fromEntries(Object.entries(OPTIONS).map(([key, src]) => [`${key}.js`, src]));
  const got = await viewed({ keys: Object.keys(OPTIONS), files, probe: PROBE, width: 1280 });
  assert.deepEqual(got, { origin: 'null', viewer: 'refused', stored: 'refused', cookie: 'refused', keys: ['ArrowRight'], option: 'B', sandbox: 'allow-scripts', stageRead: 'undefined' });
});

// One page of both options, left as an owner might leave A: words typed with the cursor in them, a sheet open, a list and
// the page scrolled, and a timer running. It then asks the viewer for B, and the timer, set before the switch, reports.
const DESIGN = `export function render(stage, kit) {
  stage.innerHTML = '<style>.list { height: 80px; overflow: auto; } .tall { height: 3000px; } #stage[data-option="B"] #note { color: rgb(1, 2, 3); }</style>'
    + '<textarea id="note"></textarea><section id="sheet" hidden>Sheet</section><div class="list" id="list"><div class="tall"></div></div><div id="part"></div><div class="tall"></div>';
  const el = (id) => stage.querySelector('#' + id);
  let option = null;
  kit.onOption((key) => {
    option = key;
    el('part').innerHTML = '<div class="list"><div class="tall">' + key + '</div></div>';
  });
  const note = el('note');
  const same = { note, sheet: el('sheet'), list: el('list') };
  note.value = 'Half a thought';
  el('sheet').hidden = false;
  el('list').scrollTop = 120;
  el('part').firstElementChild.scrollTop = 60;
  scrollTo(0, 400);
  note.focus({ preventScroll: true });
  note.setSelectionRange(4, 6);
  const running = setInterval(() => {
    if (option !== 'B') return;
    clearInterval(running);
    top.postMessage(JSON.stringify({ same: Object.entries(same).every(([id, was]) => was === el(id)), words: el('note').value, cursor: [note.selectionStart, note.selectionEnd],
      focused: document.activeElement.id, open: !el('sheet').hidden, list: el('list').scrollTop, part: el('part').textContent, partScroll: el('part').firstElementChild.scrollTop, page: scrollY, looks: getComputedStyle(note).color }), '*');
  }, 1);
  top.postMessage('ready', '*');
}`;
const switching = (toB) => `<script>
addEventListener('message', (e) => { if (typeof e.data !== 'string') return;
  if (e.data === 'ready') { ${toB}; return; }
  const d = document.createElement('pre'); d.id = 'probe'; d.textContent = e.data; document.body.append(d); });
</script>`;

// docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md
test('a tap on the pill switches the one page of the options in place: what was typed, the cursor, an open sheet, a running timer and every scroll stay', { skip: !chromeInstalled }, async () => {
  const design = { keys: ['A', 'B'], more: { design: 'design.js', scripts: 'none' }, files: { 'design.js': DESIGN } };
  const stays = { same: true, words: 'Half a thought', cursor: [4, 6], open: true, list: 120, part: 'B', partScroll: 60, page: 400, looks: 'rgb(1, 2, 3)' };
  for (const width of [390, 1280]) {
    const { focused, ...got } = await viewed({ ...design, probe: switching(`document.querySelector('[data-ps="go"][data-option="B"]').click()`), width });
    assert.deepEqual(got, stays, `at ${width}px`);
    // A headless tab gives a sandboxed frame no focus to hold, so where it stays shows on the stage as a page of its own.
    assert.deepEqual(await viewed({ ...design, page: 'prototype-t.demo', probe: switching(`PrototypeKit.show('B')`), width }), { ...stays, focused: 'note' }, `the stage alone at ${width}px`);
  }
});

// A visual as the board serves it, sandboxed with preview-frame.js before </body>, framed by a page standing in for
// the reader sheet: it sends its title once loaded, and a tap on a link, but not on one to a place on the page.
test('a sandboxed page of the site sends the frame around it its title and its link taps, but not a tap on a link to a place on the page', { skip: !chromeInstalled }, async () => {
  const script = ['pull-relay.js', 'preview-frame.js'].map((f) => fs.readFileSync(path.join(board, 'public', f), 'utf8')).join('\n');
  const visual = `<title>Flow</title><body><a id="here" href="#part">part</a><a id="away" href="/board/questions.html#q1">q1</a><p id="part">x</p>
<script>${script}</script><script>addEventListener('load', () => { document.getElementById('here').click(); document.getElementById('away').click(); });</script></body>`;
  const reader = `<body><iframe src="/visual.html"></iframe><script>
const got = [];
addEventListener('message', (e) => {
  got.push(e.data);
  if (e.data.kickflip !== 'page-link') return;
  const d = document.createElement('pre'); d.id = 'probe'; d.textContent = JSON.stringify({ got, fromFrame: e.source === document.querySelector('iframe').contentWindow }); document.body.append(d);
});
</script></body>`;
  const server = http.createServer((req, res) => {
    if (req.url === '/visual.html') return res.writeHead(200, { 'content-type': 'text/html', ...SANDBOX }).end(visual);
    res.writeHead(200, { 'content-type': 'text/html' }).end(reader);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const { port } = server.address();
    const got = await chrome.probe(`http://127.0.0.1:${port}/`, 1280);
    assert.deepEqual(got, { got: [{ kickflip: 'page', title: 'Flow' }, { kickflip: 'page-link', href: `http://127.0.0.1:${port}/board/questions.html#q1` }], fromFrame: true });
  } finally { server.close(); }
});
