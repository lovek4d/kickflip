// [Each place has one text size, from one short list](../docs/adr/2026-12-26-0847-each-place-has-one-text-size-from-one-list.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { textSizes } from './text-sizes.mjs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
const LIST = { small: 11, status: 12, control: 13, body: 14, field: 16, title: 16, icon: 16, headline: 20, display: 46 };

test('base.css names every text size, each a whole number of pixels', () => {
  assert.deepEqual(Object.fromEntries([...textSizes().matchAll(/--size-(\w+): (\d+)px;/g)].map((m) => [m[1], Number(m[2])])), LIST);
  const elsewhere = [...read('../board/public/base.css').replace(textSizes(), '').matchAll(/--size-\w+:[^;]+;/g)].map((m) => m[0]);
  assert.deepEqual(elsewhere, ['--size-display: 56px;'], 'only the PIN is larger on a desktop');
});

test('every text size in the board and the hub is named from the list, and none is written as a number', () => {
  const NAMED = new RegExp(`^var\\(--size-(${Object.keys(LIST).join('|')})\\)$`);
  // 0 hides a label or a file input's own text.
  const size = (value) => /^(inherit|0)$/.test(value) || NAMED.test(value);
  // The shorthand's size is the word after its weight, its line height after a slash.
  const shorthand = (value) => value === 'inherit' || size(value.replace(/^(\d{3}|bold|normal)\s+/, '').split(/[\s/]/)[0]);
  const found = ['../board/public/', '../hub/'].flatMap((folder) => readdirSync(new URL(folder, import.meta.url))
    .filter((name) => /\.(m?js|css|html)$/.test(name) && !name.endsWith('.test.mjs'))
    .flatMap((name) => [...read(folder + name).matchAll(/(?<![\w-])(font-size|font|--size-\w+)\s*:\s*([^;}\n]+)|\bfontSize\s*=[^=][^;\n]*|\sfont-size="[^"]*"/g)]
      .filter(([, property, value]) => !(property === 'font-size' ? size(value.trim()) : property === 'font' ? shorthand(value.trim()) : property && name === 'base.css'))
      .map(([declaration]) => `${name} ${declaration.trim()}`)));
  assert.deepEqual(found, []);
});
