// Dots and drawn icons alike: [Every icon before words sits on the middle of its line's small letters](../docs/adr/2026-12-30-1925-every-icon-before-words-sits-on-the-middle-of-its-lines-small-letters.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-header.js', 'ui-threads.js', 'ui-markdown.js', 'ui-card-links.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const chrome = sharedChrome();
const read = (rel) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const CSS = [read('../shared/colors.css'), ...['base', 'cards', 'threads', 'sheets', 'hub', 'sidebar'].map((n) => read(`./public/${n}.css`))];

const dot = (shape, colour = 'current', words = '') => ui.iconText(shape, colour, words);
const since = new Date(Date.now() - 3 * 60000).toISOString();
const card = (more) => ui.workLines({ id: 'A1', key: 'w/A1', title: 'Fix it', lane: 'progress', laneSince: since, footer: [], waits: [{ kind: 'calls', since, picked: null, next: 'x' }], ...more });
const mine = (state) => ({ ts: since, who: 'love', via: 'site', kind: 'item-message', text: 'Fix it', eventId: 'e1', reply: null, state });
const agentLine = { ts: since, who: 'claude', kind: 'agent', text: 'Grill planner started', state: null };
const status = { ts: since, who: 'claude', kind: 'status', text: 'Reading the notes', state: null };
const checking = ui.blockHits({ key: 'w/A1' }, [], '#12', () => null).hits;

const staged = { ts: since, who: 'claude', kind: 'hub', mark: 'Marked as staged', text: 'Marked as staged', state: null };
const folded = { ts: since, who: 'claude', kind: 'calls', text: 'Judgment calls', calls: ['One call'], state: null };

// Each surface an icon before words shows on, drawn by the page's own helper where one draws it, else in that helper's
// markup.
const SURFACES = {
  'a staging line': `<div class="thread">${ui.threadMessages([staged])}</div>`,
  'a fold’s summary': `<div class="thread"><details class="msg calls status-line"><summary>${ui.statusMark('status lines')}3 status lines</summary></details></div>`,
  'a task line waiting': card({}),
  'a task line waking up': card({ waking: true }),
  'a message footer': `<div class="thread">${ui.threadMessages([mine('starting')])}</div>`,
  'a thread status line': `<div class="thread">${ui.threadMessages([status])}</div>`,
  'an agent line': `<div class="thread">${ui.threadMessages([agentLine])}</div>`,
  'a New entry': ui.newStrip(ui.newEntries({ items: [], merges: [], boardAsks: [{ id: 'q1', sent: since, text: 'Why?', from: { words: '/other', link: '/other/' }, state: 'starting' }] }, {})),
  'a sidebar row': `<aside class="sidebar" style="position:static;transform:none;visibility:visible"><span class="sb-row"><span><span class="sb-status">${ui.counted('it it-orange', 'Working', since, dot('pulse'))}</span></span></span></aside>`,
  'the sidebar’s Hub row': `<aside class="sidebar" style="position:static;transform:none;visibility:visible"><span class="sb-status"><button type="button" class="sb-load">${dot('dot', 'green', 'Listening')}</button><span>idle</span></span></aside>`,
  'a connections sheet row': `<div class="sheet"><ul class="hub-links"><li>${dot('dot', 'green')}<span><strong>Slack</strong><span class="sub">Connected</span></span></li></ul></div>`,
  'a sheet’s step': `<div class="sheet"><ul class="hub-links"><li>${dot('dot', 'orange', 'Waiting on it')}</li></ul></div>`,
  'the join sheet': `<div class="sheet join-sheet"><p class="join-state">${dot('dot', 'green', 'Listening')}</p></div>`,
  'the New board sheet': `<div id="newBoardSheet"><p class="nb-line">${dot('dot', 'orange')}<span>Checking the hub can reach it</span></p></div>`,
  'the New board sheet’s spinner': `<div id="newBoardSheet"><p class="nb-line">${dot('spinner', 'orange')}<span>Checking the hub can reach it</span></p></div>`,
  'the Add menu’s checking row': `<div class="grid"><div class="add-hits">${checking.map((h) => `<button type="button" class="add-hit" disabled>${h.html}</button>`).join('')}</div></div>`,
};
// The shared rule alone, at two text sizes: every shape the helper draws, so a new kind of line is here with no entry
// of its own, in a thread line's mark, alone before its words and holding them.
const SIZES = Object.fromEntries([12, 20].flatMap((px) => [
  [`an icon alone at ${px}px`, `<p style="font-size:${px}px">${dot('pulse')}waiting</p><p style="font-size:${px}px"><span class="mark">${dot('dot')}</span>agent</p>`],
  ...ui.ICON_SHAPES.map((shape) => [`${shape} at ${px}px`,
    `<p style="font-size:${px}px"><span class="mark">${dot(shape)}</span>marked</p><p style="font-size:${px}px">${dot(shape)}alone</p><p style="font-size:${px}px">${dot(shape, 'grey', 'worded')}</p>`]),
]));
// A button whose only child is an icon has no words to stand beside, and keeps the icon's own size.
const ALONE = `<div class="ask-actions"><button type="button" class="ghost icon card-bump">${dot('arrow-to-bar')}</button></div>`;
// Hand-written icons before words: an even height, so their edges fall on whole pixels.
const DRAWN_BY_HAND = [ui.githubLine({ at: since }), ui.remoteLine({ name: 'host/repo' }), ui.joinSheet({ command: 'claude attach x', running: true }, 'awake')];

