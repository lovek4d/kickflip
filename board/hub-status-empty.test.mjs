// The hub page's empty status holds a screen's height until its rows draw, so the settings below never show at the top
// and then drop (and a close of a board lands on a page taller than the screen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('an empty .hub-status is at least one screen tall', () => {
  const css = fs.readFileSync(new URL('./public/hub.css', import.meta.url), 'utf8');
  assert.match(css, /\.hub-view \.hub-status:empty\s*\{[^}]*min-height:\s*100dvh;/);
});
