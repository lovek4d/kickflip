// [A send waiting behind a failed one reads retrying](../docs/adr/2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md)
// [A task's sends go in the order written](../docs/adr/2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)
// The page's own outbox, thread and banner code over a board the test answers: what goes before what, what a send that
// waits behind a failed one reads, how a tap with words draws as its message and its line, what one X takes back, and
// where a line with its written time draws.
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
// never settling; board.posts lists them, and board.made the time each said it was written. sheet: with the board's
// questions sheet, whose answers have an outbox of their own.
function pageOf({ lane = 'review', sheet = false, answer = /** @type {(kind: string, data: any) => any} */ (offline) } = {}) {
  let now = Date.parse('2026-12-30T12:00:00Z');
  class PageDate extends Date { constructor(/** @type {number | string} */ at = now) { super(at); } static now() { return now; } }
  const board = { answer, posts: /** @type {[string, any][]} */ ([]), made: /** @type {string[]} */ ([]), back: /** @type {string[]} */ ([]), settings: /** @type {[string, string | undefined, string | undefined][]} */ ([]) };
  const dialog = { open: false, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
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
  for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-enums.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-try.js', 'ui-order.js', 'ui-card-actions.js', 'ui-threads.js', 'ui-markdown.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'ui-questions.js', 'ui-snapshot.js']) vm.runInContext(read(file), context);
  const ui = context.BoardUI;
  ui.setHTML = (el, html) => { el.html = html; };
  // The sheet's own gestures, which this dialog has none of.
  ui.swipeToDismiss = () => {};
  ui.wireAnswerForm = () => {};
  ui.onBackdrop = () => false;
  const drafts = new Map();
  const state = { board: { items: [{ key: KEY, id: 'A1', kind: 'work', lane, title: 'Ship it', ref: 'T-1' }], ownerTopics: [] }, threadCache: new Map([[KEY, []]]), archived: { cards: [], linked: [] }, found: { cards: [] }, openItems: new Set([KEY]), link: 'online' };
  const parts = {
    state, root: { style: { removeProperty() {}, setProperty() {} } }, seen: {}, seenBefore: new Map(), answerSends: { held() {}, flush() {} },
    store: { get: (name, or) => stored.get(name) ?? or, set: (name, value) => { stored.set(name, value); } },
    site: { root: '/', url: (path) => path, send: null },
    atUnmount: () => {}, keepSheet: () => {},
    $: (sel) => (sel.startsWith('[data-thread=') ? thread : sel === '#lateBanner' ? banner : sel === '#lateBanner .late-card' ? box : sel === '#questionsSheet' ? dialog : null),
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
    send: async (kind, data, _answered, { made, setting } = /** @type {{made?: string, setting?: string}} */ ({})) => {
      board.settings.push([kind, setting, made]);
      if (kind === 'take-back') { board.back.push(data.send); return board.answer(kind, data); }
      board.posts.push([kind, data]);
      board.made.push(made);
      return board.answer(kind, data);
    },
  };
  const B = /** @type {any} */ (new Proxy(parts, { get: (target, name) => (name in target ? target[name] : () => {}) }));
  context.BoardView = { part: (fn) => fn(B) };
  ui.questionDrafts.use(parts.site);
  for (const file of ['app-outbox.js', 'app-threads.js', 'app-banner.js', ...(sheet ? ['app-questions-sheet.js'] : [])]) vm.runInContext(read(file), context);

  const entries = () => stored.get('outbox') ?? [];
  const answers = () => stored.get(ui.ANSWER_OUTBOX) ?? [];
  const click = async (mark) => {
    const target = { closest: (sel) => (sel === '[data-try], [data-unsend]' ? { dataset: mark, closest: () => true, matches: () => true } : null) };
    for (const [type, fn] of handlers) if (type === 'click') fn({ target, preventDefault() {} });
    await settle();
  };
  return {
    B, ui, board, seen, msgs, box, drafts, click, entries, answers, state,
    async send(tap, key = KEY) { now += 1000; const id = B.enqueue(key, tap); await settle(); return id; },
    // A set of answers on the task as the sheet's Send leaves it in the answer outbox.
    async answer(sendId) {
      now += 1000;
      B.outbox.keep(ui.ANSWER_OUTBOX, [...answers(), { sendId, topic: `item:${KEY}`, key: KEY, ts: new PageDate().toISOString(), text: 'Question 1 · Which?\n→ Yes', answers: [{ id: 'q1', choice: 'A', sendId }] }]);
      B.resendAnswers();
      await settle();
    },
    // The board is back in reach.
    async online() { state.link = 'online'; B.linkChanged(); await settle(); },
    said: () => board.posts.map(([kind, data]) => data.text ?? kind),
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
  assert.deepEqual(page.board.posts.slice(before).map(([kind, data]) => [kind, data.text]), [['item-message', 'Test'], ['card-done', 'Looks good'], ['item-message', 'One more']]);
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

test('sends written offline on a task go once the one before has landed, each once, in the order and with the times written', async () => {
  const page = pageOf();
  const ids = [await page.send(message('Test')), await page.send(message('Mostly works')), await page.send({ kind: 'card-bump' }), await page.send(message('Lastly'))];
  assert.deepEqual(page.said(), ['Test'], 'only the first has tried');
  const written = Array.from(page.entries(), (m) => m.ts);
  page.board.answer = () => ({});
  await page.online();
  assert.deepEqual(page.board.posts.slice(1).map(([, data]) => data.sendId), ids);
  assert.deepEqual(page.board.made, [written[0], ...written]);
  assert.equal(page.entries().length, 0);
});

test("another task's sends never wait", async () => {
  const page = pageOf({ answer: (_, data) => (data.key === KEY ? offline() : {}) });
  await page.send(message('Stuck here'));
  await page.send(message('Behind it'));
  await page.send(message('Elsewhere'), 'w/A2');
  assert.deepEqual(page.said(), ['Stuck here', 'Elsewhere']);
});

test('one taken back lets the rest go while its take-back is still on its way', async () => {
  const page = pageOf();
  const first = await page.send(message('Test'));
  await page.send(message('One more'));
  assert.deepEqual(page.said(), ['Test']);
  page.board.answer = (kind) => (kind === 'take-back' ? new Promise(() => {}) : {});
  await page.click({ unsend: first });
  assert.deepEqual(page.said(), ['Test', 'One more']);
  assert.deepEqual(Array.from(page.entries(), (m) => [m.text, m.back]), [['Test', true]]);
});

test('chips let go as the owner leaves go side by side, as nothing would send them later', async () => {
  const page = pageOf({ answer: () => new Promise(() => {}) });
  const held = (tag) => ({ kind: 'card-tag', fields: { tag, remove: true }, heldUntil: Date.parse('2026-12-30T13:00:00Z') });
  const ids = [await page.send(held('one')), await page.send(held('two'))];
  page.B.sendHeld(ids, { atOnce: true });
  await settle();
  assert.deepEqual(page.board.posts.map(([, data]) => data.tag), ['one', 'two']);
});

// [An old tap on a task never undoes a newer one](../docs/adr/2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md)
test('each tap names what it sets, and a message nothing', async () => {
  const page = pageOf({ answer: () => ({}) });
  const taps = [message('Test'), done(''), { intent: 'build' }, { kind: 'card-unbump' }, { kind: 'card-tag', fields: { tag: 'Slow CI', on: true } }, { kind: 'tag-archive', fields: { tag: 'Slow CI', on: true } },
    { kind: 'card-relate', fields: { other: 'w/B1', on: true } }, { kind: 'card-block', fields: { dep: 'w/B1', on: true } }, { kind: 'card-block', fields: { until: 'it ships', on: true } }];
  for (const tap of taps) await page.send(tap);
  assert.deepEqual(page.board.settings.map(([, setting]) => setting), [undefined, 'w/A1 state', 'w/A1 state', 'w/A1 bump', 'w/A1 tag slow ci', 'archive slow ci', 'w/A1 relate w/B1', 'w/A1 blocker w/B1', 'w/A1 state']);
});

test('a tap the board dropped as an older one leaves the page quietly, its line with it', async () => {
  const page = pageOf({ answer: () => ({ id: null, already: 'changed' }) });
  await page.send(done(''));
  assert.deepEqual(page.states(), []);
  assert.doesNotMatch(page.draw(), /Marked done/);
});

test("a tap is stamped past the latest time the board told of, and its X says what it was on and when", async () => {
  const page = pageOf();
  page.ui.heardOf({ headers: { get: () => '2026-12-30T12:30:00.000Z' } });
  const tap = await page.send({ kind: 'card-bump' });
  assert.equal(page.entries()[0].ts, '2026-12-30T12:30:00.001Z');
  await page.click({ unsend: tap });
  assert.deepEqual(page.board.settings.at(-1), ['take-back', 'w/A1 bump', '2026-12-30T12:30:00.002Z']);
});

test("a removal whose page was gone as its time came was made then, not when the next page let it go", async () => {
  const page = pageOf({ answer: () => new Promise(() => {}) });
  const id = await page.send({ kind: 'card-tag', fields: { tag: 'one', on: false }, heldUntil: Date.parse('2026-12-30T12:00:09Z') });
  page.pass(600);
  page.B.sendHeld([id]);
  assert.equal(page.entries()[0].ts, '2026-12-30T12:00:09.000Z');
});

test('an answer on a task waits for the message before it, reading as it does, and a later message waits for the answer', async () => {
  const page = pageOf({ sheet: true });
  await page.send(message('Test'));
  await page.answer('set-1');
  await page.send(message('After'));
  assert.deepEqual(page.said(), ['Test']);
  assert.deepEqual(Array.from(page.answers(), (m) => page.ui.stateOf(m).state), ['retrying']);
  assert.deepEqual(page.states(), ['retrying', 'retrying']);
  page.board.answer = () => ({});
  await page.online();
  assert.deepEqual(page.said(), ['Test', 'Test', 'owner-answers', 'After']);
  assert.equal(page.board.made[2], '2026-12-30T12:00:02.000Z');
  assert.deepEqual([page.entries().length, page.answers().length], [0, 0]);
});

test('a tap on the red mark of an answer waiting for a message tries the message', async () => {
  const page = pageOf({ sheet: true });
  await page.send(message('Test'));
  await page.answer('set-1');
  page.board.answer = () => ({});
  await page.click({ try: 'set-1' });
  assert.deepEqual(page.said(), ['Test', 'Test', 'owner-answers']);
});

test('a line draws where and when it was written, not when it arrived', () => {
  const { ui } = pageOf();
  const line = (at, text, fields = {}) => ({ ts: `2026-12-30T${at}:00.000Z`, who: 'claude', kind: 'status', text, ...fields });
  const msgs = [line('12:00', 'Meanwhile'), line('18:51', 'Marked done', { who: 'love', kind: 'command', request: true, made: '2026-12-30T10:46:00.000Z' })];
  assert.deepEqual(Array.from(ui.withReplies(msgs), (m) => [m.text, m.ts]), [['Marked done', '2026-12-30T10:46:00.000Z'], ['Meanwhile', '2026-12-30T12:00:00.000Z']]);
});
