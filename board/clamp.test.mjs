// docs/adr/2026-11-30-1500-a-very-long-message-clamps-with-show-more.md
// The real board scripts and stylesheet in headless Chrome, at phone and desktop widths: a New strip message clamps at 8
// lines and a thread message at 16, each with a Show more that shows the whole message, Show less clamping it back; a
// message that fits shows none, and a thread drawn while hidden gets its Show more once shown. A status line never clamps
// (docs/adr/2026-12-22-1828-a-status-line-shows-its-full-text.md): a long one, a long path in it too, wraps in the page's
// width, its line breaks kept.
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
}</script><div id="strip"></div><div id="thread"></div><div id="status"></div><div id="hidden" style="display:none"></div><div id="sections"></div>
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
  BoardUI.setHTML(document.querySelector('#status'), BoardUI.threadMessages([status('Held'), status('Held\\nby two\\nlines more'), status('Not merged: ' + '/a/long/path-'.repeat(40) + ' ' + 'a long error that runs on and on '.repeat(60) + 'END'), { ts: new Date().toISOString(), who: 'claude', kind: 'builder-answer', text: 'Keep it orange, as ' + '/a/long/path-'.repeat(40) + ' ' + 'the colour rule says and says again '.repeat(60) }]));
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
  const [plain, broken, long, answer] = [...document.querySelectorAll('#status .status-line')];
  const lineOf = (el) => parseFloat(getComputedStyle(el).lineHeight) || plain.clientHeight;
  // Where the line's last word is drawn, against the line's own box.
  const end = document.createRange(), words = [...long.childNodes].findLast((n) => n.nodeType === 3 && n.data.includes('END'));
  end.setStart(words, words.data.indexOf('END')); end.setEnd(words, words.data.indexOf('END') + 3);
  const last = end.getBoundingClientRect(), box = long.getBoundingClientRect();
  out.status = { clamps: clamps('#status').length, breaks: Math.round((broken.clientHeight - plain.clientHeight) / lineOf(plain)), high: box.height / plain.clientHeight,
    endShown: last.height > 0 && last.bottom <= box.bottom + 1 && last.right <= box.right + 1, clipped: long.scrollHeight > long.clientHeight + 1,
    sideways: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, long.scrollWidth - long.clientWidth, answer.scrollWidth - answer.clientWidth),
    answer: { words: answer.textContent.slice(0, 20), high: answer.getBoundingClientRect().height / plain.clientHeight } };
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
  // Messages with sections: one of 16 lines outside two of them, and one of 30 with its section after the fifth.
  const section = (title) => '\\n+++ ' + title + '\\n' + lines(20) + '\\n+++\\n';
  const said = (n, text) => ({ ts: '2027-01-01T08:0' + n + ':00.000Z', who: 'claude', text });
  const drawSections = (more) => BoardUI.setHTML(document.querySelector('#sections'), BoardUI.threadMessages([said(1, lines(8) + section('One') + lines(8) + section('Two')), said(2, lines(5) + section('Three') + lines(25)), ...more]));
  drawSections([]);
  // Whether Show more shows, and how many lines outside the sections show above the cut.
  const open = (c) => { const box = c.querySelector('.clamp-text').getBoundingClientRect(); return { shown: getComputedStyle(c.querySelector('.clamp-toggle')).display !== 'none', lines: [...c.querySelectorAll('.body > p')].reduce((n, p) => n + Math.max(0, Math.round((Math.min(box.bottom, p.getBoundingClientRect().bottom) - p.getBoundingClientRect().top) / parseFloat(getComputedStyle(p).lineHeight))), 0), folds: [...c.querySelectorAll('details')].map((d) => d.open) }; };
  await settle();
  out.closed = clamps('#sections').map(open);
  for (const s of document.querySelectorAll('#sections summary')) s.click();
  await settle();
  out.opened = clamps('#sections').map(open);
  drawSections([said(3, 'A new line.')]);
  await settle();
  out.redrawn = clamps('#sections').map(open);
  const pre = document.createElement('pre'); pre.id = 'probe'; pre.textContent = JSON.stringify(out); document.body.append(pre);
})()</script></body></html>`;

for (const width of [390, 1280]) {
  test(`at ${width}px a long message clamps with Show more, a short one does not, a thread drawn hidden gets it once shown, and a long status line draws whole`, { skip: !chromeInstalled }, async () => {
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
    assert.equal(r.status.clamps, 0, 'a status line has no clamp');
    assert.equal(r.status.breaks, 2, "a status line keeps its words' line breaks");
    assert.ok(r.status.high > 4 && r.status.endShown && !r.status.clipped, `a long status line draws to its end: ${JSON.stringify(r.status)}`);
    assert.ok(r.status.sideways <= 0, `a long path wraps with no sideways scroll: ${JSON.stringify(r.status)}`);
    assert.ok(r.status.answer.words.startsWith('Answered the builder') && r.status.answer.high > 4, `a long answer to a builder is a status line that wraps: ${JSON.stringify(r.status.answer)}`);
    assert.equal(r.stripShort.shown, false, 'a 3-line New strip row has no Show more');
    assert.equal(r.threadShort.shown, false, 'a 3-line thread message has no Show more');
    assert.equal(r.hiddenBefore, false);
    assert.equal(r.observed.detached, 0, 'no clamp text a repaint removed stays observed');
    assert.equal(r.observed.after, r.observed.before - 1, 'the removed row\'s text leaves the observer, its replacement stays');
    // [A message folds its detail in sections, and the rest has a cap](../docs/adr/2027-01-01-0812-a-message-folds-its-detail-in-sections-and-the-rest-has-a-cap.md)
    const at = (isOpen) => [{ shown: false, lines: 16, folds: [isOpen, isOpen] }, { shown: true, lines: 16, folds: [isOpen] }];
    assert.deepEqual(r.closed, at(false), 'Show more counts only the lines outside the sections');
    assert.deepEqual(r.opened, at(true), 'an open section takes none of the 16 lines');
    assert.deepEqual(r.redrawn.slice(0, 2), at(true), 'a section stays open as the thread is drawn again');
    assert.ok(r.hiddenAfter.shown &&r.hiddenAfter.label === 'Show more', 'a thread drawn hidden shows Show more once shown');
  });
}
