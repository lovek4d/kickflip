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

test('an option runs in an opaque origin framed by the viewer: the pill switches it by message, an arrow key in it is its own and switches nothing, and it reaches nothing of the board',{ skip: !chromeInstalled }, async () => {
  const site = tempDir('sandbox-site-');
  const proto = { topic: 't', title: 'T', options: Object.keys(OPTIONS).map((key) => ({ key, label: `Option ${key}` })) };
  for (const [key, src] of Object.entries(OPTIONS)) {
    fs.mkdirSync(path.join(site, 'public', 'prototypes', 't'), { recursive: true });
    fs.writeFileSync(path.join(site, 'public', 'prototypes', 't', `${key}.js`), src);
  }
  const server = http.createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/prototype-t.html') return res.writeHead(200, { 'content-type': 'text/html' }).end((await prototypePage(site, proto)).replace('</body>', `${PROBE}</body>`));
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
    const got = await chrome.probe(`http://127.0.0.1:${server.address().port}/prototype-t.html`, 1280);
    assert.deepEqual(got, { origin: 'null', viewer: 'refused', stored: 'refused', cookie: 'refused', keys: ['ArrowRight'], option: 'B', sandbox: 'allow-scripts', stageRead: 'undefined' });
  } finally {
    server.close();
    fs.rmSync(site, { recursive: true, force: true });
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
