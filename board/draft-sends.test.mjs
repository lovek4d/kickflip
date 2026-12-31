// [A draft is kept on the device until its server answers](../docs/adr/2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md)
// The one sender of drafts (public/draft-sends.js) under its three savers, a reply's or New task's box, a question's note
// and a form's fields, over the server's own store (shared/drafts.mjs), with no browser. Devices over one store are the
// owner's, and a device's kept is its browser's storage, which a reload keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { answerDrafts, readDrafts } from '../shared/drafts.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const START = Date.now() - 3_600_000;
const ROOT = 'https://mac.ts.net/shop';
const REPLY = 'item:w/T1';
const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));

// A page of a device, its clock starting at clock. pass(ms) moves it, running the timers as they come due. down cuts it
// off, and hang leaves its requests with no answer. boxes are the ids of the text boxes it draws.
function page(site, { clock = START, kept = new Map(), boxes = [REPLY, 'ask'], down = false } = {}) {
  let now = clock;
  const out = new Set();
  let timers = [];
  const heard = new Map();
  const listen = (type, fn) => heard.set(type, [...(heard.get(type) ?? []), fn]);
  const p = { down, hang: false, posts: [], kept };
  class PageDate extends Date { constructor(at = now) { super(at); } static now() { return now; } }
  const document = { hidden: false, activeElement: null, addEventListener: listen, documentElement: {} };
  const attached = new Map();
  const attachHeard = [];
  const running = new Set();
  const context = vm.createContext({ Date: PageDate, document, AbortController, CSS: { escape: (s) => s }, addEventListener: listen, matchMedia: () => ({ matches: false, addEventListener() {} }),
    location: { hostname: 'h', host: 'h' }, navigator: { onLine: true },
    setTimeout: (fn, ms) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { timers = timers.filter((t) => t !== timer); },
    localStorage: { get length() { return kept.size; }, key: (i) => [...kept.keys()][i] ?? null, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    BoardAttach: {
      files: (id) => attached.get(id) ?? [], busy: (id) => running.has(id), clear: (id) => attached.delete(id), restore: (id, files) => attached.set(id, files),
      onChange: (fn) => { attachHeard.push(fn); return () => attachHeard.splice(attachHeard.indexOf(fn), 1); },
      settled: (id) => new Promise((resolve) => { p.uploaded = (file) => { running.delete(id); attached.set(id, [file]); resolve(true); }; }),
    },
    fetch: async (/** @type {string} */ _url, { method = 'GET', body = '', signal = /** @type {any} */ (null), keepalive = false } = {}) => {
      if (method === 'POST') p.posts.push({ ...JSON.parse(body), keepalive });
      if (p.hang) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
      if (p.down) throw new TypeError('Failed to fetch');
      const saving = answerDrafts(site, method === 'POST' ? async () => JSON.parse(body) : null);
      out.add(saving);
      const [status, answer] = await saving.finally(() => out.delete(saving));
      return { ok: status === 200, status, json: async () => structuredClone(answer) };
    } });
  for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-enums.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'draft-box.js', 'app-sends.js', 'draft-sends.js', 'form-drafts.js', 'ui-questions.js', 'drafts.js']) vm.runInContext(read(file), context);
  const ui = context.BoardUI;
  // Until the store has answered every request made and the page has made no more.
  const settle = async () => { do { await Promise.all(out); for (let i = 0; i < 6; i++) await new Promise(setImmediate); } while (out.size); };

  const drawn = new Map();
  const handlers = [];
  const B = { site: { root: ROOT }, state: { landed: false }, root: {}, store: { get: (_, or) => or, remove() {} },
    $: (sel) => drawn.get(/\[data-composer="(.+)"\]/.exec(sel)[1]) ?? null, on: (_, type, fn) => handlers.push([type, fn]), own() {} };
  const fire = (type, target) => { for (const [t, fn] of handlers) if (t === type) fn({ target }); };
  B.drafts = context.BoardDrafts.create(B);
  for (const id of boxes) drawn.set(id, { tagName: 'TEXTAREA', value: B.drafts.text(id), closest: () => ({ dataset: { composer: id } }), blur() {} });
  ui.questionDrafts.use(B.site);
  const leaveQuestions = ui.questionDrafts.withFiles(ROOT);

  return Object.assign(p, {
    ui, settle, leaveQuestions,
    box: (id) => drawn.get(id).value,
    type(id, text) { drawn.get(id).value = text; fire('input', drawn.get(id)); },
    // Focus into the box, and out of it to elsewhere.
    focus(id) { document.activeElement = drawn.get(id); },
    async leaveBox(id) { document.activeElement = null; fire('focusout', drawn.get(id)); await settle(); },
    files: (id) => plain(attached.get(id) ?? []),
    uploading(id) { running.add(id); for (const fn of attachHeard) fn(id); },
    // Send, its message taken by the outbox.
    async send(id) { await B.drafts.send(id, drawn.get(id), () => drawn.get(id), async () => {}); },
    async pass(ms) {
      for (const end = now + ms; ;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) { now = end; break; }
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.fn();
        // The store answers in real time, which the page's clock waits for.
        await settle();
      }
    },
    async leave() { document.hidden = true; for (const type of ['visibilitychange', 'pagehide']) for (const fn of heard.get(type) ?? []) fn(); await settle(); },
    async online() { p.down = false; for (const fn of heard.get('online')) fn(); await settle(); },
    async load() {
      B.state.landed = true;
      const drafts = await readDrafts(site);
      B.drafts.take(drafts);
      ui.questionDrafts.take(drafts);
      ui.formDrafts.take(ROOT, drafts);
      await settle();
    },
  });
}
const reload = (site, from, how = {}) => page(site, { kept: from.kept, clock: START + 600_000, ...how });

