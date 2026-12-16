// A row wraps to show its whole text, never cut with an ellipsis or clipped by its box
// (docs/adr/2026-12-15-1720-a-list-on-the-board-shows-every-entry.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));

// Words to wrap at, then a path with none.
const long = `${'a title that runs on well past one line '.repeat(8)}/Users/owner/dev/${'deep'.repeat(30)}`;
const ROWS = {
  'hub row title': '.hub-view .row .title',
  'hub row sub': '.hub-view .row .sub',
  'hub setting sub': '.hub-view .hub-setting .sub',
  'sidebar row title': '.sidebar .sb-row .sb-title',
  'sidebar usage line': '.sidebar .u-line',
  'pane glance row': '.glance-text',
  'link hover title': '.link-tip span',
  'reader ref': '.reader-ref',
  'header title': '.plain h1',
  'header title menu': '.title-menu',
  'header filter line': '.show-sub',
  'header repo name': '.lane-github .remote-name',
  'attached file name': '.pfile .pname',
  'lightbox file name': '.lightbox-name',
  'search hit name': '.grid .add-hit .add-name',
  'prototype take name': '.ps-name',
  'prototype landing line': '.kit-landing-last',
  'request button word': '.request-row .req .req-word',
};

// The switcher's and the prototype page's own styles, which their scripts and markup carry.
const source = (file) => fs.readFileSync(path.join(pub, file), 'utf8');
const SWITCHER_CSS = /const CSS = `([\s\S]*?)`;/.exec(source('prototype-switcher.js'))[1];
const PROTOTYPE_CSS = /<style>([\s\S]*?)<\/style>/.exec(source('prototype.html'))[1];

const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"><link rel="stylesheet" href="${pub}sidebar.css"><link rel="stylesheet" href="${pub}hub.css">
<style>${PROTOTYPE_CSS}</style><style>${SWITCHER_CSS.replace('body > header.top { display:none; }', '')}</style></head>
<body class="has-sidebar">
<header class="top plain"><div class="brand"><h1>${long}</h1></div></header>
<header class="top"><div class="brand"><h1><button class="title-menu has-sub">${long}<span class="show-sub">Showing · ${long}</span></button></h1></div></header>
<div class="hub-view"><main>
<div class="group"><a class="row"><span class="body"><span class="text"><span class="title">${long}</span><span class="sub">${long}</span></span></span><span class="chev">›</span></a></div>
<button class="hub-setting"><span class="text"><span class="title">Reminders</span><span class="sub">${long}</span></span><span class="chev">›</span></button>
</main></div>
<aside class="sidebar open"><div class="sb-scroll"><a class="sb-row"><span class="sb-text"><span class="sb-title">${long}</span></span></a>
<span class="sb-usage"><span class="u-one"><span class="u-line">${long}</span></span></span></div></aside>
<div class="board-pane"><div class="glance"><button class="glance-row"><span class="glance-mark"></span><span class="glance-text"><b>#12</b>${long}</span><span class="glance-end">building</span></button></div></div>
<div class="link-tip"><span>${long}</span></div>
<dialog class="sheet reader-sheet" open><div class="reader-head"><h2>notes</h2><span class="reader-ref">${long}</span><span class="reader-tools"></span><button class="ghost">✕</button></div></dialog>
<details class="lane" open><summary><span class="lane-name">In Review</span><span class="count">3</span><span class="lane-github"><span class="github remote"><button class="ghost gh-links">⎇</button> <span class="remote-name">${long}</span></span></span></summary></details>
<div class="pending-files"><span class="pfile uploading"><span class="pname">${long}</span><span class="pbar"><span style="width:50%"></span></span><button class="unattach">✕</button></span></div>
<dialog class="lightbox" open><div class="lightbox-head"><b class="lightbox-name">${long}</b><button type="button" class="ghost">✕</button></div></dialog>
<div class="grid"><div class="add-hits"><button type="button" class="add-hit"><span class="link-ref">T-12</span><span class="add-name">${long}</span></button></div></div>
<div class="ps-switch"><div class="ps-pill"><div class="ps-row"><button type="button">‹</button><span class="ps-name">${long}</span><button type="button">›</button></div></div></div>
<div class="kit-landing"><p class="kit-landing-last">${long}</p></div>
<span class="request-row"><button type="button" class="req"><span class="req-word">${long}</span><span class="key-hint">⌥P</span></button><button type="button" class="req"><span class="req-word">Grill</span></button></span>
<script>{
  const out = {};
  for (const [name, sel] of Object.entries(${JSON.stringify(ROWS)})) {
    const el = document.querySelector(sel);
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    // Every character's box, so a clipping ancestor or a box too narrow shows as text outside the element.
    const range = document.createRange(); range.selectNodeContents(el);
    const text = [...range.getClientRects()];
    // Text above or below a box that hides its overflow is as cut as text past its side.
    let clipped = 0;
    for (let up = el; up && up !== document.body; up = up.parentElement) {
      if (!['hidden', 'clip'].includes(getComputedStyle(up).overflowY)) continue;
      const hide = up.getBoundingClientRect();
      clipped += text.filter((r) => r.width && (r.bottom > hide.bottom + 1 || r.top < hide.top - 1)).length;
    }
    out[name] = {
      clipped, overflow: style.textOverflow, sideways: el.scrollWidth - el.clientWidth,
      spills: text.filter((r) => r.width && (r.right > box.right + 1 || r.left < box.left - 1)).length,
      lines: new Set(text.map((r) => Math.round(r.top))).size,
    };
  }
  // The repo's name wraps beside the lane's title, which stays on its line.
  const title = document.createRange(); title.selectNodeContents(document.querySelector('.lane-name'));
  out['header repo name'].titleLines = title.getClientRects().length;
  const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(out); document.body.append(probe);
}</script></body></html>`;

for (const width of [390, 1280]) {
  test(`at ${width}px each one-line row wraps and shows its whole text`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('whole-rows-'), 'page.html');
    fs.writeFileSync(file, PAGE);
    const rows = await chrome.probe(`file://${file}`, width);
    assert.deepEqual(Object.keys(rows), Object.keys(ROWS));
    assert.equal(rows['header repo name'].titleLines, 1, 'the repo name squeezes the lane title');
    for (const [name, row] of Object.entries(rows)) {
      assert.equal(row.overflow, 'clip', `${name} cuts with ${row.overflow}`);
      // A phone draws no board pane, so only the rule is checked there.
      if (width < 900 && name === 'pane glance row') continue;
      assert.ok(row.sideways <= 0, `${name} runs ${row.sideways}px past its box`);
      assert.equal(row.spills, 0, `${name} has text outside its box`);
      assert.equal(row.clipped, 0, `${name} has text a box hides`);
      assert.ok(row.lines > 1, `${name} stays on ${row.lines} line`);
    }
  });
}
