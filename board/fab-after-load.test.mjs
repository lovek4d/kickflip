// The + button stays hidden under the loading screen and shows once the board's first paint lifts it (app.js lift).
import test from 'node:test';
import assert from 'node:assert/strict';
import { boardCss as css } from './board-css.mjs';

test('the + button is hidden while the board view carries the loading class', () => {
  assert.match(css, /\.view-board\.loading \.fab\s*\{\s*display:\s*none;?\s*\}/);
});
