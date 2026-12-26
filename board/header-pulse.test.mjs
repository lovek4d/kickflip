// [Every header icon pulses while its tap sends](../docs/adr/2026-12-24-1157-every-header-icon-pulses-while-its-tap-sends.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const css = (file) => fs.readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
const sheets = ['../shared/colors.css', './public/base.css', './public/cards.css', './public/page.css'];
const ICONS = ['owner-done', 'ask-start', 'card-bump', 'card-bell', 'card-more'];
const button = (cls, sending) => `<button type="button" class="ghost icon ${cls}"${sending ? ' disabled' : ''}>x</button>`;

for (const motion of ['no-preference', 'reduce']) {
  test(`with reduced motion ${motion}, a header icon that is sending ${motion === 'reduce' ? 'is fainter and still' : 'pulses'} and one that isn't does neither`, { skip: !chromeInstalled }, async () => {
    // The media query answered for the test, whatever this machine is set to.
    const styles = sheets.map(css).join('\n').replace(/\(prefers-reduced-motion: (no-preference|reduce)\)/g, (_, asked) => (asked === motion ? 'all' : 'not all'));
    const file = path.join(tempDir('header-pulse-'), 'page.html');
    fs.writeFileSync(file, `<!doctype html><html><head><style>${styles}</style></head><body>
<div class="ask-actions">${ICONS.map((c) => button(c, true)).join('')}</div><div class="ask-actions">${ICONS.map((c) => button(c, false)).join('')}</div>
<script>{ const probe = document.createElement('pre'); probe.id = 'probe';
probe.textContent = JSON.stringify([...document.querySelectorAll('.ask-actions button')].map((el) => { const s = getComputedStyle(el); return [s.animationName, s.animationName === 'none' ? s.opacity : 'moving']; })); document.body.append(probe); }</script></body></html>`);
    const got = await chrome.probe(`file://${file}`, 390);
    const sending = motion === 'reduce' ? ['none', '0.5'] : ['send-pulse', 'moving'];
    assert.deepEqual(got, [...ICONS.map(() => sending), ...ICONS.map(() => ['none', '1'])]);
  });
}
