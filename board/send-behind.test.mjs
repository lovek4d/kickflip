// [A send waiting behind a failed one reads retrying](../docs/adr/2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md)
// The page's own outbox, thread and banner code over a board the test answers: what a send that waits behind a failed
// one reads, how a tap with words draws as its message and its line, and what one X takes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const fails = (fields) => () => { throw Object.assign(new Error('no'), fields); };
const offline = fails({ unreachable: true });
const KEY = 'w/A1';

// A page with card w/A1 in lane, its thread open. board.answer(kind, data) answers each send, by returning, throwing or
// never settling; board.posts lists them.
function pageOf({ lane = 'review', answer = /** @type {(kind: string, data: any) => any} */ (offline) } = {}) {
  let now = Date.parse('2026-12-30T12:00:00Z');
  class PageDate extends Date { constructor(/** @type {number | string} */ at = now) { super(at); } static now() { return now; } }
  const board = { answer, posts: /** @type {[string, any][]} */ ([]), back: /** @type {string[]} */ ([]) };
  const handlers = [];
  const msgs = { html: '' };
  const banner = { hidden: true };
  const box = { html: '', getBoundingClientRect: () => ({ height: 0 }) };
  const thread = { dataset: {}, querySelector: (s) => (s === '.msgs' ? msgs : null), querySelectorAll: () => [] };
  const stored = new Map();
  const seen = { visible: true };
  const onScreen = { getBoundingClientRect: () => ({ width: 10, height: 10, top: 1, bottom: 11, left: 1, right: 11 }), checkVisibility: () => seen.visible };
  const context = vm.createContext({
    Date: PageDate, AbortController, CSS: { escape: (s) => s }, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, innerWidth: 400, innerHeight: 800,
    document: { addEventListener() {}, hidden: false, visibilityState: 'visible' }, matchMedia: () => ({ matches: false }), setTimeout: () => 0, clearTimeout() {},
    window: {}, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
    BoardAttach: { onChange: () => () => {}, list: () => [], files: () => [], saved: () => [], move() {}, clear() {}, restore() {}, settled: async () => true }, BoardDialogs: { hold: () => {} },
    fetch: async () => ({ ok: true, json: async () => [] }),
  });
  for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-enums.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-try.js', 'ui-order.js', 'ui-card-actions.js', 'ui-threads.js', 'ui-markdown.js', 'ui-questions.js', 'ui-snapshot.js', 'app-sends.js']) vm.runInContext(read(file), context);
  const ui = context.BoardUI;
  ui.setHTML = (el, html) => { el.html = html; };
  const drafts = new Map();
  const state = { board: { items: [{ key: KEY, id: 'A1', kind: 'work', lane, title: 'Ship it', ref: 'T-1' }], ownerTopics: [] }, threadCache: new Map([[KEY, []]]), archived: { cards: [], linked: [] }, found: { cards: [] }, openItems: new Set([KEY]), link: 'online' };
  const parts = {
    state, root: { style: { removeProperty() {}, setProperty() {} } }, seen: {}, seenBefore: new Map(), answerSends: { held() {} },
    store: { get: (name, or) => stored.get(name) ?? or, set: (name, value) => { stored.set(name, value); } },
    site: { root: '/', url: (path) => path, send: null },
    $: (sel) => (sel.startsWith('[data-thread=') ? thread : sel === '#lateBanner' ? banner : sel === '#lateBanner .late-card' ? box : null),
    $$: () => [onScreen],
    on: (_, type, fn) => handlers.push([type, fn]),
    later: () => () => {},
    alive: () => true,
    linkDown: () => { state.link = 'offline'; },
    links: () => ({}),
    drawTap: (_, fn) => fn(),
    sentHere: (_, fn) => fn(),
    steady: (fn) => fn(),
    drafts: { text: (id) => drafts.get(id) ?? '', put: (id, text) => { drafts.set(id, text); } },
    send: async (kind, data) => {
      if (kind === 'take-back') { board.back.push(data.send); return board.answer(kind, data); }
      board.posts.push([kind, data]);
      return board.answer(kind, data);
    },
  };
  const B = /** @type {any} */ (new Proxy(parts, { get: (target, name) => (name in target ? target[name] : () => {}) }));
  context.BoardView = { part: (fn) => fn(B) };
  for (const file of ['app-outbox.js', 'app-threads.js', 'app-banner.js']) vm.runInContext(read(file), context);

  const entries = () => stored.get('outbox') ?? [];
  const click = async (mark) => {
    const target = { closest: (sel) => (sel === '[data-try], [data-unsend]' ? { dataset: mark, closest: () => true, matches: () => true } : null) };
    for (const [type, fn] of handlers) if (type === 'click') fn({ target, preventDefault() {} });
    await settle();
  };
  return {
    B, ui, board, seen, msgs, box, drafts, click, entries, state,
    async send(tap) { now += 1000; const id = B.enqueue(KEY, tap); await settle(); return id; },
    pass(seconds) { now += seconds * 1000; },
    states: () => Array.from(entries(), (m) => ui.stateOf(m).state),
    footer: () => ui.outgoing([{ key: KEY }], { outbox: entries(), sets: [], threads: new Map() })[0].outgoing?.state,
    draw() { delete thread.dataset.sig; B.repaintThread(KEY); return msgs.html; },
  };
}
// The thread's lines in the order drawn, each its words alone.
const words = (html) => html.split(/(?=<div class="(?:msg|pair)[ "])/).map((part) => part.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
const count = (html, re) => (html.match(re) || []).length;
const message = (text) => ({ text, intent: 'reply' });
const done = (text) => ({ kind: 'card-done', text });
const three = async (page) => [await page.send(message('Test')), await page.send(done('Looks good')), await page.send(message('One more'))];

test('offline, a message, a Done with words and another message all read retrying, and the Done has its line with one X for both', async () => {
  const page = pageOf();
  const [first, tap] = await three(page);
  assert.deepEqual(page.states(), ['retrying', 'retrying', 'retrying']);
  assert.equal(page.entries()[1].tries, undefined, 'the Done never made a try of its own');
  assert.equal(page.footer(), 'retrying');
  const html = page.draw();
  assert.equal(count(html, /retrying…/g), 3, 'each message says so, and the line by its icon');
  assert.match(html, /Marked done/);
  assert.match(html, new RegExp(`class="saving retrying" data-try="${tap}"`));
  assert.equal(count(html, /class="pair"/g), 1);
  assert.equal(count(html, /data-unsend=/g), 3, 'one X for each send');
  assert.match(html, new RegExp(`class="pair-end">.*data-unsend="${tap}"[^>]*title="Dismiss both: the text back in the box, Done undone"`));
  assert.deepEqual(words(html).map((line) => line.split(' ')[0]), ['You', 'You', 'Marked', 'You'], 'the line under its message');
  assert.ok(page.entries()[1].behind === first);
});

test('a send behind one still on its first try reads sending, with no X', async () => {
  const page = pageOf({ answer: () => new Promise(() => {}) });
  await three(page);
  assert.deepEqual(page.states(), ['sending', 'sending', 'sending']);
  const html = page.draw();
  assert.equal(count(html, /data-unsend=/g), 0);
  assert.equal(count(html, /sending…/g), 3);
  assert.equal(count(html, /class="pair"/g), 1);
});

test('a tap on the red mark of a waiting send tries the one it waits for, and they go in turn', async () => {
  const page = pageOf();
  const [, tap] = await three(page);
  page.board.answer = () => ({});
  const before = page.board.posts.length;
  await page.click({ try: tap });
  assert.deepEqual(page.board.posts.slice(before).map(([kind, data]) => [kind, data.text]), [['item-message', 'Test'], ['card-done', 'Looks good']]);
});

test('the X on the waiting pair takes back both its parts, and leaves the others', async () => {
  const page = pageOf();
  const [, tap] = await three(page);
  page.board.answer = (kind) => (kind === 'take-back' ? { taken: 'never' } : new Promise(() => {}));
  await page.click({ unsend: tap });
  assert.deepEqual(page.board.back, [tap]);
  assert.deepEqual(Array.from(page.entries(), (m) => m.text), ['Test', 'One more']);
  assert.doesNotMatch(page.draw(), /Marked done|Looks good/);
  assert.equal(page.drafts.get('item:w/A1'), 'Looks good');
});

test('a pair being taken back reads deleting over undoing, with no X', async () => {
  const page = pageOf();
  const tap = await page.send(done('Looks good'));
  page.board.answer = () => new Promise(() => {});
  await page.click({ unsend: tap });
  const html = page.draw();
  assert.equal(count(html, /class="pair"/g), 1);
  assert.match(html, /deleting…[\s\S]*undoing…/);
  assert.equal(count(html, /data-unsend=/g), 0);
});

test('once the board holds the message and not the tap, the line alone is unsent, with its own X', async () => {
  const page = pageOf();
  const tap = await page.send(done('Looks good'));
  page.state.threadCache.set(KEY, [{ ts: '2026-12-30T12:00:02.000Z', who: 'love', kind: 'item-message', text: 'Looks good', state: 'waiting', eventId: 'e1', saidWith: tap }]);
  const html = page.draw();
  assert.equal(count(html, /class="pair"/g), 0);
  assert.equal(count(html, /Looks good/g), 1);
  assert.match(html, new RegExp(`Marked done[\\s\\S]*data-unsend="${tap}"`));
});

test('one refused in the middle lets the rest go, and reads not sent over the reason, with one X', async () => {
  const page = pageOf({ answer: (kind) => (kind === 'card-done' ? fails({ status: 409, reason: 'T-1 is already in Done' })() : {}) });
  await three(page);
  assert.deepEqual(page.board.posts.map(([kind, data]) => [kind, data.text]), [['item-message', 'Test'], ['card-done', 'Looks good'], ['item-message', 'One more']]);
  assert.deepEqual(page.states(), ['refused']);
  const html = page.draw();
  assert.match(html, /<span class="not-sent">not sent<\/span>/);
  assert.equal(count(html, /refused: T-1 is already in Done/g), 1);
  assert.equal(count(html, /data-unsend=/g), 1);
  assert.equal(page.footer(), 'refused');
});

test('a Start on a Todo task has its line too, and a request is one message', async () => {
  const page = pageOf({ lane: 'todo' });
  await page.send({ intent: 'build', text: 'Keep it small' });
  await page.send({ kind: 'prototype-request', text: 'Two layouts' });
  const html = page.draw();
  assert.equal(count(html, /class="pair"/g), 1);
  assert.match(html, /Marked as staged/);
  assert.match(html, /Prototype requested/);
  const review = pageOf({ lane: 'review' });
  await review.send({ intent: 'build', text: 'Again' });
  assert.doesNotMatch(review.draw(), /Marked as staged|class="pair"/);
});

test('a waiting send is named in the banner with the one it waits for', async () => {
  const page = pageOf({ answer: fails({ status: 502 }) });
  await three(page);
  page.pass(20);
  page.B.renderLate();
  assert.equal(count(page.box.html, /class="late-row"/g), 3);
  assert.match(page.box.html, />Done · Ship it/);
});

test("once the board has both, the action's line stays under its message while that waits, and one alone keeps its place", () => {
  const { ui } = pageOf();
  const at = (n) => `2026-12-30T12:00:0${n}.000Z`;
  const said = (n, text, fields) => ({ ts: at(n), who: 'love', kind: 'item-message', text, state: 'waiting', eventId: `e${n}`, ...fields });
  const line = (n, text, fields) => ({ ts: at(n), who: 'love', kind: 'command', request: true, mark: text, text, ...fields });
  const order = (msgs) => ui.withReplies(msgs).map((m) => m.text);
  const msgs = [said(1, 'Test', { sendId: 'a' }), line(2, 'Bumped to top of lane', { sendId: 'z' }), said(3, 'Looks good', { saidWith: 'd' }), line(4, 'Marked done', { sendId: 'd' }),
    said(5, 'Keep it small', { sendId: 's' }), line(6, 'Marked as staged', { saidWith: 's' }), said(7, 'Later', { sendId: 'l' })];
  assert.deepEqual(order(msgs), ['Bumped to top of lane', 'Test', 'Looks good', 'Marked done', 'Keep it small', 'Marked as staged', 'Later']);
  const taken = msgs.map((m) => (m.text === 'Looks good' ? { ...m, state: 'working', placed: at(8) } : m));
  assert.deepEqual(order(taken).slice(0, 3), ['Bumped to top of lane', 'Marked done', 'Looks good'], 'taken up, the message moves and the line keeps its time');
});

test('a send in a shut fold is not on screen', () => {
  const page = pageOf();
  assert.equal(page.B.outbox.shown({ sendId: 'a', key: KEY }), true);
  page.seen.visible = false;
  assert.equal(page.B.outbox.shown({ sendId: 'a', key: KEY }), false);
});
