import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./public/style.css', import.meta.url), 'utf8');

test('the main bar has no top margin and keeps the lanes\' 14px gap below', () => {
  const rule = css.match(/^\.tb-main \{([^}]*)\}/m)[1];
  assert.match(rule, /margin: 0 0 14px;/);
  assert.doesNotMatch(rule, /margin-top/);
});
