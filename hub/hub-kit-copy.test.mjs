import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tick = () => new Promise((r) => setImmediate(r));

// The board's load limit, opaque here: HubKit only hands it to B.later, which the test fires itself.
const LOAD_LIMIT = Symbol('load limit');

// HubKit.live in a bare context: pages maps a url to its saved {savedAt, body}; answer() is the hub's reply.
function setup({ shape = '1', pages = new Map(), answer }) {
  const status = { textContent: '' };
  const B = { $: (s) => (s === '#status' ? status : null), alive: () => true, on(..._args) {}, whileDown() {}, later: (..._args) => () => {}, loadTimeout: LOAD_LIMIT };
  const context = {
    document: { hidden: false, documentElement: { dataset: { shape } } },
    BoardUI: {
      statusLine: () => 'offline',
      pageCopy: {
        read: async (url) => pages.get(url) || null,
        saveAnswer: async (url, shape, data) => { pages.set(url, { savedAt: new Date().toISOString(), body: { shape, data } }); },
      },
    },
    fetch: async (u, o) => answer(o),
    console,
    AbortController,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'board/public/hub-kit.js'), 'utf8'), context);
  // HubKit.live over a view that holds what it last painted.
  const live = ({ url, paint, ...opts }) => {
    let last = null;
    return context.HubKit.live(B, { ...opts, answers: context.HubKit.answers(B, { url, shown: () => last, paint: (d) => { last = d; paint(d); }, toast() {} }) });
  };
  return { B, status, pages, live, context, HubKit: context.HubKit };
}
const ok = (data) => ({ ok: true, json: async () => data, headers: { get: () => null } });

test('the hub page paints its saved answer at once, then the live one, and saves each live answer with the shape', async () => {
  const pages = new Map([['/_hub/api/hub', { savedAt: new Date(Date.now() - 5 * 60000).toISOString(), body: { shape: '1', data: { n: 'saved' } } }]]);
  let release;
  const { status, live } = setup({ pages, answer: () => new Promise((r) => { release = () => r(ok({ n: 'live' })); }) });
  const painted = [];
  live({ url: '/_hub/api/hub', paint: (d) => painted.push(d) });
  await tick();
  assert.deepEqual(painted, [{ n: 'saved' }]);
  assert.equal(status.textContent, '5 min');
  release();
  await tick();
  assert.deepEqual(painted, [{ n: 'saved' }, { n: 'live' }]);
  assert.equal(status.textContent, 'now');
  assert.equal(JSON.stringify(pages.get('/_hub/api/hub').body), JSON.stringify({ shape: '1', data: { n: 'live' } }));
});

// docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md
test('the live answer paints while its copy never answers, and a copy that comes after it paints only when the hub stamped it higher', async () => {
  for (const [stamp, want] of /** @type {[number | null, number[]][]} */ ([[null, [5]], [4, [5]], [6, [5, 6]]])) {
    let handOver = () => {};
    const { status, live, context } = setup({ answer: async () => ok({ stamp: 5 }) });
    context.BoardUI.pageCopy.read = () => new Promise((resolve) => { handOver = () => resolve({ savedAt: new Date(Date.now() - 5 * 60000).toISOString(), body: { shape: '1', data: { stamp } } }); });
    const painted = [];
    live({ url: '/u', paint: (d) => painted.push(d.stamp) });
    await tick();
    assert.deepEqual(painted, [5]);
    if (stamp) handOver();
    await tick();
    assert.deepEqual([painted, status.textContent], [want, 'now']);
  }
});

// docs/adr/2026-12-22-1052-a-save-never-waits-for-its-copys-write.md
test("a save's button rests while its copy's write never answers, and a later change signal still draws", async () => {
  let stamp = 0;
  const { B, context, HubKit } = setup({ answer: async () => ok({ stamp: ++stamp }) });
  context.BoardUI.pageCopy.saveAnswer = () => new Promise(() => {});
  let resting = false;
  context.BoardUI.waitOn = (_control, work) => work.finally(() => { resting = true; });
  const painted = [];
  let last = null;
  const answers = HubKit.answers(B, { url: '/u', shown: () => last, paint: (d) => { last = d; painted.push(d.stamp); }, toast() {} });
  let changed = () => {};
  B.own = () => {};
  HubKit.live(B, { answers, signal: (fn) => { changed = fn; } });
  await tick();
  answers.save({}, '/_hub/settings/x', new URLSearchParams());
  await tick();
  assert.deepEqual([resting, answers.saving(), painted], [true, false, [1, 2]]);
  changed();
  await tick();
  assert.deepEqual(painted, [1, 2, 3]);
});

