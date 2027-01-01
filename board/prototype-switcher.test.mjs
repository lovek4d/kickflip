// The prototype viewer's selector: its parts, and a mounted page over a stand-in document. prototype-pill-page.test.mjs
// drives it in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js','ui-links.js', 'ui-enums.js', 'ui-questions.js', 'prototype-switcher.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const sw = context.PrototypeSwitcher;
const ui = context.BoardUI;
const plain = (v) => JSON.parse(JSON.stringify(v));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const question = {
  id: 'q1', question: 'Which snooze?', state: 'open', answers: [],
  options: [{ id: 'A', label: 'Named chips', recommended: true }, { id: 'B', label: 'One stepper' }],
};
const OPTIONS = { A: 'Named chips', B: 'One stepper' };
const answered = (choice, note = '') => ({ ...question, state: 'answered', answers: [{ ts: '2026-10-23T10:00:00Z', choice, note, reply: null }] });

test('the page opens on the option in ?variant=, else its initial option, else the first', () => {
  assert.equal(sw.startOption(['now', 'A', 'B'], 'B', 'A'), 'B');
  assert.equal(sw.startOption(['now', 'A', 'B'], 'Z', 'A'), 'A');
  assert.equal(sw.startOption(['now', 'A', 'B'], null, undefined), 'now');
});

// docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md
test('an open question holds its draft, over its last pick or the suggested one, and a cleared pick stays cleared', () => {
  const held = (q, draft) => plain(sw.heldOf(q, draft));
  assert.deepEqual(held(null), { picked: null, note: '', locked: true });
  assert.deepEqual(held(question, {}), { picked: null, note: '', locked: false });
  assert.deepEqual(held(question, { choice: 'B', note: 'Bigger' }), { picked: 'B', note: 'Bigger', locked: false });
  const suggested = { ...question, suggested: { option: 'B' } };
  assert.equal(held(suggested, {}).picked, 'B');
  assert.equal(held(suggested, { choice: null }).picked, null);
});

test('a question already sent holds what was sent, whatever is drafted, and is locked', () => {
  const held = (q) => plain(sw.heldOf(q, { choice: 'A', note: 'Drafted' }));
  assert.deepEqual(held(answered('B', 'Sent')), { picked: 'B', note: 'Sent', locked: true });
  assert.deepEqual(held({ ...answered('B'), state: 'resolved' }), { picked: 'B', note: '', locked: true });
  assert.deepEqual(held({ ...question, state: 'requested', request: { choice: 'B', note: 'Again' } }), { picked: 'B', note: 'Again', locked: true });
  assert.deepEqual(held({ ...question, state: 'resolved' }), { picked: null, note: '', locked: true });
});

const tools = (more = {}) => ({ picked: null, note: '', locked: false, canPick: true, ...more });
// The pill's button for act (and option), its whole tag and inside.
const button = (html, act, option = null) => [...html.matchAll(/<button [^>]*data-ps="(\w+)"(?: data-option="(\w+)")?.*?<\/button>/g)].find((m) => m[1] === act && (m[2] ?? null) === option)?.[0] || '';

test('the pill shows the name whole over a letter per option, then the pencil and the check', () => {
  const html = sw.pillHtml({ prototypeOptions: { A: 'Named <chips>', B: 'One stepper' }, prototypeOption: 'A', tools: tools() });
  assert.equal(text(html), 'Named &lt;chips&gt; A B');
  assert.deepEqual([...html.matchAll(/data-ps="(\w+)"/g)].map((m) => m[1]), ['go', 'go', 'note', 'check']);
  assert.match(button(html, 'go', 'A'), /aria-pressed="true" aria-label="A, Named &lt;chips&gt;"/);
  assert.match(button(html, 'go', 'B'), /aria-pressed="false" aria-label="B, One stepper"/);
  assert.match(button(html, 'check'), /aria-label="Pick Named &lt;chips&gt;"/);
  assert.match(html, /ps-divider.*data-ps="check"/, 'the separator stays before the check');
});

test('the check is green on the option picked, whose letter carries a small check, and never changes the pencil', () => {
  const none = sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools() });
  const here = sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools({ picked: 'A' }) });
  const other = sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools({ picked: 'B' }) });
  assert.doesNotMatch(button(none, 'check'), /ps-picked/);
  assert.match(button(here, 'check'), /ps-picked.*aria-label="Picked, back to the question"/);
  assert.doesNotMatch(button(other, 'check'), /ps-picked/);
  assert.match(button(other, 'go', 'B'), /aria-label="B, One stepper, picked".*ps-mark/);
  assert.doesNotMatch(button(other, 'go', 'A'), /picked|ps-mark/);
  assert.equal(button(here, 'note'), button(none, 'note'));
});

