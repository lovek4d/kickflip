// [A task's live status says what each agent is doing in one phrase](../docs/adr/2026-12-26-0830-a-tasks-live-status-says-what-each-agent-is-doing-in-one-phrase.md)
// thinking… is blue wherever it shows, whatever colour the line around it takes: a task's line in each lane, a message
// and a kept line in its thread, and its board's row in the sidebar. briefing takes its agent's colour, the one its
// working line has, dot and words, in the live status and the thread: blue for a grill, prototype or reader, orange for
// a builder. Headless Chrome, the board's own styles.
// [A status word is regular, and bold only for a fault or an ageing wait](../docs/adr/2027-01-01-1755-a-status-word-is-regular-and-bold-only-for-a-fault.md)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBoard, footerOf } from './domain.mjs';
import { BRIEF_KINDS } from './agent-kinds.mjs';
import { openTab } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const SINCE = new Date(Date.now() - 5 * 60_000).toISOString();

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-sheet.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-header.js', 'ui-waits.js', 'ui-threads.js','ui-questions.js', 'ui-markdown.js', 'ui-page-header.js', 'ui-snapshot.js', 'ui-sidebar.js']) vm.runInContext(fs.readFileSync(path.join(pub, file), 'utf8'), context);
const ui = context.BoardUI;

const card = (lane, more = {}) => {
  const it = { key: 'w/A1', id: 'A1', kind: 'work', ref: 'A1', title: 'One', lane, prs: [], blockedBy: [], waits: [{ kind: 'reply', since: SINCE }], working: true, workingSince: SINCE, laneSince: SINCE, ...more };
  return `<details class="item" open><summary class="work"><div class="title-wrap">${ui.workLines({ footer: footerOf(it), ...it })}</div></summary></details>`;
};
const message = (line) => ui.threadMessages([{ ts: SINCE, who: 'love', text: 'Hello', files: [], ...line }]);
const siteRow = ui.sidebar({ sites: [{ route: 'a', title: 'A', board: true, icon: '', sub: { status: { shape: 'pulse', colour: 'blue', word: 'thinking', since: SINCE }, stale: false, chips: null } }] }, { now: Date.now() });

// Each kind's card and thread while its brief is written and while its agent works, drawn from what a board stores.
const TOPIC = { key: 'w/A1', since: SINCE };
const drawn = ({ item = {}, agents = {}, topic = undefined }) => {
  const board = buildBoard({ now: Date.now(), owner: {}, events: [], delivered: {}, threads: {}, topic,
    files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: SINCE, lane: 'todo', phase: 'discussing', ...item }] } }] });
  return `<div data-place="live"><details class="item" open><summary class="work"><div class="title-wrap">${ui.workLines(board.items[0])}</div></summary></details></div>`
    + `<div data-place="thread">${ui.threadMessages(board.threadViews['w/A1'], ui.linkContext(board.items, 'w/A1'))}</div>`;
};
const record = (kind, more = {}) => ({ kind, model: 'opus', started: SINCE, session: { id: 's', pid: 1, log: 'x.log', at: SINCE }, ...more });
const kinds = {
  ...Object.fromEntries(BRIEF_KINDS.map((kind) => [kind, {
    briefing: drawn({ item: { briefs: [{ kind, at: SINCE }] }, topic: TOPIC }),
    working: drawn({ agents: { [kind]: record(kind) } }),
  }])),
  builder: {
    briefing: drawn({ item: { phase: 'staging', staged_at: SINCE }, topic: TOPIC }),
    working: drawn({ item: { lane: 'progress', phase: 'reading' }, agents: { main: record('claude', { label: 'Builder' }) } }),
  },
};

// Each status word where it shows, with the weight it reads at: [the word, its weight, the HTML it is in].
const footer = (html) => `<div class="line6 sub card-alert">${html}</div>`;
const strip = (entry) => ui.newStrip([{ id: 'n', sent: SINCE, text: 'Hello', ...entry }]);
const ask = (state) => strip({ question: { from: { words: 'x' }, state, since: SINCE } });
const row = (colour, word) => `<div class="sidebar">${ui.sidebar({ sites: [{ route: 'a', title: 'A', board: true, icon: '', sub: { status: { shape: 'dot', colour, word }, stale: false, chips: null } }] }, { now: Date.now() })}</div>`;
const menu = (state) => ui.boardMenu(state);
const sheet = (state) => `<div class="join-sheet">${ui.joinSheet(null, state).state}</div>`;
const step = (tone) => ui.waitsList([{ key: 'w/A1', ref: 'A1', title: 'One', step: 'answer it', since: SINCE, tone }], []);
const WEIGHTS = [
  ['thinking', 400, footer(ui.outgoingWord({ state: 'working', since: SINCE }))],
  ['waiting', 400, footer(ui.outgoingWord({ state: 'waiting', since: SINCE }))],
  ['waking up', 400, footer(ui.outgoingWord({ state: 'starting', since: SINCE }))],
  ['paused', 400, footer(ui.PAUSED)],
  ['refused', 600, footer(ui.outgoingWord({ state: 'refused' }))],
  ['thinking', 400, ask('working')],
  ['waiting', 400, ask('waiting')],
  ['Trying', 400, strip({ routed: { id: 'n', text: 'Hello', at: SINCE, trying: true, to: { route: 'a' } } })],
  ['thinking', 400, message({ kind: 'item-message', eventId: 'e1', reply: null, state: 'working', since: SINCE })],
  ['thinking', 400, message({ who: 'claude', keptAt: SINCE })],
  ['Running', 400, '<div class="script-status work">Running on mac…</div>'],
  ['Failed', 600, '<div class="script-status bad">Failed</div>'],
  ...[['blue', 'thinking'], ['orange', 'working'], ['grey', 'idle']].map(([colour, word]) => [word, 400, row(colour, word)]),
  ['down', 600, row('red', 'down')],
  ['Thinking', 400, menu('working')],
  ['Not listening', 600, menu('deaf')],
  ['Thinking', 400, sheet('working')],
  ['Asleep', 400, sheet('asleep')],
  ['Logged out', 600, sheet('loggedout')],
  ['answer it', 400, step('grey')],
  ['answer it', 400, step('blue')],
  ['answer it', 600, step('orange')],
  ['answer it', 600, step('red')],
];