test("a saved answer the page can't draw doesn't stop the live one",async () => {
  const pages = new Map([['/u', { savedAt: new Date().toISOString(), body: { shape: '1', data: { n: 'saved' } } }]]);
  const { live } = setup({ pages, answer: async () => ok({ n: 'live' }) });
  const painted = [];
  const linked = [];
  live({ url: '/u', paint: (d) => { if (d.n === 'saved') throw new Error('old'); painted.push(d); }, linked: (on) => linked.push(on) });
  await tick();
  await tick();
  assert.deepEqual([painted, linked], [[{ n: 'live' }], [true]]);
});

test("a copy of another shape isn't painted, and a failed first load paints nothing over a copy", async () => {
  const stale = new Map([['/u', { savedAt: new Date().toISOString(), body: { shape: '0', data: { n: 'old' } } }]]);
  const a = setup({ pages: stale, answer: () => new Promise(() => {}) });
  const seen = [];
  a.live({ url: '/u', paint: (d) => seen.push(d) });
  await tick();
  assert.deepEqual(seen, []);

  const saved = new Map([['/u', { savedAt: new Date().toISOString(), body: { shape: '1', data: { n: 'saved' } } }]]);
  const b = setup({ pages: saved, answer: async () => { throw new Error('down'); } });
  const got = [];
  const linked = [];
  b.live({ url: '/u', paint: (d) => got.push(d), linked: (on) => linked.push(on) });
  await tick();
  await tick();
  assert.deepEqual(got, [{ n: 'saved' }]);
  assert.deepEqual(linked, [false]);
});

test('until the live answer is in, every button, checkbox and form submit is held except the reads', () => {
  const { B, HubKit } = setup({ answer: () => new Promise(() => {}) });
  const handlers = {};
  const toasts = [];
  B.root = {};
  B.toast = (m) => toasts.push(m);
  B.on = (_t, type, fn, capture) => { assert.equal(capture, true); handlers[type] = fn; };
  let waiting = true;
  HubKit.holdUntilLive(B, () => waiting);
  const tap = (type, target) => {
    const e = { type, target, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    handlers[type](e);
    return e.stopped && e.prevented;
  };
  // An element is the selector parts it matches; closest(list) answers whether any part of the list is among them.
  const el = (...parts) => ({ closest: (list) => (list.split(', ').some((p) => parts.includes(p)) ? {} : null) });
  assert.equal(tap('click', el('button')), true, 'any button, whatever its hook');
  assert.equal(tap('click', el('input[type="checkbox"]')), true);
  assert.equal(tap('click', el('select')), true);
  assert.equal(tap('submit', el()), true, 'any form submit');
  assert.equal(toasts.length, 4);
  for (const read of ['.top', '#sheet', 'a', 'summary', '[data-settings-open]', '[data-settings-dismiss]']) {
    assert.equal(tap('click', el('button', read)), false, read);
  }
  assert.equal(tap('submit', el('#sheet')), false, 'the New task box sends through the outbox');
  assert.equal(tap('click', el()), false, 'a tap on text is not a control');
  assert.equal(toasts.length, 4);
  assert.equal(tap('click', el('[data-dur-at]')), true, 'a pause’s Custom field, whose picker posts as it closes');
  waiting = false;
  assert.equal(tap('click', el('button')), false);
  assert.equal(tap('submit', el()), false);
  const [live, saved] = [el('button'), el('button')];
  HubKit.holdUntilLive(B, (target) => target === saved);
  assert.deepEqual([tap('click', live), tap('click', saved)], [false, true], 'a page can hold part by part');
});

test("a hub load nothing answers is aborted at the board's load limit, ending as offline so the next load goes out", async () => {
  const timers = [];
  const { B, status, live } = setup({
    answer: (o) => new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(new Error('aborted')))),
  });
  B.later = (ms, fn) => { timers.push({ ms, fn }); return () => {}; };
  const painted = [];
  const linked = [];
  const load = live({ url: '/u', paint: (d) => painted.push(d), linked: (on) => linked.push(on) });
  await tick();
  assert.deepEqual(timers.map((t) => t.ms), [LOAD_LIMIT]);
  assert.deepEqual(linked, []);
  timers[0].fn();
  await tick();
  assert.deepEqual(linked, [false]);
  assert.deepEqual(painted, [null]);
  assert.equal(status.innerHTML, 'offline');
  assert.equal(typeof load, 'function');
});
