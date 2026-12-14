// docs/adr/2026-11-30-1500-a-very-long-message-clamps-with-show-more.md
// The real board scripts and stylesheet in headless Chrome, at phone and desktop widths: a New strip message clamps at 8
// lines, a thread message at 16 and a long status line at 4, each with a Show more that shows the whole message, Show
// less clamping it back; a message that fits shows none, and a thread drawn while hidden gets its Show more once shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SCRIPTS = ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js'];

const fixture = () => `<!doctype html><html><head><link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}style.css"></head>
<body class="view-board"><script>{
  // Counts the clamp texts the board's observer holds.
  const Real = ResizeObserver; window.observed = new Set();
  ResizeObserver = class extends Real {
    observe(t) { observed.add(t); super.observe(t); }
    unobserve(t) { observed.delete(t); super.unobserve(t); }
  };
}</script><div id="strip"></div><div id="thread"></div><div id="status"></div><div id="hidden" style="display:none"></div>
${SCRIPTS.map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>(async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const settle = async () => { for (let i = 0; i < 4; i++) await frame(); };
  const lines = (n) => Array.from({ length: n }, (_, i) => 'line ' + (i + 1)).join('\\n');
  const paras = Array.from({ length: 12 }, (_, i) => 'paragraph ' + (i + 1) + ' of the message\\n\\nand its second sentence').join('\\n\\n');
  const msg = (text, eventId) => ({ ts: new Date().toISOString(), who: 'love', text, eventId });
  const ask = (id, text) => ({ id, kind: 'ask', text, sent: new Date().toISOString(), ask: true });
  BoardUI.setHTML(document.querySelector('#strip'), BoardUI.newStrip([ask('long', lines(20)), ask('short', lines(3))]));
  BoardUI.setHTML(document.querySelector('#thread'), BoardUI.threadMessages([msg(lines(30), 'long'), msg(lines(3), 'short'), msg(paras, 'paras')]));
  const status = (text) => ({ ts: new Date().toISOString(), who: 'claude', kind: 'hub', text });
  BoardUI.setHTML(document.querySelector('#status'), BoardUI.threadMessages([status('Skipped a PR comment: ' + 'a long review summary that runs on and on '.repeat(30))]));
  BoardUI.setHTML(document.querySelector('#hidden'), BoardUI.threadMessages([msg(lines(30), 'late')]));
  await settle();
  const state = (c) => { const t = c.querySelector('.clamp-text'), b = c.querySelector('.clamp-toggle'); return { shown: getComputedStyle(b).display !== 'none', label: b.textContent, h: t.getBoundingClientRect().height, full: t.scrollHeight, line: parseFloat(getComputedStyle(t.firstElementChild || t).lineHeight) || 0, rows: [...t.querySelectorAll('p')].filter((p) => p.getBoundingClientRect().bottom <= t.getBoundingClientRect().bottom + 1).length }; };
  const clamps = (sel) => [...document.querySelectorAll(sel + ' .clamp')];
  const tap = async (c) => { c.querySelector('.clamp-toggle').click(); await settle(); };
  const out = { strip: [], thread: [] };
  const [stripLong, stripShort] = clamps('#strip');
  const [threadLong, threadShort, threadParas] = clamps('#thread');
  const cycle = async (c) => { const a = state(c); await tap(c); const b = state(c); await tap(c); return [a, b, state(c)]; };
  out.stripLong = await cycle(stripLong); out.stripShort = state(stripShort);
  out.threadLong = await cycle(threadLong); out.threadShort = state(threadShort);
  out.threadParas = await cycle(threadParas);
  out.status = await cycle(clamps('#status')[0]);
  const hidden = document.querySelector('#hidden .clamp');
  out.hiddenBefore = state(hidden).shown;
  document.querySelector('#hidden').style.display = 'block';
  await settle();
  out.hiddenAfter = state(hidden);
  // A repaint that drops a clamp lets its text go from the observer.
  const strip = document.querySelector('#strip');
  const before = observed.size;
  BoardUI.setHTML(strip, BoardUI.newStrip([ask('other', lines(20))]));
  await settle();
  out.observed = { before, after: observed.size, detached: [...observed].filter((t) => !t.isConnected).length };
  const pre = document.createElement('pre'); pre.id = 'probe'; pre.textContent = JSON.stringify(out); document.body.append(pre);
})()</script></body></html>`;

for (const width of [390, 1280]) {
  test(`at ${width}px a long message clamps with Show more, a short one does not, and a thread drawn hidden gets it once shown`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('clamp-'), 'page.html');
    fs.writeFileSync(file, fixture());
    const r = await chrome.probe(`file://${file}`, width);
    // Clamped at `n` lines: a height of n lines, under the whole message's.
    const cut = ([a, b, c], n, label) => {
      assert.ok(a.shown && a.label === 'Show more', `${label}: Show more`);
      // Paragraphs keep their margins, so a message of paragraphs is measured by the lines it shows.
      if (label === 'paragraphs') assert.equal(a.rows, n, `${label}: ${n} paragraph lines shown`);
      else assert.ok(Math.abs(a.h - n * a.line) <= 2, `${label}: ${n} lines, got ${a.h} of ${a.line} a line`);
      assert.ok(b.shown && b.label === 'Show less' && Math.abs(b.h - a.full) <= 2 && b.h > a.h, `${label}: tapping shows the whole message under Show less`);
      assert.ok(c.label === 'Show more' && Math.abs(c.h - a.h) <= 2, `${label}: tapping again clamps back`);
    };
    cut(r.stripLong, 8, 'New strip');
    cut(r.threadLong, 16, 'thread');
    cut(r.threadParas, 16, 'paragraphs');
    cut(r.status, 4, 'status line');
    assert.equal(r.stripShort.shown, false, 'a 3-line New strip row has no Show more');
    assert.equal(r.threadShort.shown, false, 'a 3-line thread message has no Show more');
    assert.equal(r.hiddenBefore, false);
    assert.equal(r.observed.detached, 0, 'no clamp text a repaint removed stays observed');
    assert.equal(r.observed.after, r.observed.before - 1, 'the removed row\'s text leaves the observer, its replacement stays');
    assert.ok(r.hiddenAfter.shown && r.hiddenAfter.label === 'Show more', 'a thread drawn hidden shows Show more once shown');
  });
}
