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
    // The prototype stage's is among what a plain one is served without (board/prototype-page.mjs).
    assert.ok(read(`../board/public/${page}`).replace('<!--board look-->\n', '').includes(`<meta charset="utf-8">\n${first}\n`), page);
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

// WCAG's contrast ratio of two [r, g, b] colours, and one of them part-way to another, as color-mix in srgb draws it.
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (colour) => colour.map((v) => v / 255)
  .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (a, share, b) => a.map((v, i) => v * share + b[i] * (1 - share));

// docs/adr/2027-01-01-1410-light-mode-takes-the-ios-colors.md
test('every state colour and every label on a fill of one reads on what it is drawn on, in both themes', () => {
  const hex = (theme, name) => rgb(new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(theme)[1]);
  const selected = (theme) => mix(hex(theme === dark ? dark : light, 'text'),
    Number(/--selected: color-mix\(in srgb, var\(--text\) (\d+)%/.exec(theme)[1]) / 100, hex(theme, 'panel'));
  const short = [];
  const needs = (least, what, a, b) => { if (contrast(a, b) < least) short.push(`${what} ${contrast(a, b).toFixed(2)}, under ${least}`); };
  for (const [mode, theme] of [['light', light], ['dark', dark]]) {
    const label = hex(theme, 'on-accent');
    for (const name of ['accent', 'ok', 'warn', 'bad', 'purple']) {
      // Light orange is the one exception: 3.1 on a card and under 3 on the page ground and in the bubble.
      if (mode === 'light' && name === 'warn') continue;
      for (const ground of ['panel', 'bg', 'accent-soft']) needs(4.5, `${mode} ${name} on ${ground}`, hex(theme, name), hex(theme, ground));
    }
    for (const name of ['accent', 'ok', 'bad']) needs(4.5, `${mode} label on ${name}`, label, hex(theme, name));
    // Orange buttons carry a dark label of their own (board/public/base.css).
    needs(4.5, `${mode} label on warn`, rgb('#1c1407'), hex(theme, 'warn'));
    // A solid tile's glyph is a mark, which needs 3 to 1.
    for (const name of ['accent', 'ok', 'warn', 'bad', 'muted']) needs(3, `${mode} glyph on ${name}`, label, hex(theme, name));
  }
  // On the sidebar's selected card a state's words take the step its theme names, else the colour itself.
  for (const [mode, theme] of [['light', light], ['dark', dark]]) {
    const step = new RegExp(`@media \\(prefers-color-scheme: ${mode}\\) \\{\\s*\\.sidebar [^{]*\\{([^}]*)\\}`).exec(css)[1];
    for (const [state, name] of [['info', 'accent'], ['danger', 'bad'], ['success', 'ok'], ['merged', 'purple']]) {
      const own = new RegExp(`--color-${state}: (#[0-9a-f]{6})`).exec(step);
      needs(4.5, `${mode} ${state} on the selected grey`, own ? rgb(own[1]) : hex(theme, name), selected(theme));
    }
  }
  assert.deepEqual(short, []);
});

test('no style writes white on a fill of a state colour, which dark mode draws too light for it: the label is --on-accent', () => {
  const folder = new URL('../board/public/', import.meta.url);
  const found = readdirSync(folder).filter((name) => name.endsWith('.css'))
    .flatMap((name) => (readFileSync(new URL(name, folder), 'utf8').match(/[^{}\n]+\{[^{}]*\}/g) ?? [])
      .filter((rule) => /background(-color)?:\s*var\(--(color-[a-z]+|accent|ok|warn|bad|purple|c)\)/.test(rule)
        && /[{;\s]color:\s*(#fff(fff)?\b|white\b)/.test(rule))
      .map((rule) => `${name} ${rule.split('{')[0].trim()}`));
  assert.deepEqual(found, []);
});