// For each icon: how far its middle is above the baseline of the words after it, and how far the rule puts it there:
// half the height of the small letters, rounded up to a whole pixel. A drawn icon's middle is its drawing's.
const PROBE = `const out = {};
for (const box of document.querySelectorAll('[data-case]')) {
  const dots = [...box.querySelectorAll('.it-i')];
  const marks = dots.map((d) => {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    walk.currentNode = d;
    let t; while ((t = walk.nextNode()) && !/\\p{L}/u.test(t.data));
    const words = document.createElement('span'); const mark = document.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    t.replaceWith(words); words.append(mark, t);
    return mark;
  });
  out[box.dataset.case] = dots.map((d, i) => {
    const r = (d.querySelector('svg') || d).getBoundingClientRect();
    const up = marks[i].getBoundingClientRect().bottom - (r.top + r.height / 2);
    const ex = document.createElement('i'); ex.style.cssText = 'position:absolute;width:0;height:1ex'; d.append(ex);
    const rule = Math.ceil(ex.getBoundingClientRect().height / 2 - .02); ex.remove();
    return { up: Math.round(up * 100) / 100, rule };
  });
}
const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(out); document.body.append(probe);`;

function page(body) {
  const file = path.join(tempDir('dot-center-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${CSS.map((c) => `<style>${c}</style>`).join('')}</head><body>${body}</body></html>`);
  return `file://${file}`;
}

for (const width of [390, 1280]) {
  for (const scale of [1, 2, 3]) {
    test(`at ${width}px and ${scale}x, every icon's middle is a whole pixel up, at its small letters' middle rounded up`, { skip: !chromeInstalled }, async () => {
      const cases = { ...SIZES, ...SURFACES };
      const got = await chrome.probe(page(`${Object.entries(cases).map(([name, html]) => `<div data-case="${name}">${html}</div>`).join('\n')}<script>${PROBE}</script>`), width, scale);
      for (const name of Object.keys(cases)) assert.ok(got[name].length, `${name} draws no icon`);
      const off = Object.entries(got).filter(([, ds]) => ds.some(({ up, rule }) => Math.abs(up - rule) > 0.05));
      assert.deepEqual(off, [], JSON.stringify(off));
    });
  }
}

test('an icon keeps its width, one alone in its button its size, and a hand-drawn icon’s height is even', { skip: !chromeInstalled }, async () => {
  const got = await chrome.probe(page(`${ALONE}<div class="card-menu">${ui.cardMenu({ key: 'w/A1', lane: 'progress', bumpable: true })}</div><div id="hand">${DRAWN_BY_HAND.join('')}</div><script>
const probe = document.createElement('pre'); probe.id = 'probe';
probe.textContent = JSON.stringify({ alone: document.querySelector('.ask-actions .icon').getBoundingClientRect().height, narrow: [...document.querySelectorAll('.it-i > svg')].filter((s) => s.parentNode.getBoundingClientRect().width < s.getBoundingClientRect().width).length, menu: document.querySelectorAll('.card-menu .it-i > svg').length, hand: [...document.querySelectorAll('#hand svg')].map((s) => +s.getAttribute('height')).filter(Boolean) });
document.body.append(probe);</script>`), 1280);
  // The arrow's own 18px, and the button's 6px padding and 1px border each side.
  assert.equal(got.alone, 32);
  // A menu's drawings are 16px, past the helper's own 12px.
  assert.ok(got.menu, 'the card menu draws no icon');
  assert.equal(got.narrow, 0);
  assert.ok(got.hand.length >= 3, `${got.hand}`);
  assert.deepEqual(got.hand.filter((h) => h % 2), []);
});

// What is painted: the browser snaps an icon and its words to pixels separately, so the same line is drawn at offsets
// 0.1px apart, the icon's box red and the words blue, and each icon's middle is read back from a screenshot's pixels
// against the bottom of the letters.
const OFFSETS = Array.from({ length: 10 }, (_, k) => k / 10);
const SHAPES = {
  'a dot in a line of text': `${dot('dot')}xxxx`,
  'a thread mark': `<span class="mark">${dot('dot')}</span>xxxx`,
  'a dot in a flex row': `<span class="it" style="font-weight:400">${dot('dot')}<span class="it-w">xxxx</span></span>`,
  'a spinner': `${dot('spinner')}xxxx`,
  'a thread mark’s drawing': `<span class="mark">${dot('code')}</span>xxxx`,
  'a drawing in a line of text': `${dot('flag')}xxxx`,
  'a drawing in a flex row': `<span class="it" style="font-weight:400">${dot('flag')}<span class="it-w">xxxx</span></span>`,
};
const TEXT_SIZES = [11, 12, 13, 14, 20];
const CELL = { width: 100, height: 36 };
const CELLS = TEXT_SIZES.flatMap((px) => Object.entries(SHAPES).flatMap(([shape, html]) => OFFSETS.map((offset, column) => ({ px, shape, html, offset, column }))))
  .map((c, i) => ({ ...c, row: Math.floor(i / OFFSETS.length) }));

// Run in the page on the screenshot: in each cell, the red pixels' middle and the blue pixels' bottom.
const painted = async (png, cells, cell, scale) => {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  return cells.map(({ column, row }) => {
    const w = cell.width * scale; const h = cell.height * scale;
    const { data } = g.getImageData(column * w, row * h, w, h);
    let sum = 0; let at = 0; let bottom = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, green, b] = data.subarray((y * w + x) * 4);
        const red = r - green; const blue = b - green;
        if (red > 0 && b - green < 8) { sum += red; at += red * (y + .5); }
        if (blue > 128 && r - green < 8) bottom = y + 1;
      }
    }
    return { up: (bottom - at / sum) / scale };
  });
};

