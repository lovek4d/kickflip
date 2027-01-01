// On a phone the New task sheet opens in place, with no slide, so its text box's caret isn't set while the
// sheet moves; it still closes by sliding down, and every other sheet keeps its slide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sidebar = fs.readFileSync(new URL('./public/sidebar.css', import.meta.url), 'utf8');
const rule = sidebar.match(/@media \(max-width: 699px\) \{ #sheet\[open\]:not\(\.closing\) \{ animation: none; \} \}/);

test('at phone width New task opens with no slide, and not while it is closing', () => {
  assert.ok(rule, 'a phone-width rule takes the animation off #sheet while it is open and not closing');
});