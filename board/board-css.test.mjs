// docs/adr/2026-12-19-0545-the-boards-stylesheet-is-six-files-linked-in-one-order.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardSheets, linkedSheets } from './board-css.mjs';

test("every page links the board's own sheets right after the shared colours, in one order, since a later rule wins a tie", () => {
  // The prototype pages take app.html's list (prototype-kit.test.mjs).
  for (const page of ['./public/app.html', './public/log.html', './visual-shell.html']) {
    const [colours, ...sheets] = linkedSheets(fs.readFileSync(new URL(page, import.meta.url), 'utf8'));
    assert.equal(colours, path.basename('../shared/colors.css'), page);
    assert.deepEqual(sheets.slice(0, boardSheets.length), boardSheets, page);
  }
});

test('style.css, which a page made before the split links, imports the same sheets in that order and holds no rule', () => {
  const css = fs.readFileSync(new URL('./public/style.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '').trim();
  assert.deepEqual(css.split('\n'), boardSheets.map((f) => `@import url("${f}");`));
});