for (const scale of [1, 2]) {
  test(`at ${scale}x, an icon is painted the same whole pixels above its words wherever its line falls`, { skip: !chromeInstalled }, async () => {
    const size = { width: CELL.width * OFFSETS.length, height: CELL.height * (CELLS.at(-1).row + 1) };
    // A drawing's box is painted whole, its strokes hidden, so each icon's middle is its box's.
    const url = page(`<style>body{background:#fff;margin:0}.probe{position:absolute;white-space:nowrap;color:#00f;line-height:1.5}.probe .it-i{--it:#f00}.probe svg{background:#f00}.probe svg *{visibility:hidden}</style>
${CELLS.map((c) => `<div class="probe" style="left:${c.column * CELL.width + 10}px;top:${c.row * CELL.height + 6 + c.offset}px;font-size:${c.px}px">${c.html}</div>`).join('')}
<i id="ex" style="position:absolute;visibility:hidden;width:0;height:1ex"></i>`);
    const tab = await openTab(chrome.port);
    try {
      const run = async (expression) => (await tab.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
      await tab.cdp('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: scale, mobile: false });
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await tab.cdp('Page.navigate', { url });
      await run(`new Promise((done) => document.readyState === 'complete' ? done() : addEventListener('load', () => done()))`);
      const exes = await run(`Object.fromEntries(${JSON.stringify(TEXT_SIZES)}.map((px) => { const e = document.getElementById('ex'); e.style.fontSize = px + 'px'; return [px, e.getBoundingClientRect().height]; }))`);
      const { data } = await tab.cdp('Page.captureScreenshot', { format: 'png' });
      const got = await run(`(${painted})('${data}', ${JSON.stringify(CELLS.map(({ column, row }) => ({ column, row })))}, ${JSON.stringify(CELL)}, ${scale})`);
      const off = CELLS.flatMap(({ px, shape, offset }, i) => {
        const rule = Math.ceil(exes[px] / 2 - .02);
        return Math.abs(got[i].up - rule) > 0.25 ? [`${shape} at ${px}px, ${offset}px down: ${got[i].up}px up, not ${rule}`] : [];
      });
      assert.deepEqual(off, []);
    } finally { await tab.close(); }
  });
}