test('the pencil fills while the note has words, and blank space is no words', () => {
  const pencil = (note) => button(sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools({ note }) }), 'note');
  assert.match(pencil('Bigger'), /ps-on.*aria-label="Note, written".*fill="currentColor"/);
  assert.match(pencil(' \n '), /aria-label="Note".*fill="none"/);
  assert.equal(pencil(' \n '), pencil(''));
});

test('on a sent question the pencil opens only a note that was written, and the check still goes back, green on what was sent', () => {
  const off = (html, act) => / disabled/.test(button(html, act));
  const bare = sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools({ locked: true, picked: 'A', canPick: false }) });
  assert.deepEqual(['note', 'check'].map((act) => off(bare, act)), [true, false]);
  assert.match(button(bare, 'check'), /ps-picked.*aria-label="Back to the question"/);
  assert.equal(off(sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools({ locked: true, note: 'Sent' }) }), 'note'), false);
  // A prototype's option the question doesn't offer can't be picked, and the note still can be written.
  const notOffered = sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'A', tools: tools({ canPick: false }) });
  assert.deepEqual(['check', 'note'].map((act) => off(notOffered, act)), [true, false]);
  assert.match(button(notOffered, 'check'), /aria-label="The question doesn’t offer this design"/);
});

test('one option has the tools alone, several with no question the letters alone, and one option with no question no pill', () => {
  const one = { A: 'The menu' };
  const acts = (html) => [...html.matchAll(/data-ps="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts(sw.pillHtml({ prototypeOptions: one, prototypeOption: 'A', tools: tools() })), ['note', 'check']);
  assert.deepEqual(acts(sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'B' })), ['go', 'go']);
  assert.equal(sw.pillHtml({ prototypeOptions: one, prototypeOption: 'A' }), '');
});

// docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md
test('a page with a demo has the full screen button left of the pencil, named for the option on screen, question or none, sent or not', () => {
  const one = { A: 'The <menu>' };
  const acts = (more) => [...sw.pillHtml({ prototypeOptions: OPTIONS, prototypeOption: 'B', demo: true, ...more }).matchAll(/data-ps="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts({ tools: tools() }), ['go', 'go', 'demo', 'note', 'check']);
  assert.deepEqual(acts({ tools: tools({ locked: true, picked: 'A' }) }), ['go', 'go', 'demo', 'note', 'check']);
  assert.deepEqual(acts({}), ['go', 'go', 'demo']);
  assert.deepEqual(acts({ message: 'Gone' }), ['go', 'go', 'demo']);
  const alone = sw.pillHtml({ prototypeOptions: one, prototypeOption: 'A', demo: true });
  assert.match(button(alone, 'demo'), /aria-label="Open The &lt;menu&gt; full screen"/);
  assert.equal(text(alone), '', 'the button alone');
  assert.doesNotMatch(alone, /ps-divider/);
});

const PAGE = { width: 390, height: 800 };
const ROOM = { left: 8, top: 8, right: 382, bottom: 792 };

test('the pill keeps its share of the width and its distance from the nearer edge through a turn, whole on the screen', () => {
  const pill = { width: 200, height: 80 };
  const at = plain(sw.restOf({ left: 182, top: 600, ...pill }, PAGE));
  assert.equal(at.edge, 'bottom');
  assert.equal(at.distance, 120);
  assert.deepEqual(plain(sw.cornerOf(at, pill, PAGE, ROOM)), { left: 182, top: 600 });
  const turned = { width: 800, height: 390 };
  const corner = sw.cornerOf(at, pill, turned, { left: 8, top: 8, right: 792, bottom: 382 });
  assert.equal(corner.top, 190);
  assert.ok(Math.abs((corner.left + 100) / 800 - 282 / 390) < 0.001);
  const high = sw.restOf({ left: 0, top: 100, ...pill }, PAGE);
  assert.equal(high.edge, 'top');
  assert.equal(sw.cornerOf(high, { width: 200, height: 97 }, PAGE, ROOM).top, 83, 'in the top half a taller pill grows upward too');
  assert.equal(sw.cornerOf(sw.restOf({ left: 0, top: 8, ...pill }, PAGE), { width: 200, height: 97 }, PAGE, ROOM).top, 8, 'and moves down only with no room above');
  assert.deepEqual(plain(sw.cornerOf({ across: 1, edge: 'bottom', distance: 0 }, pill, PAGE, ROOM)), { left: 182, top: 712 });
});

test('the note opens above the pill, else below it, else beside it', () => {
  const note = { width: 320, height: 90 };
  assert.deepEqual(plain(sw.noteCorner({ left: 95, top: 700, width: 200, height: 80 }, note, ROOM)), { left: 35, top: 602 });
  assert.deepEqual(plain(sw.noteCorner({ left: 95, top: 10, width: 200, height: 80 }, note, ROOM)), { left: 35, top: 98 });
  const low = { left: 8, top: 8, right: 792, bottom: 200 };
  assert.deepEqual(plain(sw.noteCorner({ left: 10, top: 60, width: 200, height: 80 }, note, low)), { left: 218, top: 55 });
  assert.deepEqual(plain(sw.noteCorner({ left: 590, top: 60, width: 200, height: 80 }, note, low)), { left: 262, top: 55 });
});

// resolved: the questions of its topic /api/board leaves out, which /api/questions answers. drafts: the board's
// unsent {choice, note} by question id, which /api/board carries as q:<id> drafts; draft(id) is the last the page saved. inSheet: framed in the board's reader sheet
// (app-reader.js openPage), which takes each reader-leave it is sent as a move. pillBoard: the board that sheet put on
// the page's frame. pages: its card's rounds and shown versions. prototypeOptions: the page's designs, by key.
/** @param {string} url @param {{framed?: boolean, inSheet?: boolean, owner: any[], resolved?: any[], drafts?: any, pages?: any, prototypeOptions?: Record<string, string>, [more: string]: any}} page */
function prototypePage(url, { framed = false, inSheet = false, pillBoard = null, owner, resolved = [], drafts = {}, pages = null, prototypeOptions = OPTIONS }) {
  const listeners = [];
  // An element with no layout; one found in another's HTML starts hidden when its tag says so.
  const el = () => {
    const e = { hidden: false, value: '', textContent: '', innerHTML: '', parts: {}, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
      addEventListener: (type, fn) => listeners.push({ target: e, type, fn }), append() {}, focus() {}, contains: () => false, querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, top: 0 }),
      querySelector: (sel) => (e.parts[sel] ||= Object.assign(el(), { hidden: new RegExp(`class="${sel.slice(1)}" hidden`).test(e.innerHTML) })) };
    return e;
  };
  const sent = [];
  const moves = [];
  const replacements = [];
  let styles = '';
  let fetches = 0;
  const rendered = [];
  const classes = [];
  const controls = [];
  const storage = (entries = {}) => {
    const data = new Map(Object.entries(entries));
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  };
  const topics = [{ id: 'item:w/A1', title: 'INT-1: Snooze', state: 'open', open: owner.length, questions: [...owner, ...resolved].map((q) => q.id) }];
  const asked = [];
  const saved = [];
  let backs = 0;
  const backLink = { click: () => { backs++; } };
  const u = new URL(url);
  const win = {
    URL, URLSearchParams, Map, Set, JSON, AbortController,
    visualViewport: { offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, width: 390, height: 800, addEventListener() {} }, scrollX: 0, scrollY: 0,
    DOMMatrixReadOnly: class { e = 0; f = 0; },
    ResizeObserver: class { observe() {} },
    setTimeout: () => 0,
    getComputedStyle: () => ({ paddingTop: '8px', paddingRight: '8px', paddingBottom: '8px', paddingLeft: '8px' }),
    addEventListener: (type, fn) => listeners.push({ target: 'window', type, fn }),
    location: { href: u.href, search: u.search, replace: (to) => moves.push(['load', String(to)]) },
    history: { replaceState: (...args) => replacements.push(args) },
    localStorage: storage(),
    clearTimeout() {},
    sessionStorage: storage(),
    document: { getElementById: () => null, head: { insertAdjacentHTML: (_, html) => { styles += html; } }, body: { append: (el) => controls.push(el) }, documentElement: { style: { setProperty() {} }, classList: { add: (name) => classes.push(name) } },
      createElement: el, querySelector: (sel) => (sel === 'header.top a.back' ? backLink : null), addEventListener: (type, fn) => listeners.push({ target: 'document', type, fn }) },
    fetch: async (to, opts = {}) => {
      if (opts.method === 'POST') { saved.push({ ...JSON.parse(opts.body), keepalive: opts.keepalive }); return { ok: true, json: async () => ({ ...JSON.parse(opts.body), at: '2026-11-18T10:00:00.000Z' }) }; }
      fetches++; asked.push(String(to)); return { json: async () => (/api\/questions/.test(to) ? { questions: resolved } : { owner, drafts: Object.fromEntries(Object.entries(drafts).map(([id, d]) => ['q:' + id, { text: d.note, choice: d.choice, files: [], at: '2026-11-18T09:00:00.000Z' }])), ownerTopics: topics, items: [{ key: 'w/A1', ref: 'INT-1', questions: { topic: 'item:w/A1' }, prototypes: pages && { open: false, pages } }] }) }; },
    ClaudeSite: { root: 'https://mac.ts.net/orch', url: (p) => new URL(p, 'https://mac.ts.net/orch/').href, send: async (kind, data) => { sent.push([kind, data]); return {}; } },
  };
  win.window = win;
  if (inSheet) {
    class CustomEvent { constructor(type, { detail }) { Object.assign(this, { type, detail }); } }
    const sheet = { ownerDocument: { defaultView: { CustomEvent } }, dispatchEvent: (e) => moves.push(['sheet', e.type, e.detail]) };
    const outer = { visualViewport: win.visualViewport, addEventListener() {} };
    win.frameElement = { closest: (sel) => (sel === '.reader-sheet' ? sheet : null), pillBoard, parentElement: null, ownerDocument: { defaultView: outer },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 390, bottom: 800 }) };
  }
  win.top = framed || inSheet ? { AppShell: { open: (to) => { moves.push(['app', to]); return true; } } } : win;
  vm.createContext(win);
  for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'ui-links.js', 'ui-enums.js', 'ui-questions.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), win);
  vm.runInContext(fs.readFileSync(new URL('./public/prototype-switcher.js', import.meta.url), 'utf8'), win);
  win.PrototypeSwitcher.mount({ prototypeOptions, initial: 'A', render: (key) => rendered.push(key) });
  const part = (sel) => controls[0].parts[sel];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const fire = async (target, type, event) => {
    await settle();
    for (const l of listeners.filter((x) => x.target === target && x.type === type)) l.fn(event);
    await settle();
  };
  // A tap on the pill's button for act, as its click event names it.
  const tap = (act, option) => fire(part('.ps-pill'), 'click', { detail: 1, target: { closest: () => ({ dataset: { ps: act, option } }) } });
  const type = async (note) => { await settle(); part('.ps-text').value = note; await fire(part('.ps-text'), 'input', {}); };
  const enter = (/** @type {{ metaKey?: boolean, shiftKey?: boolean }} */ ev = { metaKey: true }) => fire(part('.ps-text'), 'keydown', { key: 'Enter', preventDefault() {}, ...ev });
  const withKeyboard = () => { win.matchMedia = (q) => ({ matches: q === '(hover: hover) and (pointer: fine)' }); };
  return { tap, type, enter, fire, withKeyboard, settle, pill: () => part('.ps-pill').innerHTML, noteBox: () => part('.ps-text').value, noteHidden: () => part('.ps-note').hidden,
    draft: (id) => { const d = saved.findLast((s) => s.id === 'q:' + id); return d ? { choice: d.choice, note: d.text } : null; },
    sent, moves, styles, rendered, classes, controls, saved, asked, backs: () => backs, listeners };
}
const PAGE_URL = 'https://mac.ts.net/orch/prototype-snooze.html?q=q1';
const QUESTION_URL = 'https://mac.ts.net/orch/questions.html#q1';
const onCard = (q) => ({ ...q, topic: 'item:w/A1' });

// docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md
test('the check picks the design and goes back to the question with the pick and note drafted and nothing sent, through the app shell around a framed page', async () => {
  for (const framed of [false, true]) {
    const page = prototypePage(PAGE_URL, { framed, owner: [onCard(question)] });
    await page.settle();
    assert.match(page.controls[0].innerHTML, /<textarea class="ps-text"[^>]* maxlength="20000"/);
    await page.type('On a phone');
    assert.deepEqual(plain(page.moves), []);
    await page.tap('check');
    assert.deepEqual(page.sent, []);
    assert.deepEqual(page.draft('q1'), { choice: 'A', note: 'On a phone' });
    assert.equal(page.saved.at(-1).keepalive, true, 'the save outlives the page');
    assert.deepEqual(plain(page.moves), [framed ? ['app', QUESTION_URL] : ['load', QUESTION_URL]]);
  }
});

test('the check on the design already picked keeps it, and picking another keeps the note', async () => {
  const same = prototypePage(PAGE_URL, { owner: [onCard(question)], drafts: { q1: { choice: 'A', note: 'Kept' } } });
  await same.settle();
  assert.equal(same.noteBox(), 'Kept');
  assert.match(button(same.pill(), 'check'), /ps-picked/);
  await same.tap('check');
  assert.deepEqual(same.saved, [], 'the board has it already');
  assert.deepEqual(plain(same.moves), [['load', QUESTION_URL]]);
  const other = prototypePage(PAGE_URL, { owner: [onCard(question)], drafts: { q1: { choice: 'A', note: 'Kept' } } });
  await other.tap('go', 'B');
  assert.deepEqual(other.rendered, ['A', 'B']);
  await other.tap('check');
  assert.deepEqual(other.draft('q1'), { choice: 'B', note: 'Kept' });
});

test("the check can't pick a design the question doesn't offer", async () => {
  const page = prototypePage(PAGE_URL, { owner: [onCard({ ...question, options: [{ id: 'B', label: 'One stepper' }] })] });
  await page.settle();
  assert.match(button(page.pill(), 'check'), / disabled/);
  assert.deepEqual(page.saved, []);
});

test('the note opens and closes from the pencil alone, and an emptied one drafts empty', async () => {
  const page = prototypePage(PAGE_URL, { owner: [onCard(question)], drafts: { q1: { choice: null, note: 'Dropped' } } });
  await page.settle();
  assert.equal(page.noteHidden(), true);
  await page.tap('note');
  assert.equal(page.noteHidden(), false);
  await page.type('');
  assert.doesNotMatch(button(page.pill(), 'note'), /ps-on/);
  await page.tap('note');
  assert.equal(page.noteHidden(), true);
  await page.fire('window', 'pagehide', {});
  assert.deepEqual(page.draft('q1'), { choice: null, note: '' });
});

