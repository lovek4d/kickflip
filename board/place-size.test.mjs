// [Each place has one text size, from one short list](../docs/adr/2026-12-26-0847-each-place-has-one-text-size-from-one-list.md)
// Every place that once mixed sizes, drawn by the board's own scripts in each of its states. A message's footer has its
// own test (message-footer-size.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { boardCss } from './board-css.mjs';
import { refusalPage } from '../hub/front-door.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
const context = vm.createContext({ Date, URL, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, localStorage: { getItem: () => null }, setTimeout, clearTimeout, AbortController });
for (const name of ['ui-icon-text', 'ui-requests', 'ui', 'ui-sheet', 'draft-box', 'ui-links', 'ui-enums', 'ui-progress-bar', 'ui-timed-lines', 'ui-run-activity', 'ui-threads', 'ui-try', 'ui-card-actions', 'ui-cards', 'ui-header', 'ui-sidebar', 'ui-questions', 'ui-markdown', 'ui-hub']) {
  vm.runInContext(read(`./public/${name}.js`), context);
}
const ui = context.BoardUI;
const hub = context.HubUI;

const AT = '2026-10-24T00:00:00.000Z';
const GB = 1024 ** 3;
const script = (state) => ({ ts: AT, who: 'claude', text: 'Run this.', script: { id: state, state, host: 'mac', user: 'sam', sha: 'x', since: AT, log: 'runs/s1.log', body: 'npm test', output: 'ok\n', ms: 1200, code: 1 } });
const question = (more) => ui.questionCard({ id: 'q1', question: 'Count it?', source: 'Grill', askedBy: 'planner', answers: [], options: [{ id: 'A', label: 'Yes', detail: 'Moves the `return`.' }], ...more }, { n: 1, fresh: true });
const inQuestions = (html) => `<div class="view-questions">${html}</div>`;
const inHub = (html) => `<div class="hub-view"><main>${html}</main></div>`;
const banner = (kind) => hub.pauseBanner({ banner: { kind, text: 'Work paused until {until}.', until: AT } });
const box = (text) => ({ text });

// [the place, its one size, the elements that make it up, its markup in every state]
const PLACES = [
  ["a script's line", 12, '.script-status', `<div class="thread">${ui.threadMessages(['running', 'finished', 'failed'].map(script))}</div>`],
  ['the fault, pause and filter banners', 12, '.hold-banner', inHub(hub.faultLines([{ route: 'ios', since: AT, words: { head: 'iOS', says: 'not listening', tap: { href: '#x', label: 'Open' } } }])
    + ['manual', 'going', 'paused', 'near'].map(banner).join('')
    + '<div class="hold-banner linked" role="status"><span>Tag: <b>api</b> · 3 cards</span><button type="button" class="btn quiet">Archive</button></div>')],
  ["the Orchestrator panel's lines", 12, '.join-state, .orch-ctx, .orch-join p.small', ['waking', 'awake', 'working', 'asleep', 'deaf', 'down'].map((state) => `<div class="sheet join-sheet" style="display:block;position:static">${
    ui.joinSheet({ command: 'claude attach 3f9a', running: true }, state, { wakingSince: AT, context: ui.contextLine({ window: 84, tone: 'notice', at: AT }) })}</div>`).join('')],
  ["a build's log", 12, '.build-log', `<div class="build-log">${ui.timedLines([{ at: 2000, html: 'npm ci' }, { at: 48000, html: 'building…' }], { mode: 'wallTime' })}<span class="build-now"><i></i><span class="build-words" data-words="no new output (5m)"></span></span></div>`],
  ["Main's build log", 12, '.main-log-lines', '<pre class="main-log-lines">npm ci</pre>'],
  ["a question's first line", 12, '.q > .row', inQuestions(question({}))],
  ["a question's context", 13, '.ctx', inQuestions(question({ context: 'Free, because `limit.js` returns.' }))],
  ["an option's detail", 13, '.opt .det', inQuestions(question({}))],
  ["a drawn option's boxes", 11, '.flow-box', inQuestions(question({ options: [{ id: 'A', label: 'Yes', diagram: [[box('Request')], ['Key', 'Count', 'Limit', 'Reply'].map(box)] }] }))],
  ["the questions sheet's footer", 13, '.qs-foot', `<div class="qs-foot" style="position:static"><span id="qstatus"><button type="button" class="qs-next">2 of 3 answered</button> · <button type="button" class="qs-below">1 new below</button></span>${ui.sendButton('Send', 0, ' id="send"')}</div>`],
  ['a code word in a message', 14, '.msg .body p', `<div class="thread">${ui.threadMessages([{ ts: AT, who: 'claude', text: 'I changed `limit.js` first.' }])}</div>`],
  ["a code word in a permission's words", 12, '#permissions .sub', '<div class="view-settings"><div id="permissions"><span class="muted small sub">Runs <code>git push</code>.</span></div></div>'],
  ["a code word in a Hub page's note", 12, '.note', inHub('<p class="note">Run <code>/kickflip shop</code>.</p>')],
  ["Close board's warning", 14, '.close-board-warning', '<div class="view-settings"><div class="sheet close-board-sheet" style="display:block;position:static"><div class="close-board-warning"><h3>Agents are working</h3><ul><li>T-43 builder</li></ul><p>They stop.</p></div></div></div>'],
  ["a note's small headings", 14, '.reader-md', `<div class="reader-md md">${ui.markdown('#### Four\n\n##### Five\n\n###### Six\n\nWords.')}</div>`],
  ["a notes sheet's reference and buttons", 13, '.reader-ref, .reader-tools', '<div class="reader-head"><h2>Notes</h2><span class="reader-ref">T-43 notes</span><span class="reader-tools"><button type="button">Source</button></span></div>'],
  ["a run's tool call", 12, '.act-tool', `<div class="reader-activity">${ui.runActivity([{ at: AT, tool: 'Bash', arg: 'npm test' }, { at: AT, tool: 'Read' }], []).steps}</div>`],
  ['a process in Host load', 13, '.ls-cpu, .ls-stop', `<div id="loadSheet">${ui.loadSheet({ load: 14, cores: 10, busy: 'load', samples: [{ at: AT, load: 8, used: GB }], memory: { used: GB, total: 2 * GB, pressure: 'normal' },
    groups: [{ key: 'orphan', title: 'Left behind', rows: [{ cmd: 'node --test', owner: 'T-43 builder', pid: 4121, cpu: 212, startedAt: AT }] }] }, { open: new Set(['orphan']) })}</div>`],
  ["a file's chip", 12, '.file-link', ui.uploadTiles([{ id: 'a', name: 'a.zip', status: 'error', error: 'Upload failed' }, { id: 'b', name: 'b.zip', status: 'uploading' }])],
  ["a card's labels", 12, '.line1 .chip, .line1 .tag-chip', ui.workLines({ key: 'w/T-43', id: 'T-43', ref: 'T-43', kind: 'work', lane: 'progress', title: 'Limits', tags: ['limits', 'api'], deps: [], blockedBy: [], reviewers: [], extraReviewers: [], review: {}, waits: [], othersAt: [], prs: [], manualSteps: [], footer: [], next: null, laneSince: AT })],
  ["the menu's Waits count", 12, '.menu-count', [0, 2].map((count) => `<div class="board-menu">${ui.boardMenu('working', { waits: { count } })}</div>`).join('')],
  ["a New board field's name", 13, '.nb-field > span:first-child', '<div id="newBoardSheet"><label class="nb-field"><span>Name <span class="nb-optional">optional</span></span><input></label></div>'],
  ["the Hub page's footer", 12, 'footer', inHub('<footer><span class="host">mac.example.ts.net</span><span class="foot-brand"><a href="#x">kickflip.sh</a> / <button type="button" class="version">v0.5.1</button></span><label class="auto-update"><input type="checkbox"> auto update</label></footer>')],
];

