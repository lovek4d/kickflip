// The open card's rows of pills wrap greedily, and opening Related to's link search leaves every pill on its line.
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

// Runs in the page: draws the Related to and Tags rows as the card does, once with + Add link and once with its search
// open, at several row widths. → each chip's offsetTop before and after, per width, and the rows' text-wrap.
function scenario() {
  const out = { widths: {} };
  try {
    const related = ['T-11', 'T-222', 'T-33', 'T-4444', 'T-5', 'T-666', 'T-77'].map((ref, i) => ({ key: `w/${i}`, ref, lane: 'todo' }));
    const it = { key: 'w/x', ref: 'T-1', related, tags: ['alpha', 'beta', 'gamma', 'delta'] };
    const tops = (dd) => [...dd.querySelectorAll('.add-chip')].map((c) => c.offsetTop);
    for (let w = 200; w <= 420; w += 10) {
      const grid = document.body.appendChild(document.createElement('dl'));
      grid.className = 'grid';
      grid.style.width = `${w + 120}px`;
      const draw = (search) => { grid.innerHTML = `<dt>Tags</dt><dd>${BoardUI.tagRow(it)}</dd><dt>Related to</dt><dd>${BoardUI.relatedRow(it, search)}</dd><dt>Next</dt><dd>some prose</dd>`; return grid.querySelectorAll('dd'); };
      const before = tops(draw(null)[1]);
      const dds = draw({ typed: '', hits: { hits: [] } });
      out.widths[w] = { before, after: tops(dds[1]) };
      if (w === 200) {
        out.wrap = { tags: getComputedStyle(dds[0]).textWrapStyle, related: getComputedStyle(dds[1]).textWrapStyle, prose: getComputedStyle(dds[2]).textWrapStyle };
        out.hint = dds[1].querySelector('[data-add-field]').placeholder;
      }
      grid.remove();
    }
  } catch (e) { out.error = String(e?.stack || e); }
  const probe = document.createElement('pre');
  probe.id = 'probe';
  probe.textContent = JSON.stringify(out);
  document.body.append(probe);
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app/style.css"></head><body>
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

for (const width of [390, 1280]) {
  test(`at ${width}px pill rows wrap greedily and opening Add link's search leaves every chip on its line`, { skip: !chromeInstalled }, async () => {
    const got = await serve((url) => chrome.probe(url, width));
    assert.equal(got.error, undefined, got.error);
    assert.equal(got.hint, 'Search');
    assert.equal(got.wrap.tags, 'auto', 'a row of tags is not balanced');
    assert.equal(got.wrap.related, 'auto', 'the Related to row is not balanced');
    assert.equal(got.wrap.prose, 'balance', 'a prose row keeps balance');
    const wrapped = Object.values(got.widths).filter((r) => new Set(r.before).size > 1);
    assert.ok(wrapped.length > 3, 'the widths tried include wrapping rows');
    for (const [w, { before, after }] of Object.entries(got.widths)) assert.deepEqual(after.slice(0, before.length), before, `at row width ${w}`);
  });
}
