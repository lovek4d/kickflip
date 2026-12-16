// A one-line row wraps to show its whole text, never cut with an ellipsis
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
};

const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"><link rel="stylesheet" href="${pub}sidebar.css"><link rel="stylesheet" href="${pub}hub.css"></head>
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
<script>{
  const out = {};
  for (const [name, sel] of Object.entries(${JSON.stringify(ROWS)})) {
    const el = document.querySelector(sel);
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    // Every character's box, so a clipping ancestor or a box too narrow shows as text outside the element.
    const range = document.createRange(); range.selectNodeContents(el);
    const text = [...range.getClientRects()];
    out[name] = {
      overflow: style.textOverflow, sideways: el.scrollWidth - el.clientWidth,
      spills: text.filter((r) => r.width && (r.right > box.right + 1 || r.left < box.left - 1)).length,
      lines: new Set(text.map((r) => Math.round(r.top))).size,
    };
  }
  const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(out); document.body.append(probe);
}</script></body></html>`;

for (const width of [390, 1280]) {
  test(`at ${width}px each one-line row wraps and shows its whole text`, { skip: !chromeInstalled }, async () => {
    const file = path.join(tempDir('whole-rows-'), 'page.html');
    fs.writeFileSync(file, PAGE);
    const rows = await chrome.probe(`file://${file}`, width);
    assert.deepEqual(Object.keys(rows), Object.keys(ROWS));
    for (const [name, row] of Object.entries(rows)) {
      assert.equal(row.overflow, 'clip', `${name} cuts with ${row.overflow}`);
      // A phone draws no board pane, so only the rule is checked there.
      if (width < 900 && name === 'pane glance row') continue;
      assert.ok(row.sideways <= 0, `${name} runs ${row.sideways}px past its box`);
      assert.equal(row.spills, 0, `${name} has text outside its box`);
      assert.ok(row.lines > 1, `${name} stays on ${row.lines} line`);
    }
  });
}