test('⌘/Ctrl+Enter in the note, or Enter with a keyboard, picks the design shown as the check does, and Shift+Enter or a phone’s Return does not', async () => {
  const keyed = prototypePage(PAGE_URL, { owner: [onCard(question)] });
  await keyed.tap('go', 'B');
  await keyed.type('By keyboard');
  await keyed.enter();
  assert.deepEqual(keyed.sent, []);
  assert.deepEqual(keyed.draft('q1'), { choice: 'B', note: 'By keyboard' });
  assert.deepEqual(plain(keyed.moves), [['load', QUESTION_URL]]);
  const entered = prototypePage(PAGE_URL, { owner: [onCard(question)] });
  await entered.enter({});
  assert.deepEqual(plain(entered.moves), [], 'a phone’s Return adds a line');
  entered.withKeyboard();
  await entered.enter({ shiftKey: true });
  assert.deepEqual(plain(entered.moves), []);
  await entered.enter({});
  assert.deepEqual(entered.draft('q1'), { choice: 'A', note: '' });
  assert.deepEqual(plain(entered.moves), [['load', QUESTION_URL]]);
});

test('Enter in the note of a sent question only goes back', async () => {
  const page = prototypePage(PAGE_URL, { owner: [onCard(answered('B', 'Sent'))] });
  await page.enter();
  assert.deepEqual(page.saved, []);
  assert.deepEqual(plain(page.moves), [['load', QUESTION_URL]]);
});

test('Enter in the note on a design the question doesn’t offer does nothing, and the note stays as typed', async () => {
  const page = prototypePage(PAGE_URL, { owner: [onCard({ ...question, options: [{ id: 'B', label: 'One stepper' }] })] });
  await page.type('Neither');
  await page.enter();
  assert.deepEqual(plain(page.moves), []);
  assert.equal(page.noteBox(), 'Neither');
  await page.fire('window', 'pagehide', {});
  assert.deepEqual(page.draft('q1'), { choice: undefined, note: 'Neither' });
});

test('leaving any other way saves what changed, in a request that outlives the page', async () => {
  const page = prototypePage(PAGE_URL, { owner: [onCard(question)] });
  await page.fire('window', 'pagehide', {});
  assert.deepEqual(page.saved, []);
  await page.type('Half a thou');
  await page.fire('window', 'pagehide', {});
  assert.deepEqual(page.draft('q1'), { choice: undefined, note: 'Half a thou' });
  assert.equal(page.saved.at(-1).keepalive, true);
});

// docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md
test("framed in the board's reader sheet, the page hides its ✕ and Round pill, which the sheet's header holds, and starts at the top", () => {
  const inSheet = prototypePage(PAGE_URL, { inSheet: true, owner: [question] });
  assert.deepEqual(inSheet.classes, ['ps-in-sheet']);
  assert.match(inSheet.styles, /\.ps-in-sheet \.ps-top \{ display:none; \}/);
  assert.match(inSheet.styles, /\.ps-in-sheet main\.proto-main \{ padding-top:0; \}/);
  assert.deepEqual(prototypePage(PAGE_URL, { framed: true, owner: [question] }).classes, [], 'a page framed anywhere else keeps them');
});

test("in the board's reader sheet, the check hands its question's URL to the sheet, which closes before the shell opens it", async () => {
  const page = prototypePage(PAGE_URL, { inSheet: true, owner: [onCard(question)] });
  await page.tap('check');
  assert.deepEqual(page.draft('q1'), { choice: 'A', note: '' });
  assert.deepEqual(plain(page.moves), [['sheet', 'reader-leave', QUESTION_URL]]);
});

// The board's page around a framed prototype: its board, whether the server sent it, what the pill wrote, and the design
// each prototype page last showed.
/** @param {{ owner?: any[], drafts?: any, resolved?: any[], landed?: boolean, shown?: Record<string, string> }} [board] */
function boardPage({ owner = [], drafts = {}, resolved = [], landed = true, shown = {} } = {}) {
  const topic = { id: 'item:w/A1', questions: ['q1'] };
  const page = { writes: [], asked: 0, landed, shown,board: { owner, ownerTopics: [topic], items: [{ key: 'w/A1', ref: 'INT-1', questions: { topic: topic.id } }] } };
  page.pillBoard = { board: () => page.board, landed: () => page.landed, draft: (id) => drafts[id] ?? {}, write: (id, d) => { drafts[id] = d; page.writes.push([id, { ...d }]); }, save() {},
    shown: (file) => shown[file], show: (file, option) => { shown[file] = option; },
    resolved: async () => { page.asked++; return resolved; }, changed: null };
  return page;
}

// docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md
test('the picker opens on the design it last showed, unless its address names one or that design is gone, and looking at one picks nothing', async () => {
  const FILE = 'prototype-snooze.html';
  const openOn = (shown, url = PAGE_URL) => {
    const around = boardPage({ owner: [onCard(question)], shown });
    return { around, page: prototypePage(url, { inSheet: true, pillBoard: around.pillBoard, owner: [] }) };
  };
  const first = openOn({});
  assert.deepEqual([plain(first.page.rendered), first.around.shown], [['A'], {}], 'the first design, which the owner has not chosen to see');
  await first.page.tap('go', 'B');
  assert.deepEqual([first.around.shown, first.around.writes], [{ [FILE]: 'B' }, []]);
  assert.deepEqual(plain(openOn(first.around.shown).page.rendered), ['B'], 'reopened, with no other drawn first');
  assert.deepEqual(plain(openOn({ [FILE]: 'Z' }).page.rendered), ['A'], 'a design that is gone');
  const named = openOn({ [FILE]: 'B' }, PAGE_URL + '&variant=A');
  assert.deepEqual([plain(named.page.rendered), named.around.shown], [['A'], { [FILE]: 'A' }], 'an address that names one');
});

test("opened over a saved copy of the board, the picker moves to the design another device showed once the server answers, and never after the owner's own switch", async () => {
  const FILE = 'prototype-snooze.html';
  const around = boardPage({ owner: [onCard(question)], landed: false });
  const page = prototypePage(PAGE_URL, { inSheet: true, pillBoard: around.pillBoard, owner: [] });
  around.landed = true;
  around.shown[FILE] = 'B';
  around.pillBoard.changed();
  assert.deepEqual(plain(page.rendered), ['A', 'B']);
  around.shown[FILE] = 'A';
  around.pillBoard.changed();
  assert.deepEqual(plain(page.rendered), ['A', 'B'], 'an open picker stays where it is');

  const mine = boardPage({ owner: [onCard(question)], landed: false, shown: { [FILE]: 'B' } });
  const switched = prototypePage(PAGE_URL, { inSheet: true, pillBoard: mine.pillBoard, owner: [] });
  await switched.tap('go', 'A');
  mine.landed = true;
  mine.shown[FILE] = 'B';
  mine.pillBoard.changed();
  assert.deepEqual(plain(switched.rendered), ['B', 'A']);
});

