// [Every form keeps what you typed](../docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md)
// The page's form drafts (public/form-drafts.js) over the server's own store (shared/drafts.mjs), with no browser. Two
// pages over one store stand for the owner's two devices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { answerDrafts, readDrafts } from '../shared/drafts.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const START = Date.now() - 3_600_000;
const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');

// A device over the store at site. Its clock starts at clock, and pass(ms) moves it and runs the timers due; down cuts it
// off, and hide() is its page going to the back.
function device(site, { clock = START } = {}) {
  const heard = [];
  let now = clock;
  let timers = [];
  const calls = new Set();
  const d = { down: false, saves: 0 };
  class PageDate extends Date { constructor(at = now) { super(at); } static now() { return now; } }
  const document = { hidden: false, addEventListener: (type, fn) => { if (type === 'visibilitychange') heard.push(fn); } };
  const answer = async (_url, { method = 'GET', body = '' } = {}) => {
    if (d.down) throw new TypeError('Failed to fetch');
    if (method === 'POST') d.saves++;
    const [status, out] = await answerDrafts(site, method === 'POST' ? async () => JSON.parse(body) : null);
    return { ok: status === 200, status, json: async () => structuredClone(out) };
  };
  const context = vm.createContext({ Date: PageDate, document, AbortController, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, matchMedia: () => ({ matches: false }),
    fetch: (...args) => { const call = answer(...args); calls.add(call); call.catch(() => {}).finally(() => calls.delete(call)); return call; },
    setTimeout: (fn, ms) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { timers = timers.filter((t) => t !== timer); } });
  for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'form-drafts.js']) vm.runInContext(read(file), context);
  const settle = async () => { do { await Promise.allSettled([...calls]); await new Promise(setImmediate); } while (calls.size); };
  return Object.assign(d, {
    forms: context.BoardUI.formDrafts, settle,
    async pass(ms) { now += ms; const due = timers.filter((t) => t.at <= now); timers = timers.filter((t) => t.at > now); for (const t of due) t.fn(); await settle(); },
    async hide() { document.hidden = true; for (const fn of heard) fn(); await settle(); },
    async show() { document.hidden = false; for (const fn of heard) fn(); await settle(); },
  });
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const quiet = () => {};

test('a form closed keeps its fields, another device opens on them, and confirming empties them on both', async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site);
  const form = mac.forms.open('/shop', 'form:rename', quiet);
  form.set('name', 'Skate Park');
  assert.equal(mac.saves, 0, 'a pause first');
  form.close();
  await mac.settle();
  assert.deepEqual(plain(mac.forms.open('/shop', 'form:rename', quiet).fields()), { name: 'Skate Park' });
  const phone = device(site);
  await phone.forms.load('/shop');
  const there = phone.forms.open('/shop', 'form:rename', quiet);
  assert.deepEqual(plain(there.fields()), { name: 'Skate Park' });
  phone.forms.empty(there.ref());
  await phone.settle();
  await mac.forms.load('/shop');
  assert.deepEqual(plain(mac.forms.open('/shop', 'form:rename', quiet).fields()), {});
});

test('the same form on two tasks, and two forms on one task, each hold their own', async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site);
  const { taskForm } = mac.forms;
  const ids = [taskForm('blocked-until', 'w/T-1'), taskForm('blocked-until', 'w/T-2'), taskForm('parts', 'w/T-1')];
  for (const [n, id] of ids.entries()) { const form = mac.forms.open('/shop', id, quiet); form.set('until', `words ${n}`); form.close(); }
  await mac.settle();
  const phone = device(site);
  await phone.forms.load('/shop');
  assert.deepEqual(ids.map((id) => phone.forms.open('/shop', id, quiet).fields().until), ['words 0', 'words 1', 'words 2']);
  phone.forms.empty(phone.forms.open('/shop', ids[0], quiet).ref());
  await phone.settle();
  assert.deepEqual(ids.map((id) => phone.forms.open('/shop', id, quiet).fields().until), [undefined, 'words 1', 'words 2']);
});

