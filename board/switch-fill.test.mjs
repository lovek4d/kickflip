// Every segmented switch has one equal column per choice, so its buttons fill it however many there are, and a stepper
// keeps its own columns. Drawn by the board's own cards and styles, at a phone's width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { boardCss } from './board-css.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
const context = vm.createContext({ Date, URL, location: { hostname: 'mac.ts.net' }, navigator: { onLine: true }, localStorage: { getItem: () => null }, setTimeout, clearTimeout });
for (const name of ['ui-icon-text', 'ui-requests', 'ui', 'ui-enums', 'ui-progress-bar', 'ui-sidebar', 'ui-hub']) vm.runInContext(read(`./public/${name}.js`), context);
const hub = context.HubUI;

const choices = (...labels) => labels.map((label, i) => ({ value: label, label, on: !i }));
const codex = (usable, ...labels) => hub.usageCard(null, { usable, share: 'on', choices: choices(...labels), description: 'Words.' });
const row = (name, label, ...labels) => ({ name, label, description: 'Words.', choices: choices(...labels) });
const inHub = (html) => `<div class="hub-view"><main>${html}</main></div>`;

// [the switch, its markup]
const SWITCHES = [
  ['Codex, usable', inHub(codex(true, 'Off', 'On'))],
  ['Codex, not usable', inHub(codex(false, 'Off', 'On'))],
  ['a setting of four choices', inHub(codex(true, 'One', 'Two', 'Three', 'Four'))],
  ["Priority's", inHub(hub.priorityCard({ builders: row('a', 'Builders', 'Off', 'On'), testSuites: row('b', 'Tests', 'Low', 'Normal', 'High') }))],
  ["New's Board or Course", '<div id="newBoardSheet"><div class="segments nb-kind"><button type="button">Board</button><button type="button">Course</button></div></div>'],
  ["Board settings' Merging", '<div class="view-settings"><div class="tk-seg landing-seg"><button type="button">Draft PR</button><button type="button">Ready PR</button><button type="button">Merge</button></div></div>'],
];

const chrome = sharedChrome();
// Read outside the page's template string, where the selection of affected tests sees each path.
const styles = [read('../shared/colors.css'), boardCss, read('./public/hub.css'), read('./public/sidebar.css')].join('');
const drawn = async (body, script) => {
  const file = path.join(tempDir('switch-fill-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style></head><body>
${body}
<script>{ const report = (value) => { const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(value); document.body.append(probe); };
${script} }</script></body></html>`);
  return chrome.probe(`file://${file}`, 390);
};

test('a switch has one equal column per choice, filling it', { skip: !chromeInstalled }, async () => {
  const got = await drawn(SWITCHES.map(([, html]) => `<section class="place">${html}</section>`).join('\n'), `
    report([...document.querySelectorAll('.place')].map((place) => [...place.querySelectorAll('.segments:not(.ub-step), .tk-seg')].map((el) => {
      const style = getComputedStyle(el), box = el.getBoundingClientRect(), buttons = [...el.children].map((b) => b.getBoundingClientRect());
      const inset = (side) => parseFloat(style['padding' + side]) + parseFloat(style['border' + side + 'Width']);
      return {
        before: Math.round(buttons[0].left - box.left - inset('Left')),
        after: Math.round(box.right - inset('Right') - buttons.at(-1).right),
        widths: [...new Set(buttons.map((b) => Math.round(b.width)))].length,
        rows: [...new Set(buttons.map((b) => Math.round(b.top)))].length,
      };
    })));`);
  SWITCHES.forEach(([name], i) => {
    assert.ok(got[i].length, `${name} is drawn`);
    for (const fit of got[i]) assert.deepEqual(fit, { before: 0, after: 0, widths: 1, rows: 1 }, name);
  });
});

test('a stepper keeps its own columns', { skip: !chromeInstalled }, async () => {
  const card = hub.capacityCard({ tasksInProgress: 4, resumeUpTo: 500, splitPRsOver: 20_000 });
  const got = await drawn(inHub(card), `
    report([...document.querySelectorAll('.ub-step')].map((el) => [...el.children].filter((c) => c.checkVisibility()).map((c) => Math.round(c.getBoundingClientRect().width))));`);
  assert.deepEqual(got, [[44, 62, 44], [44, 62, 44], [44, 62, 44]]);
});
