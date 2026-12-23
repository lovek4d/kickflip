// An icon and the word after it have one 5px gap between them, from the icon helper's own CSS, whatever the line around
// them is laid out as: the helper's own word (inside .it), a working dot or still dot with the word after it as a sibling,
// and a mark (.mark > .it) with none of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { boardCss } from './board-css.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(pub, 'ui-icon-text.js'), 'utf8'), context);
const { iconText, ICON_COLOURS } = context.BoardUI;

const css = fs.readFileSync(path.join(pub, 'sidebar.css'), 'utf8');
test('the helper owns the gap: 5px inside, 5px after an icon alone, and no per-place stand-in', () => {
  assert.match(css, /\.it \{[^}]*gap: 5px;/);
  assert.match(css, /\.it:where\(:not\(:has\(\.it-w\)\)\) \{ margin-right: 5px; \}/);
  assert.doesNotMatch(css, /\.it-current \{[^}]*gap: 0/);
  assert.doesNotMatch(boardCss, /\.it-(pulse|dot)\.it-current \{[^}]*margin-right/);
});

// A spinner beside words is the helper's own (ui-icon-text.js), so none can miss the space: no page file writes one by
// hand, but the one beside a toggle, which has no words, and ui.js waitOn's beside a toggle or field.
test('no page file writes a spinner’s markup by hand', () => {
  for (const file of fs.readdirSync(pub).filter((f) => /\.(js|html)$/.test(f) && f !== 'ui-icon-text.js')) {
    const source = fs.readFileSync(path.join(pub, file), 'utf8');
    const byHand = [...source.matchAll(/class="([^"]*)"/g)].map((m) => m[1])
      .filter((c) => c !== 'try-spin toggle-spin' && c.split(' ').some((n) => /^(spin|spinner|[\w-]+-spin)$/.test(n)));
    assert.deepEqual(byHand, [], file);
  }
});

// The badges that count their time, as the page draws them, and the other places a spinner sits before words.
const page = vm.createContext({ location: { hostname: 'mac.ts.net' } });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), page);
const ui = page.BoardUI;
const since = new Date(Date.now() - 360000).toISOString();
const serving = { key: 'w/T-1', lane: 'review', kind: 'work', try: { kind: 'web', state: 'running', since } };
const spinner = (colour = 'current') => iconText('spinner', colour, '');
// [name, markup, the px from the spinner to the first letter]
const SPINNERS = [
  ['a spinner alone, then a word', `${spinner()}word`, 5],
  ["Main's Updating badge", ui.mainBar({ kind: 'web', slug: 'o/r', branch: 'main', sha: 'abc1234', at: since, state: 'running', since }), 5],
  ['a Serving badge', ui.installChip(serving), 5],
  ['a Serving button', ui.installButton(serving), 5],
  // The mark is an 18px box with the spinner centred in it, and its own 5px after.
  ["a thread line's sending mark", `<span class="mark">${spinner()}</span>sending`, 9],
  ['the Linear key check', `<span>${spinner()}Checking</span>`, 5],
  ['a sign-in wait', `<div class="hub-view"><p class="login-wait">${spinner('orange')}<span>Opening</span></p></div>`, 10],
  ['the New board check', `<div id="newBoardSheet"><p class="nb-line">${spinner('orange')}<span>Checking</span></p></div>`, 8],
  ['a link being checked', `<div class="grid"><div class="add-hits"><button type="button" class="add-hit">${spinner()}<span class="add-name">Checking</span></button></div></div>`, 8],
];
const styles = `<link rel="stylesheet" href="${pub}colors.css"><style>${boardCss}</style><link rel="stylesheet" href="${pub}hub.css"><link rel="stylesheet" href="${pub}sidebar.css">`;
const SPINNER_FIXTURE = `<!doctype html><html><head>${styles}</head><body>
${SPINNERS.map(([, html], i) => `<div id="s${i}">${html}</div>`).join('\n')}
<script>{
  const out = {};
  for (const [i, el] of [...document.querySelectorAll('body > div')].entries()) {
    const icon = el.querySelector('.it-spinner');
    const box = icon.getBoundingClientRect();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    walk.currentNode = icon;
    let node; while ((node = walk.nextNode()) && !node.textContent.trim());
    const range = document.createRange(); range.setStart(node, node.textContent.search(/\\S/)); range.setEnd(node, node.textContent.search(/\\S/) + 1);
    out['s' + i] = { gap: range.getBoundingClientRect().left - box.right, width: box.width };
  }
  const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(out); document.body.append(probe);
}</script></body></html>`;

test('every spinner before words has a space after it, and never a doubled one', { skip: !chromeInstalled }, async () => {
  const file = path.join(tempDir('spinner-gap-'), 'page.html');
  fs.writeFileSync(file, SPINNER_FIXTURE);
  const got = await chrome.probe(`file://${file}`, 900);
  SPINNERS.forEach(([name, , gap], i) => {
    assert.ok(got[`s${i}`].width > 0, `${name}: the spinner draws`);
    assert.ok(Math.abs(got[`s${i}`].gap - gap) < 0.6, `${name}: ${got[`s${i}`].gap}px`);
  });
});

// One line per way the board lays a dot and its word out: the line is plain inline, so only the helper's CSS can make the gap.
const CASES = [
  ...['dot', 'pulse'].flatMap((shape) => ICON_COLOURS.map((c) => [`${shape} ${c} with its word inside`, iconText(shape, c, 'word')])),
  ...['dot', 'pulse'].flatMap((shape) => ['current', ...ICON_COLOURS].map((c) => [`${shape} ${c} alone, then a word`, `${iconText(shape, c, '')}word`])),
];
const FIXTURE = `<!doctype html><html><head><link rel="stylesheet" href="${pub}colors.css"><link rel="stylesheet" href="${pub}sidebar.css"><link rel="stylesheet" href="${pub}style.css"></head><body>
${CASES.map(([, html], i) => `<div class="line" id="c${i}">${html}</div>`).join('\n')}
<div id="m"><span class="mark" aria-hidden="true">${iconText('dot', 'current', '')}</span>word</div>
<script>{
  const out = {};
  for (const el of document.querySelectorAll('.line')) {
    const icon = el.querySelector('.it-i').getBoundingClientRect();
    const inner = el.querySelector('.it-w');
    const range = document.createRange();
    const text = inner ? inner.getBoundingClientRect() : (range.selectNodeContents(el.lastChild), range.getBoundingClientRect());
    out[el.id] = text.left - icon.right;
  }
  const mark = document.querySelector('.mark').getBoundingClientRect();
  const r = document.createRange(); r.selectNodeContents(document.getElementById('m').lastChild);
  out.mark = r.getBoundingClientRect().left - mark.right;
  const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(out); document.body.append(probe);
}</script></body></html>`;

test('every dot the helper draws sits 5px from its word, and a mark keeps its own 5px', { skip: !chromeInstalled }, async () => {
  const file = path.join(tempDir('icon-gap-'), 'page.html');
  fs.writeFileSync(file, FIXTURE);
  const got = await chrome.probe(`file://${file}`, 600);
  CASES.forEach(([name], i) => assert.ok(Math.abs(got[`c${i}`] - 5) < 0.5, `${name}: ${got[`c${i}`]}px`));
  assert.ok(Math.abs(got.mark - 5) < 0.5, `mark: ${got.mark}px`);
});