test("the newer change wins by the device's clock, field by field, whichever arrives last", async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site, { clock: START });
  const phone = device(site, { clock: START + 60_000 });
  const [here, there] = [mac, phone].map((d) => d.forms.open('/_hub', 'form:new-board', quiet));
  mac.down = true;
  here.set('name', 'From the Mac');
  here.set('purpose', 'Only on the Mac');
  await mac.pass(1000);
  there.set('name', 'From the phone');
  await phone.pass(1000);
  mac.down = false;
  await mac.pass(15_000);
  assert.deepEqual((await readDrafts(site))['form:new-board'].fields, { name: 'From the phone', purpose: 'Only on the Mac' });
  assert.deepEqual(plain(here.fields()), { name: 'From the phone', purpose: 'Only on the Mac' }, 'the save’s answer brings the winner');
});

test("an open form takes another device's change to a field not touched here, on coming back to the page, and never one that was", async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site);
  const phone = device(site, { clock: START + 60_000 });
  const told = [];
  const here = mac.forms.open('/_hub', 'form:new-course', (names) => told.push(...names));
  here.set('name', 'Rust');
  await mac.pass(1000);
  await phone.forms.load('/_hub');
  const there = phone.forms.open('/_hub', 'form:new-course', quiet);
  there.set('name', 'Zig');
  there.set('learn', 'Comptime');
  await phone.pass(1000);
  await mac.hide();
  await mac.show();
  assert.deepEqual(told, ['learn']);
});

test('a page going to the back saves at once, a save that fails goes again, and one refused is dropped', async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site);
  const form = mac.forms.open('/shop', 'form:build-target', quiet);
  mac.down = true;
  form.set('target', 'ios');
  await mac.hide();
  assert.deepEqual(await readDrafts(site), {});
  mac.down = false;
  await mac.pass(15_000);
  assert.deepEqual((await readDrafts(site))['form:build-target'].fields, { target: 'ios' });
  form.set('target', 'x'.repeat(20_001));
  await mac.pass(1000);
  const { saves } = mac;
  await mac.pass(60_000);
  assert.equal(mac.saves, saves, 'a field too long isn’t sent again');
  assert.equal(form.fields().target.length, 20_001, 'and stays in its box');
});

test('a form still open once confirmed is emptied of what was sent, and keeps what was typed since, here or on another device', async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site);
  const form = mac.forms.open('/shop', 'form:script:build', quiet);
  form.set('text', 'sent');
  form.set('base', '3-x');
  await mac.pass(1000);
  const sent = form.sent();
  await mac.pass(10);
  form.set('text', 'typed since');
  mac.forms.empty(sent);
  await mac.pass(1000);
  assert.deepEqual([plain(form.fields()), (await readDrafts(site))['form:script:build'].fields], [{ text: 'typed since' }, { text: 'typed since' }]);
  // A page loaded again has only the sent change's own draft name to go by.
  const later = form.sent();
  const phone = device(site, { clock: START + 60_000 });
  await phone.forms.load('/shop');
  phone.forms.open('/shop', 'form:script:build', quiet).set('text', 'on the phone');
  await phone.pass(1000);
  const reloaded = device(site, { clock: START + 120_000 });
  reloaded.forms.empty(later);
  await reloaded.settle();
  assert.deepEqual((await readDrafts(site))['form:script:build'].fields, { text: 'on the phone' });
});

test('watch hears each form another device changed, open here or not, and ids lists those with something kept', async () => {
  const site = tempDir('form-drafts-');
  const [mac, phone] = [device(site), device(site)];
  const heard = [];
  const off = mac.forms.watch('/shop', (id) => heard.push(id));
  const form = phone.forms.open('/shop', 'form:script:build-ios', quiet);
  form.set('text', '');
  await phone.pass(1000);
  await mac.forms.load('/shop');
  assert.deepEqual([heard, plain(mac.forms.ids('/shop')), plain(mac.forms.ids('/other'))], [['form:script:build-ios'], ['form:script:build-ios'], []]);
  off();
  form.set('text', null);
  await phone.pass(1000);
  await mac.forms.load('/shop');
  assert.deepEqual([heard.length, plain(mac.forms.ids('/shop'))], [1, []]);
});

test('a field put back to nothing, or to what it was, is dropped, and one set as it is saves nothing', async () => {
  const site = tempDir('form-drafts-');
  const mac = device(site);
  const form = mac.forms.open('/shop', 'form:branch', quiet);
  form.set('branch', null);
  await mac.pass(1000);
  assert.equal(mac.saves, 0);
  form.set('branch', 'develop');
  await mac.pass(1000);
  assert.ok(form.changedAt() > '');
  form.set('branch', null);
  await mac.pass(1000);
  assert.deepEqual([(await readDrafts(site))['form:branch'].fields, form.changedAt()], [{}, '']);
});
