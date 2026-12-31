// [A read mark goes by the shared retries](../docs/adr/2026-12-31-1113-a-read-mark-goes-by-the-shared-retries-and-one-rule-says-what-is-unread.md)
// What becomes of a read mark the board hasn't taken (public/app-outbox.js), in the page's own code over a clock the test
// moves: it goes by the shared retries, quietly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
const at = (n) => `2026-12-31T10:0${n}:00.000Z`;
const ok = async () => ({ ok: true, status: 200 });
const failed = async () => ({ ok: false, status: 500 });

// A page over the browser's storage stored, which a reload keeps. board.answer() answers each api/read post as fetch
// does; posts lists each as [second, its marks].
function pageOf({ stored = new Map(), answer = ok } = {}) {
  let now = 0;
  /** @type {any[]} */
  let timers = [];
  class PageDate extends Date { constructor(/** @type {number | string} */ time = now) { super(time); } static now() { return now; } }
  const later = (ms, fn) => { const t = { at: now + ms, fn }; timers.push(t); return t; };
  const board = { answer };
  const posts = [];
  const context = vm.createContext({ Date: PageDate, AbortController, CSS: { escape: (s) => s }, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true },
    setTimeout: (fn, ms) => later(ms, fn), clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    document: { hidden: false, addEventListener() {} },
    fetch: async (url, opts) => { posts.push([now / 1000, JSON.parse(opts.body).marks]); return board.answer(); } });
  for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-enums.js', 'ui-requests.js', 'ui.js', 'app-sends.js']) vm.runInContext(read(file), context);
  const state = { link: 'online' };
  const down = [];
  const B = /** @type {any} */ ({
    state, seen: {}, later, on: () => {}, $$: () => [], alive: () => true, linkDown: () => { down.push(now); state.link = 'offline'; },
    store: { get: (name, or) => (stored.has(name) ? JSON.parse(stored.get(name)) : or), set: (name, value) => { stored.set(name, JSON.stringify(value)); } },
    site: { url: (path) => path },
  });
  context.BoardView = { part: (fn) => fn(B) };
  vm.runInContext(read('app-outbox.js'), context);
  return {
    B, ui: context.BoardUI, board, posts, down,
    now: () => now,
    stored: () => [...stored.values()].flatMap((v) => JSON.parse(v)),
    async mark(marks) { B.outbox.sendRead(marks); await settle(); },
    async pass(seconds) {
      const end = now + seconds * 1000;
      for (let t = timers.sort((a, b) => a.at - b.at)[0]; t && t.at <= end; t = timers.sort((a, b) => a.at - b.at)[0]) {
        now = Math.max(now, t.at);
        timers = timers.filter((x) => x !== t);
        t.fn();
        await settle();
      }
      now = end;
    },
  };
}
const marksOf = (page) => page.posts.map(([, marks]) => ({ ...marks }));

test('a read mark the board did not take goes again by itself until it does, and marks nothing on the page', async () => {
  const answers = [failed, async () => ({ ok: false, status: 503 }), () => Promise.reject(new TypeError('Failed to fetch'))];
  const page = pageOf({ answer: () => (answers.shift() ?? ok)() });
  await page.mark({ 'w/A1': at(1) });
  await page.pass(300);
  assert.deepEqual(page.posts.map(([s]) => s), [0, 1, 3, 7], 'off screen, as it has no line, the gap doubles');
  assert.deepEqual(marksOf(page), Array(4).fill({ 'w/A1': at(1) }));
  assert.deepEqual([page.stored(), page.down, page.B.outbox.outbox().length], [[], [], 0]);
});

test('later marks join the one unsent entry, the newest of each task, and go after the try that is out', async () => {
  /** @type {(v: any) => void} */
  let answer = () => {};
  const page = pageOf({ answer: () => new Promise((resolve) => { answer = resolve; }) });
  await page.mark({ 'w/A1': at(1) });
  await page.mark({ 'w/A1': at(2), 'w/A2': at(2) });
  await page.mark({ 'w/A2': at(3) });
  assert.equal(page.posts.length, 1);
  assert.deepEqual(page.stored().map((m) => m.marks), [{ 'w/A1': at(2), 'w/A2': at(3) }]);
  answer({ ok: true });
  await settle();
  assert.deepEqual(marksOf(page), [{ 'w/A1': at(1) }, { 'w/A1': at(2), 'w/A2': at(3) }]);
  answer({ ok: true });
  await settle();
  assert.deepEqual([page.posts.length, page.stored()], [2, []]);
});

test('a read mark still unsent is kept over a reload: the next page shows it read and sends it', async () => {
  const stored = new Map();
  await pageOf({ stored, answer: failed }).mark({ 'w/A1': at(1) });
  const next = pageOf({ stored });
  assert.deepEqual({ ...next.B.seen }, { 'w/A1': at(1) });
  next.B.resendReads();
  await settle();
  assert.deepEqual([marksOf(next), next.stored()], [[{ 'w/A1': at(1) }], []]);
});

test('a read mark never takes the one try a board out of reach gets, so it holds no message, and goes once the board is back', async () => {
  // → the seconds a message's tries go at on a page out of reach, with a read mark unsent before it or none.
  async function triesOf(withMark) {
    const page = pageOf({ answer: () => Promise.reject(new TypeError('Failed to fetch')) });
    page.B.state.link = 'offline';
    if (withMark) await page.mark({ 'w/A1': at(1) });
    await page.pass(100);
    const tries = [];
    let entries = [{ sendId: 'm1', ts: new Date(200_000).toISOString() }];
    const sends = page.ui.outboxSends({ clock: page.B.outbox.clock, entries: () => entries, save: (list) => { entries = list; }, next: (lane, fresh) => entries.filter(fresh), laneOf: () => 'all',
      post: async () => { tries.push(Math.round(page.now() / 1000)); throw Object.assign(new Error('no'), { unreachable: true }); },
      takeBack: async () => null, sent() {}, gone() {}, refused() {}, changed() {}, alive: () => true, unreachable: () => {} });
    sends.flush('all');
    await settle();
    await page.pass(60);
    return { page, tries };
  }
  const alone = await triesOf(false);
  const beside = await triesOf(true);
  assert.deepEqual(beside.tries, alone.tries);
  const before = beside.page.posts.length;
  assert.ok(before > 1, 'the mark still tries on its own times');
  beside.page.board.answer = ok;
  beside.page.B.state.link = 'online';
  beside.page.B.outbox.clock.all();
  await settle();
  assert.deepEqual([beside.page.posts.length, beside.page.stored()], [before + 1, []]);
});