// Runs in the page: the weight of the words in each of WEIGHTS' cases.
function weights() {
  return [...document.querySelectorAll('[data-word-at]')].map((el) => {
    const word = el.getAttribute('data-word-at');
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.textContent.includes(word) ? 1 : 3)).nextNode();
    return [word, text ? Number(getComputedStyle(text.parentElement).fontWeight) : null];
  });
}

const body = [
  ...WEIGHTS.map(([word, , html]) => `<div data-word-at="${word}">${html}</div>`),
  ...['todo', 'progress', 'review', 'done'].map((lane) => `<div data-case="a task in ${lane}">${card(lane)}</div>`),
  `<div data-case="a message being read">${message({ kind: 'item-message', eventId: 'e1', reply: null, state: 'working', since: SINCE })}</div>`,
  `<div data-case="a kept line">${message({ who: 'claude', keptAt: SINCE })}</div>`,
  `<div data-case="a board's row" class="sidebar">${siteRow}</div>`,
  ...Object.entries(kinds).flatMap(([kind, states]) => Object.entries(states).map(([state, html]) => `<div data-kind="${kind}" data-state="${state}">${html}</div>`)),
].join('');
const styles = ['../../shared/colors.css', 'base.css', 'cards.css', 'threads.css', 'sheets.css', 'sidebar.css'].map((f) => `<link rel="stylesheet" href="${pathToFileURL(path.resolve(pub, f)).href}">`).join('');

// Runs in the page: each case's thinking words' colour, and the board's blues and orange; then, of each kind's briefing
// and working, the colours of its line in each place: its pulsing dot's, if it has one, and its words'. The live status
// is the line that says what the agent does, or a staged task's stage.
function colours() {
  const probe = document.body.appendChild(document.createElement('i'));
  const of = (name) => { probe.style.color = `var(--${name})`; return getComputedStyle(probe).color; };
  const blues = [of('accent'), of('color-info')];
  const orange = of('color-notice');
  probe.remove();
  const paint = (el) => {
    if (!el) return null;
    const dot = el.querySelector('.it-pulse');
    const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (/\S/.test(n.textContent) && !n.parentElement.closest('.mark') ? 1 : 3)).nextNode()?.parentElement;
    return [...(dot ? [getComputedStyle(dot).color] : []), getComputedStyle(words).color];
  };
  const agents = [...document.querySelectorAll('[data-kind]')].map((el) => {
    const kind = el.getAttribute('data-kind');
    const state = el.getAttribute('data-state');
    const says = kind === 'builder' && state === 'briefing' ? '.card-phase' : '.line3.sub.agent';
    const line = [...el.querySelectorAll(`[data-place="live"] ${says}`)].find((l) => !/thinking/.test(l.textContent));
    return { kind, state, live: paint(line), thread: paint(el.querySelector('[data-place="thread"] .run-row')), said: line?.textContent ?? '' };
  });
  return { orange, agents, blues, cases: [...document.querySelectorAll('[data-case]')].map((el) => {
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
  test(`thinking… is blue on a task in each lane, in a thread and in the sidebar, and briefing takes its agent’s colour, ${scheme}`, { skip: !chromeInstalled }, async () => {
    const tab = await openTab(chrome.port);
    try {
      await tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      const loaded = new Promise((ok) => { const off = tab.on((m) => { if (m.method === 'Page.loadEventFired') { off(); ok(null); } }); });
      await tab.cdp('Page.enable');
      await tab.cdp('Page.navigate', { url });
      await loaded;
      const weighed = await tab.cdp('Runtime.evaluate', { expression: `(${weights})()`, returnByValue: true });
      assert.deepEqual(weighed.result.value, WEIGHTS.map(([word, weight]) => [word, weight]));
      const { result } = await tab.cdp('Runtime.evaluate', { expression: `(${colours})()`, returnByValue: true });
      const { orange, agents, blues, cases } = result.value;
      assert.equal(agents.length, (BRIEF_KINDS.length + 1) * 2);
      for (const { kind, state, live, thread, said } of agents) {
        const name = `${kind} ${state}`;
        for (const [place, seen] of Object.entries({ 'live status': live, thread })) {
          assert.ok(seen?.length, `${name} has a line in the ${place}`);
          for (const colour of seen) assert.ok(kind === 'builder' ? colour === orange : blues.includes(colour), `${name} is ${colour} in the ${place}`);
        }
        if (state === 'briefing') assert.match(said, /briefing/, name);
      }
      assert.equal(cases.length, 7);
      for (const [name, said] of cases) {
        assert.equal(said.length, 1, `${name} says thinking once`);
        assert.match(said[0][0], /thinking/, name);
        assert.ok(blues.includes(said[0][1]), `${name} is ${said[0][1]}, not blue ${blues.join(' or ')}`);
      }
    } finally { await tab.close(); }
  });
}
