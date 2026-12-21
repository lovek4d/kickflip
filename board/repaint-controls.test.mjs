// docs/adr/2026-12-21-1535-a-repaint-never-turns-one-control-into-another.md
// ui.js setHTML in headless Chrome, driven by real clicks: a tap that repaints its own container leaves the tapped
// control as it was for every later listener, and a repaint keeps the controls and the fields around a changed one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));

const fixture = (script) => `<!doctype html><html><head><link rel="stylesheet" href="${pub}style.css"></head><body class="view-board"><div id="box"></div>
${['ui-icon-text.js', 'ui.js'].map((f) => `<script src="${pub}${f}"></script>`).join('')}
<script>{
  const { setHTML, clamped } = BoardUI;
  const box = document.querySelector('#box');
  const $ = (sel) => box.querySelector(sel);
  const button = (attrs, words = 'Row') => '<button type="button" ' + attrs + '><span>' + words + '</span></button>';
  const out = (() => { ${script} })();
  const pre = document.createElement('pre'); pre.id = 'probe'; pre.textContent = JSON.stringify(out); document.body.append(pre);
}</script></body></html>`;

const probe = (script) => {
  const file = path.join(tempDir('repaint-'), 'page.html');
  fs.writeFileSync(file, fixture(script));
  return chrome.probe(`file://${file}`, 390);
};
const inChrome = (name, script, check) => test(name, { skip: !chromeInstalled }, async () => check(await probe(script)));

inChrome('a tap that repaints its own container reads as the tapped control to every later listener, whether its attribute or only its value changed', `
  const heard = [];
  const names = (t) => ['back', 'waits', 'row'].filter((n) => t.closest('[data-' + n + ']')).map((n) => n + ':' + t.closest('[data-' + n + ']').getAttribute('data-' + n));
  let next;
  box.addEventListener('click', () => setHTML(box, next));
  box.addEventListener('click', (ev) => heard.push(names(ev.target)));
  setHTML(box, button('data-back') + button('data-row="a"'));
  next = button('data-waits') + button('data-row="a"');
  $('[data-back] span').click();
  next = button('data-waits') + button('data-row="b"');
  $('[data-row] span').click();
  return { heard, shown: [...box.children].map(names) };
`, (r) => {
  assert.deepEqual(r.heard, [['back:'], ['row:a']]);
  assert.deepEqual(r.shown, [['waits:'], ['row:b']], 'the page shows the last repaint');
});

inChrome('a row added, dropped or changed leaves every other row the same element, with its focus', `
  const rows = (...ids) => ids.map((id) => button('data-row="' + id + '"', id)).join(' ');
  const row = (id) => $('[data-row="' + id + '"]');
  setHTML(box, rows('a', 'b', 'c'));
  const [b, c] = [row('b'), row('c')];
  c.focus();
  const same = [];
  for (const ids of [['b', 'c'], ['x', 'b', 'c'], ['y', 'b', 'c'], ['b', 'y', 'c'], ['c', 'b']]) {
    const html = rows(...ids);
    setHTML(box, html);
    same.push([row('b') === b, row('c') === c, document.activeElement === c, box.innerHTML === html]);
  }
  return same;
`, (same) => assert.deepEqual(same, Array(5).fill([true, true, true, true])));

inChrome('a control that changes beside a field leaves the field its text and focus', `
  const form = (state) => '<div>' + button('data-pick="' + state + '"') + '<textarea></textarea></div>';
  setHTML(box, form('on'));
  const field = $('textarea');
  field.value = 'typed';
  field.focus();
  const pick = $('[data-pick]');
  setHTML(box, form('off'));
  return { field: $('textarea') === field, text: $('textarea').value, focus: document.activeElement === field, pick: $('[data-pick]') === pick };
`, (r) => assert.deepEqual(r, { field: true, text: 'typed', focus: true, pick: false }));

inChrome('an element with a key stays while its other data attributes change', `
  setHTML(box, '<div data-new="1"><p>sent</p></div>');
  const entry = $('[data-new]');
  setHTML(box, '<div data-new="1" data-key="w/T1"><p>filed</p></div>');
  return { same: $('[data-new]') === entry, key: entry.dataset.key };
`, (r) => assert.deepEqual(r, { same: true, key: 'w/T1' }));

inChrome('a clamp that overflows stays the same element through a repaint', `
  const lines = Array.from({ length: 30 }, (_, i) => 'line ' + i).join('<br>');
  setHTML(box, '<i>1</i>' + clamped(lines, 4));
  const clamp = $('.clamp');
  setHTML(box, '<i>2</i>' + clamped(lines, 4));
  return { same: $('.clamp') === clamp, more: getComputedStyle($('.clamp-toggle')).display };
`, (r) => assert.deepEqual(r, { same: true, more: 'block' }));