test('a message sent with no signal leaves its box empty over a reload, here and on another device', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.type(REPLY, 'ship it');
  await phone.pass(1000);
  assert.equal((await readDrafts(site))[REPLY].text, 'ship it');
  phone.down = true;
  await phone.send(REPLY);
  await phone.pass(5000);
  const back = reload(site, phone, { down: true });
  await back.load();
  assert.equal(back.box(REPLY), '', "the board's older draft stays out of it");
  await back.online();
  assert.equal((await readDrafts(site))[REPLY].text, '');
  assert.equal(back.kept.size, 0, 'what the server answered for leaves the device');
  const mac = page(site);
  await mac.load();
  assert.equal(mac.box(REPLY), '');
});

test('what is typed with no signal in a reply, a form and a question is there after a reload, before any answer, and reaches the board by itself', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.down = true;
  phone.type(REPLY, 'half a reply');
  phone.ui.formDrafts.open(ROOT, 'form:rename', () => {}).set('name', 'Skate Park');
  phone.ui.setDraft('q1', { choice: 'A', note: 'because' });
  await phone.pass(3000);
  const back = reload(site, phone, { down: true });
  assert.equal(back.box(REPLY), 'half a reply');
  assert.deepEqual([plain(back.ui.formDrafts.ids(ROOT)), plain(back.ui.formDrafts.open(ROOT, 'form:rename', () => {}).fields())], [['form:rename'], { name: 'Skate Park' }]);
  assert.deepEqual(plain(back.ui.getDraft('q1')), { choice: 'A', note: 'because' });
  await back.pass(20_000);
  assert.deepEqual(await readDrafts(site), {});
  back.down = false;
  await back.pass(60_000);
  const drafts = await readDrafts(site);
  assert.deepEqual([drafts[REPLY].text, drafts['form:rename'].fields, drafts['q:q1'].text, drafts['q:q1'].choice], ['half a reply', { name: 'Skate Park' }, 'because', 'A']);
  assert.equal(back.kept.size, 0);
  const { length } = back.posts;
  await back.pass(120_000);
  assert.equal(back.posts.length, length, 'and nothing more is sent');
});

test('words still in the pause as the page is dropped are kept', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.type('ask', 'a new task');
  assert.equal(phone.posts.length, 0);
  assert.equal(reload(site, phone).box('ask'), 'a new task');
});

test("another device's newer words win over what this one kept, once it is back, in a reply, a form and a note; a field it alone changed stays", async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.down = true;
  phone.type(REPLY, 'from the phone');
  const form = phone.ui.formDrafts.open(ROOT, 'form:new-board', () => {});
  form.set('name', 'Phone');
  form.set('purpose', 'Only here');
  phone.ui.setDraft('q1', { choice: 'A', note: 'phone' });
  await phone.pass(2000);
  const mac = page(site, { clock: START + 60_000 });
  mac.type(REPLY, 'from the Mac');
  mac.ui.formDrafts.open(ROOT, 'form:new-board', () => {}).set('name', 'Mac');
  mac.ui.setDraft('q1', { note: 'mac' });
  await mac.pass(1000);
  const back = reload(site, phone);
  await back.load();
  await back.pass(1000);
  assert.equal(back.box(REPLY), 'from the Mac');
  assert.deepEqual(plain(back.ui.formDrafts.open(ROOT, 'form:new-board', () => {}).fields()), { name: 'Mac', purpose: 'Only here' });
  assert.deepEqual(plain(back.ui.getDraft('q1')), { choice: 'A', note: 'mac' });
  assert.equal((await readDrafts(site))[REPLY].text, 'from the Mac');
});

test('a box emptied with no signal and left is a change like any other: it stays empty over an older answer, a failed save and a late one', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.focus(REPLY);
  phone.type(REPLY, 'never mind');
  await phone.pass(1000);
  phone.down = true;
  phone.type(REPLY, '');
  await phone.leaveBox(REPLY);
  await phone.pass(2000);
  await phone.load();
  assert.equal(phone.box(REPLY), '');
  await phone.online();
  await phone.load();
  assert.deepEqual([phone.box(REPLY), (await readDrafts(site))[REPLY].text], ['', '']);
});

