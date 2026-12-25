// [A glossary entry says what the word means, and its rules are in decisions](../docs/adr/2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const text = fs.readFileSync(path.join(ROOT, 'CONTEXT.md'), 'utf8');
const language = text.slice(text.indexOf('\n## Language'), text.indexOf('\n## Board page files'));

// Each entry: its name, and its lines under it.
const entries = language.split(/\n(?=\*\*[^\n]+:\n)/).slice(1).map((block) => {
  const [head, ...lines] = block.split(/\n#/)[0].trim().split('\n');
  return { name: head.match(/^\*\*(.+?)\*\*/)[1], lines };
});
const isLabelled = (line) => line.startsWith('Rules: ') || line.startsWith('_Avoid_: ');
const sentences = (line) => [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(line)].length;

test('the glossary has entries, each named once', () => {
  assert.ok(entries.length > 0);
  const names = entries.map((e) => e.name.toLowerCase());
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

test('an entry is one line of three sentences or fewer, then its Rules and Avoid lines', () => {
  for (const { name, lines } of entries) {
    const [meaning, ...rest] = lines;
    assert.ok(meaning && !isLabelled(meaning), `${name} says what it means first`);
    assert.ok(sentences(meaning) <= 3, `${name} is ${sentences(meaning)} sentences: keep what the word means and put its rules in a decision`);
    assert.doesNotMatch(meaning, /\]\(/, `${name} links its decisions on its Rules line`);
    for (const line of rest) assert.ok(isLabelled(line), `${name} has a line that is neither Rules nor Avoid: ${line}`);
  }
});

test("a glossary's link opens a file that exists", () => {
  for (const [, file] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    if (!/^https?:/.test(file)) assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} is not there`);
  }
});
