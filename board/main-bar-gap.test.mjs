import test from 'node:test';
import assert from 'node:assert/strict';
import { boardCss as css } from './board-css.mjs';

test('the main bar has no top margin and keeps the lanes\' 14px gap below', () => {
  const rule = css.match(/^\.tb-main \{([^}]*)\}/m)[1];
  assert.match(rule, /margin: 0 0 14px;/);
  assert.doesNotMatch(rule, /margin-top/);
});
