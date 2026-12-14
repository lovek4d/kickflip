import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('./public/style.css', import.meta.url), 'utf8');

// docs/adr/2026-12-14-1240-a-bumped-card-shows-an-orange-double-chevron.md: the up arrow holds the bump, so the "…" of a
// bumped card hides like any card's.
test("a card header's \"…\" shows only while the header is hovered or its menu is open, not while it holds focus", () => {
  const block = css.match(/@media \(hover: hover\) \{\n([^}]*\}[^}]*\})\n\}/s)?.[1] ?? '';
  assert.match(block, /\.item button\[data-card-menu\]:not\(\[aria-expanded="true"\]\)\s*\{ opacity: 0; \}/);
  assert.match(block, /summary:hover button\[data-card-menu\]\s*\{ opacity: 1; \}/);
  assert.doesNotMatch(block, /focus/);
  assert.doesNotMatch(block, /\.item:hover/);
});
