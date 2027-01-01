// [A task's notes fold by section and date each heading](../docs/adr/2027-01-01-0700-a-tasks-notes-fold-by-section-and-date-each-heading.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fixedDate } from '../shared/fixed-clock.mjs';
import { miniDom } from './mini-dom.mjs';

const NOW = new Date(2026, 11, 24, 18, 0);
const context = vm.createContext({ Date: fixedDate(() => NOW.getTime()), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' } });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;

class Target { addEventListener() {} }
const document = /** @type {any} */ (new Target());
miniDom(Target, document);

function drawn(md) {
  const root = document.createElement('div');
  root.innerHTML = ui.notesMarkdown(md);
  return root;
}
const folds = (root) => [...root.querySelectorAll('details.note-fold')];
const titles = (root) => folds(root).map((d) => d.querySelector('summary h2, summary h3').textContent);
const opened = (root) => folds(root).map((d) => d.open);
const led = (...working) => ['# T', '', '## Original task', 'Words.', '', '## Orchestrator triage', 'Read.', '#### Why', 'Because.', '', '## Working notes', 'Came with it.', '', ...working].join('\n');
const section = (title, body = 'Text.') => `### ${title} <!-- at 2026-12-23 09:05 -->\n${body}\n`;

test("a heading's date is drawn from its marker alone, today's as the time, and a marker on a line of its own is a date line", () => {
  assert.equal(ui.markdown('## Plan <!-- at 2026-12-24 14:05 -->'), '<h2><span class="note-date">14:05</span>Plan</h2>');
  assert.equal(ui.markdown('#### Plan (12/20) <!-- at 2026-12-23 09:05 -->'), '<h4><span class="note-date">12/23 09:05</span>Plan (12/20)</h4>');
  assert.equal(ui.markdown('## Plan (12/20)'), '<h2>Plan (12/20)</h2>');
  assert.equal(ui.markdown('Before.\n<!-- at 2026-12-24 14:05 -->\nAfter.'), '<p>Before.</p>\n<p class="note-date">14:05</p>\n<p>After.</p>');
});

test("a task's notes fold at Original task, Orchestrator triage and each section under Working notes, never at a sub-heading", () => {
  const root = drawn(led(section('First', '#### Detail\nDeep.'), section('Second', '```\n### not a heading\n```')));
  assert.deepEqual(titles(root), ['Original task', 'Orchestrator triage', 'First', 'Second']);
  assert.equal(root.querySelector('.note-group h2').textContent, 'Working notes');
  assert.match(root.textContent, /Came with it\./);
  assert.deepEqual(folds(root).map((d) => d.querySelector('summary .note-date')?.textContent), [undefined, undefined, '12/23 09:05', '12/23 09:05']);
  assert.equal(folds(root)[2].querySelector('.note-body h4').textContent, 'Detail');
});

test('notes from before the lead sections fold at each ## heading', () => {
  assert.deepEqual(titles(drawn('# T\n\n## Plan\nDo.\n### Step\nOne.\n\n## Findings\nNone.\n')), ['Plan', 'Findings']);
});

test('the newest section starts open, and every one of three or fewer', () => {
  const root = drawn(led(section('First'), section('Second')));
  ui.showFolds(root, 'newest');
  assert.deepEqual(opened(root), [false, false, false, true]);
  assert.equal(root.querySelector('.note-all').textContent, 'Expand all');
  const short = drawn(led(section('First')));
  ui.showFolds(short, 'short');
  assert.deepEqual(opened(short), [true, true, true]);
  assert.equal(short.querySelector('.note-all'), null);
});

test('what was opened or closed stays so as the notes are drawn again, and a section new since opens', () => {
  const md = led(section('Same'), section('Same', 'Again.'));
  const first = drawn(md);
  ui.showFolds(first, 'kept');
  const [original, , , newest] = folds(first);
  ui.setFold(original, true);
  ui.setFold(newest, false);
  // The dates in the headings are drawn as the time alone on their own day, which keys nothing.
  const again = drawn(`${md.replaceAll('12-23', '12-24')}\n${section('Third', 'New.')}`);
  ui.showFolds(again, 'kept');
  assert.deepEqual(opened(again), [true, false, false, false, true]);
});

test('Expand all opens every section, then reads Collapse all, which closes them', () => {
  const root = drawn(led(section('First'), section('Second')));
  ui.showFolds(root, 'all');
  ui.toggleFolds(root);
  assert.deepEqual([opened(root), root.querySelector('.note-all').textContent], [[true, true, true, true], 'Collapse all']);
  ui.toggleFolds(root);
  assert.deepEqual([opened(root), root.querySelector('.note-all').textContent], [[false, false, false, false], 'Expand all']);
  const again = drawn(led(section('First'), section('Second')));
  ui.showFolds(again, 'all');
  assert.deepEqual(opened(again), [false, false, false, false]);
});
