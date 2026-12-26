// [A task's live status says what each agent is doing in one phrase](../docs/adr/2026-12-26-0830-a-tasks-live-status-says-what-each-agent-is-doing-in-one-phrase.md)
// thinking… is blue wherever it shows, whatever colour the line around it takes: a task's line in each lane, a message
// and a kept line in its thread, and its board's row in the sidebar. Headless Chrome, the board's own styles.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { footerOf } from './domain.mjs';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SINCE = new Date(Date.now() - 5 * 60_000).toISOString();

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-sheet.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-header.js', 'ui-threads.js', 'ui-questions.js', 'ui-markdown.js', 'ui-page-header.js', 'ui-snapshot.js', 'ui-sidebar.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
const ui = context.BoardUI;

const card = (lane) => {
  const it = { key: 'w/A1', id: 'A1', kind: 'work', ref: 'A1', title: 'One', lane, prs: [], blockedBy: [], waits: [{ kind: 'reply', since: SINCE }], working: true, workingSince: SINCE, laneSince: SINCE };
  return `<details class="item" open><summary class="work"><div class="title-wrap">${ui.workLines({ footer: footerOf(it), ...it })}</div></summary></details>`;
};
const message = (line) => ui.threadMessages([{ ts: SINCE, who: 'love', text: 'Hello', files: [], ...line }]);
const siteRow = ui.sidebar({ sites: [{ route: 'a', title: 'A', board: true, icon: '', sub: { status: { shape: 'pulse', colour: 'blue', word: 'thinking', since: SINCE }, stale: false, chips: null } }] }, { now: Date.now() });

const body = [
  ...['todo', 'progress', 'review', 'done'].map((lane) => `<div data-case="a task in ${lane}">${card(lane)}</div>`),
  `<div data-case="a message being read">${message({ kind: 'item-message', eventId: 'e1', reply: null, state: 'working', since: SINCE })}</div>`,
  `<div data-case="a kept line">${message({ who: 'claude', keptAt: SINCE })}</div>`,
  `<div data-case="a board's row" class="sidebar">${siteRow}</div>`,
].join('');
const styles = ['../../shared/colors.css', 'base.css', 'cards.css', 'threads.css', 'sheets.css', 'sidebar.css'].map((f) => `<link rel="stylesheet" href="${pathToFileURL(path.resolve(pub, f)).href}">`).join('');

// Runs in the page: each case's thinking words' colour, and the board's blues.
function colours() {
  const probe = document.body.appendChild(document.createElement('i'));
  const of = (name) => { probe.style.color = `var(--${name})`; return getComputedStyle(probe).color; };
  const blues = [of('accent'), of('color-info')];
  probe.remove();
  return { blues, cases: [...document.querySelectorAll('[data-case]')].map((el) => {
    const said = [...el.querySelectorAll('.thinking, .it-blue')];
    return [el.getAttribute('data-case'), said.map((s) => [s.textContent, getComputedStyle(s).color])];
  }) };
}

/** @type {string} */
let url = '';
before(() => {
  const file = path.join(tempDir('thinking-'), 'page.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8">${styles}</head><body>${body}</body></html>`);
  url = pathToFileURL(file).href;
});

for (const scheme of ['light', 'dark']) {
  test(`thinking… is blue on a task in each lane, in a thread and in the sidebar, ${scheme}`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    try {
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.enable');
      await tab.cdp('Page.navigate', { url });
      await loaded;
      const { result } = await tab.cdp('Runtime.evaluate', { expression: `(${colours})()`, returnByValue: true });
      const { blues, cases } = result.value;
      assert.equal(cases.length, 7);
      for (const [name, said] of cases) {
        assert.equal(said.length, 1, `${name} says thinking once`);
        assert.match(said[0][0], /thinking/, name);
        assert.ok(blues.includes(said[0][1]), `${name} is ${said[0][1]}, not blue ${blues.join(' or ')}`);
      }
    } finally { await tab.close(); }
  });
}
