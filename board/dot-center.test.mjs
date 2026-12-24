// [A dot sits on the middle of its line's small letters](../docs/adr/2026-12-24-1236-a-dot-sits-on-the-middle-of-its-lines-small-letters.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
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

// Each surface a dot shows on, drawn by the page's own helper where one draws it, else in that helper's markup.
const SURFACES = {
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
};
// The shared rule alone, at two text sizes.
const SIZES = Object.fromEntries([12, 20].map((px) => [`an icon alone at ${px}px`, `<p style="font-size:${px}px">${dot('pulse')}waiting</p><p style="font-size:${px}px"><span class="mark">${dot('dot')}</span>agent</p>`]));

// For each dot: how far its middle is under (+) or over (-) the middle of the small letters after it, in px.
const PROBE = `const out = {}; const g = document.createElement('canvas').getContext('2d');
for (const box of document.querySelectorAll('[data-case]')) {
  out[box.dataset.case] = [...box.querySelectorAll('.it-pulse, .it-dot')].map((d) => {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    walk.currentNode = d;
    let t; while ((t = walk.nextNode()) && !/\\p{L}/u.test(t.data));
    const s = getComputedStyle(t.parentElement); g.font = s.fontStyle + ' ' + s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
    const range = document.createRange(); range.setStart(t, t.data.search(/\\p{L}/u)); range.setEnd(t, t.data.length);
    const x = g.measureText('x'); const baseline = range.getClientRects()[0].top + x.fontBoundingBoxAscent;
    const r = d.getBoundingClientRect();
    return Math.round((r.top + r.height / 2 - (baseline - x.actualBoundingBoxAscent / 2)) * 100) / 100;
  });
}
const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(out); document.body.append(probe);`;

async function measure(cases, width, scale) {
  const file = path.join(tempDir('dot-center-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${CSS.map((c) => `<style>${c}</style>`).join('')}</head><body>
${Object.entries(cases).map(([name, html]) => `<div data-case="${name}">${html}</div>`).join('\n')}<script>${PROBE}</script></body></html>`);
  return chrome.probe(`file://${file}`, width, scale);
}

for (const width of [390, 1280]) {
  for (const scale of [1, 2, 3]) {
    test(`at ${width}px and ${scale}x, every dot's middle is its letters' middle within half a pixel`, { skip: !chromeInstalled }, async () => {
      const got = await measure({ ...SIZES, ...SURFACES }, width, scale);
      for (const name of Object.keys({ ...SIZES, ...SURFACES })) assert.ok(got[name].length, `${name} draws no dot`);
      const off = Object.entries(got).filter(([, ds]) => ds.some((d) => Math.abs(d) > 0.5));
      assert.deepEqual(off, [], JSON.stringify(got));
    });
  }
}
