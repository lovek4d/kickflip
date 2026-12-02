// The Hub page's routed New section keeps the same gap above it as a group's label has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('./public/hub.css', import.meta.url), 'utf8');
const topOf = (selector) => css.split('\n').find((l) => l.startsWith(selector + ' {') || l.startsWith(selector + ' '))?.match(/margin(?:-top)?:\s*(\d+)px/)?.[1];

test('the routed New section has the label gap above it', () => {
  const gap = topOf('.hub-view .label');
  assert.ok(gap);
  assert.equal(topOf('.hub-view .new-strip.routed'), gap);
});
