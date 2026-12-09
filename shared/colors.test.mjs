import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./colors.css', import.meta.url), 'utf8');
const dark = css.slice(css.indexOf('prefers-color-scheme: dark'));
const light = css.slice(0, css.indexOf('@media'));

test('colors.css declares color-scheme in both themes', () => {
  assert.match(light, /color-scheme:\s*light/);
  assert.match(dark, /color-scheme:\s*dark/);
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

test('every scroller is thin with a transparent track and a theme-mixed thumb', () => {
  assert.match(css, /scrollbar-width:\s*thin/);
  assert.match(css, /scrollbar-color:\s*var\(--scroll-thumb\) transparent/);
  assert.match(css, /--scroll-thumb:\s*color-mix\(in srgb, var\(--muted\)[^;]*var\(--bg\)/);
  assert.match(css, /::-webkit-scrollbar-thumb:hover/);
});