// The size of every piece of text in each element, drawn before and after content too. A key hint is its own place.
const PROBE = `const px = (el, pseudo) => getComputedStyle(el, pseudo).fontSize;
const sizesIn = (unit) => {
  const found = [];
  for (const el of [unit, ...unit.querySelectorAll('*')]) {
    if (el.closest('svg, .key-hint')) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => n.data.trim()).join(' ');
    if (own) found.push([px(el), own]);
    for (const pseudo of ['::before', '::after']) {
      const { content } = getComputedStyle(el, pseudo);
      if (!['none', 'normal', '""'].includes(content)) found.push([px(el, pseudo), content]);
    }
  }
  return found;
};
const report = (value) => { const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify(value); document.body.append(probe); };`;

const chrome = sharedChrome();
const drawn = async (html, width) => {
  const file = path.join(tempDir('place-size-'), 'page.html');
  fs.writeFileSync(file, html);
  return chrome.probe(`file://${file}`, width);
};

for (const width of [390, 1280]) {
  test(`at ${width}px every piece of text in a place is that place's one size`, { skip: !chromeInstalled }, async () => {
    const got = await drawn(`<!doctype html><html><head><meta charset="utf-8"><style>${read('../shared/colors.css')}${boardCss}${read('./public/hub.css')}${read('./public/sidebar.css')}</style></head><body>
${PLACES.map(([, , , html]) => `<section class="place">${html}</section>`).join('\n')}
<script>${PROBE}
const units = ${JSON.stringify(PLACES.map(([, , unit]) => unit))};
report([...document.querySelectorAll('.place')].map((place, i) => [...place.querySelectorAll(units[i])].flatMap(sizesIn)));</script></body></html>`, width);
    PLACES.forEach(([place, size], i) => {
      assert.ok(got[i].length, `${place} is drawn`);
      assert.deepEqual(got[i].filter(([px]) => px !== `${size}px`), [], `${place} is ${size}px throughout`);
    });
  });
}

test("a command in the sign-in page's words is their size", { skip: !chromeInstalled }, async () => {
  for (const [verdict, line, size] of [['signed-out', '.rf-sub', '14px'], ['blocked', '.rf-line', '20px']]) {
    const got = await drawn(refusalPage(verdict).replace('</body>', () => `<script>${PROBE} report(sizesIn(document.querySelector('${line}')));</script></body>`), 390);
    assert.ok(got.length > 1, `${verdict} names a command`);
    assert.deepEqual(got.filter(([px]) => px !== size), [], verdict);
  }
});