test("a box typed in and emptied within the pause stays empty as it is left, though another device's draft arrived meanwhile", async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.focus(REPLY);
  phone.type(REPLY, 'x');
  const mac = page(site, { clock: START - 1000 });
  mac.type(REPLY, 'from the Mac');
  await mac.pass(1000);
  await phone.load();
  phone.type(REPLY, '');
  await phone.leaveBox(REPLY);
  await phone.pass(2000);
  assert.deepEqual([phone.box(REPLY), (await readDrafts(site))[REPLY].text], ['', '']);
});

test("what a send took of a question's pick and note is emptied as of when it was picked or typed, so another device's newer words stay", async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.ui.setDraft('q1', { choice: 'A', note: 'sent words ' });
  await phone.pass(1000);
  const typed = (await readDrafts(site))['q:q1'].times;
  phone.ui.questionDrafts.taken('q1', { choice: 'A', note: 'sent words' });
  await phone.pass(1000);
  const kept = (await readDrafts(site))['q:q1'];
  assert.deepEqual([kept.text, kept.choice, plain(phone.ui.getDraft('q1'))], ['', undefined, {}]);
  assert.deepEqual([Date.parse(kept.times.text), Date.parse(kept.times.choice)], [Date.parse(typed.text) + 1, Date.parse(typed.choice) + 1]);

  phone.ui.setDraft('q1', { choice: 'B', note: 'sent' });
  await phone.pass(1000);
  const mac = page(site, { clock: START + 60_000 });
  await mac.load();
  mac.ui.setDraft('q1', { choice: 'B', note: 'newer, on the Mac' });
  await mac.pass(1000);
  await phone.load();
  phone.ui.questionDrafts.taken('q1', { choice: 'B', note: 'sent' });
  await phone.pass(1000);
  assert.deepEqual(plain(phone.ui.getDraft('q1')), { note: 'newer, on the Mac' });
  assert.equal((await readDrafts(site))['q:q1'].text, 'newer, on the Mac');
});

test('a save that gets no answer gives up at the time limit of any send, and goes again with what was typed since', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.hang = true;
  phone.type(REPLY, 'one');
  await phone.pass(1000);
  phone.type(REPLY, 'one two');
  await phone.pass(2000);
  assert.deepEqual(phone.posts.map((d) => d.text), ['one']);
  phone.hang = false;
  await phone.pass(20_000);
  assert.equal((await readDrafts(site))[REPLY].text, 'one two');
  assert.equal(phone.kept.size, 0);
});

test('what was typed while a save was out goes after it, and a page being left sends it at once, beside that save', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  phone.hang = true;
  phone.type(REPLY, 'one');
  await phone.pass(1000);
  phone.type(REPLY, 'one two');
  phone.hang = false;
  await phone.leave();
  assert.deepEqual(phone.posts.map((d) => [d.text, d.keepalive]), [['one', false], ['one two', true]], 'once, though the page tells of it twice');
  assert.equal((await readDrafts(site))[REPLY].text, 'one two');
  assert.equal(phone.kept.size, 0);
});

test('two tabs of one browser keep both their changes to a draft, and an answer to one leaves the other', async () => {
  const site = tempDir('draft-sends-');
  const kept = new Map();
  const [one, two] = [START, START + 10].map((clock) => page(site, { kept, clock, down: true }));
  one.ui.setDraft('q1', { choice: 'A' });
  two.ui.setDraft('q1', { note: 'why' });
  await one.pass(1000);
  const left = () => plain(reload(site, one, { down: true }).ui.getDraft('q1'));
  assert.deepEqual(left(), { choice: 'A', note: 'why' });
  await one.online();
  assert.deepEqual(left(), { note: 'why' });
});

test("a question's file that finishes uploading after its page is left joins its draft, with no signal too", async () => {
  const site = tempDir('draft-sends-');
  const shot = { name: 'shot.png', url: 'uploads/1-shot.png', type: 'image/png', size: 3 };
  const phone = page(site);
  phone.ui.setDraft('q1', { note: 'see this' });
  await phone.pass(1000);
  phone.uploading('q:q1');
  phone.leaveQuestions();
  phone.down = true;
  phone.uploaded(shot);
  await phone.settle();
  const back = reload(site, phone);
  assert.deepEqual(back.files('q:q1'), [shot]);
  await back.load();
  await back.pass(1000);
  const { text, files } = (await readDrafts(site))['q:q1'];
  assert.deepEqual([text, files.map((f) => f.url)], ['see this', [shot.url]]);
});

test('a save the server refuses is dropped, its words staying in the form', async () => {
  const site = tempDir('draft-sends-');
  const phone = page(site);
  const form = phone.ui.formDrafts.open(ROOT, 'form:rename', () => {});
  form.set('name', 'x'.repeat(20_001));
  await phone.pass(120_000);
  assert.deepEqual([phone.posts.length, phone.kept.size, form.fields().name.length], [1, 0, 20_001]);
});