// docs/adr/2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md
test("in the board's reader sheet the pill is whole as it mounts, from the board around it, fetches nothing, writes that board's one draft and follows its changes", async () => {
  const around = boardPage({ owner: [onCard(question)], drafts: { q1: { choice: 'B', note: 'Kept' } } });
  const page = prototypePage(PAGE_URL, { inSheet: true, pillBoard: around.pillBoard, owner: [] });
  assert.match(button(page.pill(), 'go', 'B'), /, picked"/, 'before anything is awaited');
  assert.match(button(page.pill(), 'note'), /, written"/);
  await page.tap('check');
  assert.deepEqual(plain(around.writes), [['q1', { choice: 'A', note: 'Kept' }]]);
  around.board = { ...around.board, owner: [onCard(answered('B', 'Sent'))] };
  around.pillBoard.changed();
  assert.match(button(page.pill(), 'go', 'B'), /, picked"/, 'what was sent shows');
  assert.match(button(page.pill(), 'check'), /aria-label="Back to the question"/);
  await page.fire('document', 'visibilitychange', {});
  assert.deepEqual([page.asked, page.saved], [[], []]);
});

test('a question missing from the saved copy of the board is gone only once the server has answered', () => {
  const around = boardPage({ landed: false });
  around.board.ownerTopics = [];
  const page = prototypePage(PAGE_URL, { inSheet: true, pillBoard: around.pillBoard, owner: [] });
  assert.match(button(page.pill(), 'note'), / disabled/, 'the tools keep their places');
  around.landed = true;
  around.pillBoard.changed();
  assert.match(page.pill(), /question is gone/);
});

test('a question resolved while its prototype is open is fetched once and locks, and one asked again opens', async () => {
  const around = boardPage({ owner: [onCard(question)], resolved: [{ ...onCard(answered('B')), state: 'resolved' }] });
  const page = prototypePage(PAGE_URL, { inSheet: true, pillBoard: around.pillBoard, owner: [] });
  around.board = { ...around.board, owner: [] };
  around.pillBoard.changed();
  await page.settle();
  around.pillBoard.changed();
  await page.settle();
  assert.equal(around.asked, 1);
  assert.match(button(page.pill(), 'note'), / disabled/);
  around.board = { ...around.board, owner: [onCard(question)] };
  around.pillBoard.changed();
  assert.doesNotMatch(button(page.pill(), 'note'), / disabled/);
});

test('an old link with ?take= is no embed: the page keeps its pill, top controls and question', () => {
  const page = prototypePage(`${PAGE_URL}&take=B`, { owner: [question] });
  assert.deepEqual(page.classes, []);
  assert.equal(page.controls.length, 2);
  assert.doesNotMatch(page.styles, /ps-embed/);
});

// docs/adr/2026-11-04-0128-the-board-download-leaves-out-resolved-questions.md
test("a prototype page for a resolved question, which /api/board leaves out, loads it from its topic's resolved questions and shows its pick with nothing to change", async () => {
  const done = { ...onCard(answered('B')), state: 'resolved' };
  const page = prototypePage(PAGE_URL, { owner: [], resolved: [done] });
  await page.settle();
  assert.deepEqual(page.asked, ['https://mac.ts.net/orch/api/board', 'https://mac.ts.net/orch/api/questions?topic=item%3Aw%2FA1']);
  assert.match(button(page.pill(), 'go', 'B'), /, picked"/);
  assert.match(button(page.pill(), 'note'), / disabled/);
  await page.tap('check');
  assert.deepEqual(page.saved, []);
  assert.deepEqual(plain(page.moves), [['load', QUESTION_URL]]);
});

test('a page whose question is gone says so in place of the tools', async () => {
  const page = prototypePage(PAGE_URL, { owner: [] });
  await page.settle();
  assert.match(page.pill(), /This prototype’s question is gone, so there is nothing to pick\./);
  assert.doesNotMatch(page.pill(), /data-ps="(note|check)"/);
});

// docs/adr/2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md
const rounds = [
  { n: 1, q: 'q0', url: 'prototype-snooze.html?q=q0', confirm: false, state: 'resolved' },
  { n: 1, q: 'q0c', url: 'prototype-snooze.html?q=q0c', confirm: true, state: 'resolved' },
  { n: 2, q: 'q1', url: 'prototype-snooze-2.html?q=q1', confirm: false, state: 'open' },
];

test("the viewer's round pill names the round it shows of the card's rounds, and only a card with an earlier round gets one", () => {
  assert.equal(text(ui.pagePill(rounds, 'q1')), 'Round 2 of 2 · earlier');
  assert.equal(text(ui.pagePill(rounds, 'q0')), 'Round 1 of 2 · earlier');
  assert.match(ui.pagePill(rounds, 'q1'), /data-ps-top="pages"/);
  assert.equal(ui.pagePill([rounds[2]], 'q1'), '');
  assert.equal(ui.pagePill(rounds, 'gone'), '');
  assert.equal(ui.pagePill(null, 'q1'), '');
});

test("the rounds sheet lists the card's rounds newest first, the one showing marked, each saying whether it is open or answered", () => {
  const sheet = ui.pageSheet({ ref: '#287', pages: rounds, here: 'q0' });
  assert.match(sheet, /<h3>Rounds on #287<\/h3>/);
  const rows = [...sheet.matchAll(/<button type="button" data-ps-page="([^"]+)">(.*?)<\/button>/g)].map(([, url, body]) => [url, text(body)]);
  assert.deepEqual(rows, [
    ['prototype-snooze-2.html?q=q1', 'Round 2 open'],
    ['prototype-snooze.html?q=q0c', 'Round 1 confirm answered'],
    ['prototype-snooze.html?q=q0', 'Round 1 · showing answered'],
  ]);
});

// docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md
// The rows of a pages sheet, each [its page, its words], the time a shown one ends with as <time>.
const rowsOf = (sheet) => [...sheet.matchAll(/data-ps-page="([^"]+)">(.*?)<\/button>/g)].map(([, url, body]) => [url, text(body).replace(/ (\S+, )?\S*\d+:\d\d.*$/, ' <time>')]);
test("shown prototypes join the list in time order, each reached from the newest, and the one open is found by its page", () => {
  const shown = [
    { url: 'prototype-menu.html', shown: true, title: 'The menu', at: '2026-12-22T10:00:00Z' },
    { n: 1, q: 'q1', url: 'prototype-menu-b.html?q=q1', confirm: false, state: 'resolved', at: '2026-12-22T11:00:00Z' },
    { url: 'prototype-menu-3.html', shown: true, title: 'The menu, wider', at: '2026-12-22T12:00:00Z' },
  ];
  assert.equal(text(ui.pagePill(shown, 'prototype-menu-3.html')), 'Shown prototype · earlier');
  assert.equal(text(ui.pagePill(shown, 'q1')), 'Round 1 of 1 · earlier');
  assert.equal(ui.pagePill([shown[0]], 'prototype-menu.html'), '');
  const sheet = (pages) => ui.pageSheet({ ref: '#287', pages, here: 'prototype-menu-3.html' });
  assert.match(sheet(shown), /<h3>Rounds and versions on #287<\/h3>/);
  assert.match(sheet([shown[0], shown[2]]), /<h3>Prototypes on #287<\/h3>/, 'neither is a version of the other');
  assert.deepEqual(rowsOf(sheet(shown)), [
    ['prototype-menu-3.html', 'The menu, wider · showing <time>'],
    ['prototype-menu-b.html?q=q1', 'Round 1 answered'],
    ['prototype-menu.html', 'The menu <time>'],
  ]);
});

// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
test("a prototype's versions are numbered among their own, and a round or another prototype listed with them never is", () => {
  const menu = { url: 'prototype-menu.html', shown: true, title: 'The menu', at: '2026-12-22T10:00:00Z' };
  const round = { n: 1, q: 'q1', url: 'prototype-menu-b.html?q=q1', confirm: false, state: 'resolved', at: '2026-12-22T11:00:00Z' };
  const wider = { url: 'prototype-menu-2.html', shown: true, title: 'The menu', at: '2026-12-22T12:00:00Z', replaces: 'prototype-menu.html' };
  const cart = { url: 'prototype-cart.html', shown: true, title: 'The cart', at: '2026-12-22T13:00:00Z' };
  const pages = [menu, round, wider, cart];
  assert.deepEqual(pages.map((p) => text(ui.pagePill(pages, p.q ?? p.url))), ['Version 1 of 2', 'Round 1 of 1 · earlier', 'Version 2 of 2', 'Shown prototype · earlier']);
  const sheet = (list) => ui.pageSheet({ ref: '#287', pages: list, here: menu.url });
  assert.deepEqual(rowsOf(sheet(pages)).map(([, words]) => words), ['The cart <time>', 'Version 2 · The menu <time>', 'Round 1 answered', 'Version 1 · The menu · showing <time>']);
  assert.match(sheet([menu, wider]), /<h3>Versions on #287<\/h3>/);
  assert.deepEqual(rowsOf(sheet([menu, wider])).map(([, words]) => words), ['Version 2 <time>', 'Version 1 · showing <time>'], 'alone, they need no title');
});

// A sideways swipe on the page, and ← and →, fired as a browser would.
async function swipeAndArrow(page) {
  const target = { closest: () => null, scrollWidth: 0, clientWidth: 0 };
  for (const [from, to] of [[300, 100], [100, 300]]) {
    await page.fire('document', 'touchstart', { touches: [{ clientX: from, clientY: 400 }], target });
    await page.fire('document', 'touchend', { changedTouches: [{ clientX: to, clientY: 400 }], target });
  }
  for (const key of ['ArrowRight', 'ArrowLeft']) await page.fire('document', 'keydown', { key, target });
}

// docs/adr/2026-12-31-1531-only-the-pill-changes-which-prototype-you-see.md
test('a swipe and ←/→ leave the design on screen, and the pill’s letters still switch', async () => {
  const page = prototypePage(PAGE_URL, { owner: [onCard(question)] });
  await page.settle();
  await swipeAndArrow(page);
  assert.deepEqual(page.rendered, ['A']);
  await page.tap('go', 'B');
  await swipeAndArrow(page);
  assert.deepEqual(page.rendered, ['A', 'B']);
});

test("the viewer is full bleed: its header hides, ✕ goes back the way the header's back arrow does, and a round in the sheet replaces the page", async () => {
  const page = prototypePage('https://mac.ts.net/orch/prototype-snooze-2.html?q=q1', { framed: true, owner: [onCard(question)], pages: rounds });
  await page.settle();
  assert.match(page.styles, /body > header\.top\s*\{[^}]*display:none/);
  const top = page.controls[1];
  assert.match(top.innerHTML, /Round 2 of 2 · earlier/);
  assert.match(top.innerHTML, /data-ps-top="close"[^>]*aria-label="Close"/);
  const click = (target) => page.listeners.filter((l) => l.target === top && l.type === 'click').forEach((l) => l.fn({ target: { closest: (sel) => target[sel] || null } }));
  click({ '[data-ps-top]': { dataset: { psTop: 'close' } } });
  assert.equal(page.backs(), 1);
  click({ '[data-ps-top]': { dataset: { psTop: 'pages' } } });
  assert.match(top.innerHTML, /Rounds on INT-1/);
  click({ '[data-ps-page]': { dataset: { psPage:'prototype-snooze.html?q=q0' } } });
  assert.deepEqual(plain(page.moves), [['app', 'https://mac.ts.net/orch/prototype-snooze.html?q=q0']]);
});

// docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md
test("a shown version's page, with no question, finds its card by its page for the Round pill, and its one option has no pill", async () => {
  const versions = [
    { url: 'prototype-menu.html', shown: true, title: 'The menu', at: '2026-12-22T10:00:00Z' },
    { url: 'prototype-menu-2.html', shown: true, title: 'The menu, wider', at: '2026-12-22T12:00:00Z', replaces: 'prototype-menu.html' },
  ];
  const page = prototypePage('https://mac.ts.net/orch/prototype-menu-2.html', { owner: [], pages: versions, prototypeOptions: { A: 'The menu, wider' } });
  await page.settle();
  assert.match(page.controls[1].innerHTML, /Version 2 of 2/);
  assert.equal(page.pill(), '');
});
