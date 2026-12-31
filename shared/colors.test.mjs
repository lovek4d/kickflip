import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { downHead } from '../hub/shell.mjs';

const css = readFileSync(new URL('./colors.css', import.meta.url), 'utf8');
const dark = css.slice(css.indexOf('prefers-color-scheme: dark'));
const light = css.slice(0, css.indexOf('@media'));

test('colors.css declares color-scheme in both themes', () => {
  assert.match(light, /color-scheme:\s*light/);
  assert.match(dark, /color-scheme:\s*dark/);
});

// docs/adr/2026-12-30-1758-a-frame-shows-once-its-page-has-loaded.md
test('each page starts dark unless the device says light, in the grounds of colors.css, before any stylesheet', () => {
  const ground = (theme) => /--bg:\s*(#[0-9a-f]+)/.exec(theme)[1];
  const first = `<meta name="color-scheme" content="dark light">\n<style>html{background:${ground(dark)}}@media (prefers-color-scheme:light){html{background:${ground(light)}}}</style>`;
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  for (const page of ['app.html', 'log.html', 'prototype.html', 'prototype-stage.html']) {
    assert.ok(read(`../board/public/${page}`).includes(`<meta charset="utf-8">\n${first}\n`), page);
  }
  const down = downHead({ title: 'Shop', icon: '/_hub/icon-180.png' });
  assert.ok(down.includes(`<meta charset="utf-8">${first}`), 'the down page');
  for (const template of ['../board/visual-shell.html', '../starter/public/index.html']) {
    assert.match(read(template), /<meta charset="utf-8">\n<meta name="color-scheme" content="dark light">\n/, template);
  }
});

test('buttons and button-like controls take no text selection; copyable text keeps it', () => {
  const rule = css.match(/\n([^{}\n]*)\{[^}]*user-select:\s*none[^}]*-webkit-touch-callout:\s*none[^}]*\}/);
  assert.ok(rule, 'one shared rule sets user-select none');
  for (const sel of ['button', '.btn', '[role=button]', '[role=tab]', 'summary', 'label:has(']) {
    assert.ok(rule[1].includes(sel), `${sel} is covered`);
  }
  assert.ok(!/\.thread|\.msg|code|textarea/.test(rule[1]), 'text people copy is not in the rule');
});

test("orange is the icon's body orange in light and its wheel orange in dark", () => {
  assert.match(light, /--warn:\s*#d97757/);
  assert.match(dark, /--warn:\s*#f0ad54/);
});

// A hex with this much between its strongest and weakest channel reads as a colour, not a grey or a near-black label,
// so it says a state. What is left out says which board a tile is, or is the sidebar Hub tile's slate.
const chroma = (hex) => {
  const digits = hex.slice(1);
  const full = digits.length < 6 ? [...digits].map((c) => c + c).join('') : digits;
  const channels = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return Math.max(...channels) - Math.min(...channels);
};

test('no state colour is written as a hex in board/public or hub: each is named from colors.css', () => {
  // The headers' inline logo keeps the drawing's own colours, and its arrows' states are named (sidebar.css).
  const drawn = readFileSync(new URL('../docs/logo/skateboard.svg', import.meta.url), 'utf8').match(/#[0-9a-f]{6}\b/g);
  const found = ['../board/public/', '../hub/'].flatMap((folder) => readdirSync(new URL(folder, import.meta.url))
    .filter((name) => /\.(m?js|css|html)$/.test(name) && !name.endsWith('.test.mjs'))
    .flatMap((name) => readFileSync(new URL(folder + name, import.meta.url), 'utf8').split('\n')
      // A board's own icon colour says which board it is, not how it is doing.
      .filter((line) => !/siteIcon\(|ICON_COLORS/.test(line))
      // A run of digits shorter than six after "#" is a PR or issue in prose.
      .flatMap((line) => line.match(/#(?:\d{6}|(?=\d*[a-f])(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4}))\b/gi) ?? [])
      // The slate is the sidebar Hub tile's, which says no state.
      .filter((hex) => hex !== '#64748b' && chroma(hex) > 30 && !(name === 'ui-page-header.js' && drawn.includes(hex)))
      .map((hex) => `${name} ${hex}`)));
  assert.deepEqual(found, []);
});

test("an orange tile's glyph takes the orange buttons' dark label in dark mode, where white is too faint on it", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(read('../board/public/ui-hub.js'), /color === 'var\(--color-notice\)' \? ' notice' : ''/);
  assert.match(read('../board/public/hub.css'), /prefers-color-scheme: dark\) \{ \.hub-view main \.icon\.solid\.notice \{ color:#1c1407; \} \}/);
});

test('every scroller is thin with a transparent track and a theme-mixed thumb', () => {
  assert.match(css, /scrollbar-width:\s*thin/);
  assert.match(css, /scrollbar-color:\s*var\(--scroll-thumb\) transparent/);
  assert.match(css, /--scroll-thumb:\s*color-mix\(in srgb, var\(--muted\)[^;]*var\(--bg\)/);
  assert.match(css, /::-webkit-scrollbar-thumb:hover/);
});
