// A row of a task's details lines up on its first line of text: a label sits level with the words in the first chip beside it,
// as it does with plain text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-card-links.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
const ui = context.BoardUI;

const related = Array.from({ length: 8 }, (_, i) => ({ key: `w/A${i}`, ref: `T-${700 + i}`, lane: 'done' }));
const card = { key: 'w/A1', ref: 'A1', tags: ['phone', 'perf'], related };
const row = (label, html) => `<dt>${label}</dt><dd>${html}</dd>`;
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pub}style.css"></head><body><div class="detail"><dl class="grid">
${row('Plain', 'plain words')}${row('Tags', ui.tagRow(card))}${row('Tags', ui.tagRow({ key: 'w/A1' }))}${row('Related to', ui.relatedRow(card))}
</dl></div>
<script>{
  const mid = (node) => { const r = document.createRange(); r.selectNodeContents(node); const b = r.getClientRects()[0]; return b.top + b.height / 2; };
  const textOf = (dd) => { const w = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? 1 : 3) }); return w.nextNode(); };
  const offsets = [...document.querySelectorAll('dt')].map((dt) => Math.round((mid(dt) - mid(textOf(dt.nextElementSibling))) * 10) / 10);
  const probe = document.createElement('pre'); probe.id = 'probe';
  probe.textContent = JSON.stringify({ offsets });
  document.body.append(probe);
}</script></body></html>`;

test('a label is level with the words of the first chip beside it, within a pixel, as with plain text', { skip: !chromeInstalled }, async () => {
  const file = path.join(tempDir('chiplabel-'), 'page.html');
  fs.writeFileSync(file, PAGE);
  for (const width of [390, 1280]) {
    const { offsets } = await chrome.probe(`file://${file}`, width);
    assert.equal(offsets.length, 4);
    for (const off of offsets) assert.ok(Math.abs(off) <= 0.5, `label off its row's first line by ${off}px at ${width}px: ${JSON.stringify(offsets)}`);
  }
});
