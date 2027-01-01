// The settings' own sender (public/changes.js), in the page's own code over a clock the test moves and a hub it plays,
// which holds what page-changes.mjs would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { miniDom } from './mini-dom.mjs';

const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const T0 = Date.parse('2026-12-26T12:00:00Z');

// The server every page here sends to: down counts the tries that get no answer, refuse is its reason to refuse one.
function server() {
  const hub = { value: 'half', made: '', sends: new Set(), tries: [], down: 0, refuse: null, lose: 0, changed: null };
  const answer = (status, body) => ({ ok: status < 400, status, headers: { get: (k) => (k === 'x-kickflip-changed' ? hub.made || null : null) }, json: async () => body });
  hub.fetch = async (url, { body, headers }) => {
    hub.tries.push([url, body, headers['x-kickflip-send']]);
    if (hub.down > 0) { hub.down -= 1; throw new TypeError('Failed to fetch'); }
    if (hub.refuse) return answer(409, { error: hub.refuse });
    const made = headers['x-kickflip-made'];
    if (hub.sends.has(headers['x-kickflip-send'])) return answer(200, { already: 'sent' });
    if (made < hub.made) return answer(200, { already: 'changed' });
    hub.sends.add(headers['x-kickflip-send']);
    hub.made = made;
    hub.value = new URLSearchParams(body).get('value');
    if (hub.lose > 0) { hub.lose -= 1; throw new TypeError('Failed to fetch'); }
    return answer(200, { value: hub.value });
  };
  return hub;
}
// One device's page on hub, its clock skew seconds off, over kept, its browser's store.
function pageOn(hub, { skew = 0, kept = new Map() } = {}) {
  let now = T0 + skew * 1000;
  /** @type {any[]} */
  let timers = [];
  class PageDate extends Date { constructor(...args) { super(...(args.length ? /** @type {[any]} */ (args) : /** @type {[any]} */ ([now]))); } static now() { return now; } }
  class Target { addEventListener() {} removeEventListener() {} dispatchEvent() { return true; } }
  const document = /** @type {any} */ (Object.assign(new Target(), { hidden: false }));
  const { Element } = miniDom(Target, document);
  Element.prototype.getBoundingClientRect = () => ({ width: 40, height: 20, top: 10, bottom: 30, left: 0, right: 40 });
  const toasts = [];
  const context = vm.createContext({ Date: PageDate, AbortController, URLSearchParams, document, innerHeight: 800, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, CSS: { escape: (s) => s },
    addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: (fn, ms) => { const t = { at: now + ms, fn }; timers.push(t); return t; }, clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    localStorage: { get length() { return kept.size; }, key: (i) => [...kept.keys()][i] ?? null, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    fetch: (...args) => hub.fetch(...args), BoardToasts: { create: () => ({ toast: (t) => toasts.push(t), destroy() {} }) } });
  document.body.innerHTML = `<form action="/_hub/settings/codex" role="group">${['half', 'auto', 'off'].map((v) => `<button name="value" value="${v}" aria-pressed="${v === 'half'}">${v}</button>`).join('')}</form>`;
  for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-enums.js', 'ui-requests.js', 'ui.js']) vm.runInContext(read(file), context);
  context.BoardUI.openSheets = () => [];
  for (const file of ['app-sends.js', 'draft-record.js', 'device-store.js', 'changes.js']) vm.runInContext(read(file), context);
  const { changes } = context.BoardUI;
  const button = (v) => document.body.querySelectorAll('button').find((b) => b.getAttribute('value') === v);
  return {
    kept, toasts, changes, document,
    tap: (v) => changes.send({ url: '/_hub/settings/codex', body: new context.URLSearchParams({ value: v }), at: button(v), value: v }),
    // The pressed choice, and the marks on the control.
    shows: () => { const b = document.body.querySelectorAll('button').find((x) => x.getAttribute('aria-pressed') === 'true'); return [b.getAttribute('value'), ['changing', 'retrying'].filter((c) => b.classList.contains(c)).join(' ')]; },
    refused: () => document.body.querySelectorAll('.change-refused').map((p) => p.textContent),
    async pass(seconds) {
      await settle();
      const end = now + seconds * 1000;
      const next = () => timers.sort((a, b) => a.at - b.at)[0];
      for (let t = next(); t && t.at <= end; t = next()) { now = Math.max(now, t.at); timers = timers.filter((x) => x !== t); t.fn(); await settle(); }
      now = end;
    },
  };
}

test('a setting shows at once, pulses while it saves, red from its first failed try, and goes through on the third by itself', async () => {
  const hub = server();
  hub.down = 2;
  const page = pageOn(hub);
  const ended = page.tap('auto');
  assert.deepEqual(page.shows(), ['auto', 'changing']);
  await settle();
  assert.deepEqual(page.shows(), ['auto', 'changing retrying']);
  await page.pass(5);
  assert.equal(hub.tries.length, 3);
  assert.equal(new Set(hub.tries.map(([, , id]) => id)).size, 1, 'one send id');
  assert.equal((await ended).ok, true);
  assert.deepEqual([hub.value, page.shows(), page.kept.size], ['auto', ['auto', ''], 0]);
});

test('a refused setting ends at once with its reason beside the control, until the next change to it', async () => {
  const hub = server();
  hub.refuse = 'Codex isn’t signed in.';
  const page = pageOn(hub);
  const { ok, why } = await page.tap('auto');
  assert.deepEqual([ok, why], [false, 'Codex isn’t signed in.']);
  await page.pass(30);
  assert.equal(hub.tries.length, 1);
  assert.deepEqual([page.refused(), page.toasts], [['Not saved: Codex isn’t signed in.'], []]);
  hub.refuse = null;
  await page.tap('off');
  assert.deepEqual(page.refused(), []);
});

test('two quick changes to one setting: the second takes the first’s place, so only it goes on', async () => {
  const hub = server();
  hub.down = 2;
  const page = pageOn(hub);
  const first = page.tap('auto');
  const second = page.tap('off');
  assert.equal((await first).replaced, true);
  await page.pass(5);
  assert.equal((await second).ok, true);
  assert.deepEqual([hub.value, page.shows()], ['off', ['off', '']]);
  assert.deepEqual(hub.tries.slice(2).map(([, body]) => body), ['value=off']);
});

test('an older change still retrying on one device never undoes a newer one from another', async () => {
  const hub = server();
  hub.down = 1;
  const phone = pageOn(hub);
  const old = phone.tap('auto');
  await settle();
  const mac = pageOn(hub, { skew: 0.5 });
  await mac.tap('off');
  await phone.pass(3);
  assert.equal((await old).already, 'changed');
  assert.equal(hub.value, 'off');
});

test('a device whose clock is behind still changes what it was shown', async () => {
  const hub = server();
  const mac = pageOn(hub);
  await mac.tap('off');
  const phone = pageOn(hub, { skew: -300 });
  phone.changes.reached({ headers: { get: () => hub.made } });
  assert.equal((await phone.tap('auto')).already, undefined);
  assert.equal(hub.value, 'auto');
});

test('a change whose answer was lost goes again under its send id, and one a reload left goes on by itself', async () => {
  const hub = server();
  hub.lose = 1;
  const page = pageOn(hub);
  page.tap('auto');
  await settle();
  assert.equal(page.kept.size, 1);
  const heard = [];
  const back = pageOn(hub, { kept: page.kept });
  back.changes.onLeft((m, { already }) => heard.push([m.name, already]));
  back.changes.draw();
  assert.deepEqual(back.shows()[0], 'auto', 'the control shows the change on its way');
  await settle();
  assert.deepEqual(heard, [['/_hub/settings/codex', 'sent']]);
  assert.equal(back.kept.size, 0);
});

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test('a change tapped at 2:04 and sent at 2:15 leaves the one made at 2:08 on another device, and hears it was older', async () => {
  const hub = server();
  hub.down = Infinity;
  const phone = pageOn(hub);
  const old = phone.tap('auto');
  await phone.pass(11 * 60);
  hub.down = 0;
  const mac = pageOn(hub, { skew: 4 * 60 });
  await mac.tap('off');
  await phone.pass(120);
  assert.equal((await old).already, 'changed', 'so the page loads what the server holds');
  assert.deepEqual([hub.value, phone.kept.size], ['off', 0]);
});

const start = (page) => page.changes.send({ url: '/_hub/resume-course', name: 'resume rust', body: { route: 'rust' }, tap: true, quiet: true });

test('a start on the host is kept in its page alone, goes through once by itself, and says it took more than one try', async () => {
  const hub = server();
  hub.down = 2;
  const page = pageOn(hub);
  const states = [];
  const stop = page.changes.watch(() => states.push(page.changes.of('resume rust')?.state ?? null));
  const ended = start(page);
  await settle();
  assert.equal(page.kept.size, 0, 'a reload drops it');
  await page.pass(60);
  const { ok, retried } = await ended;
  assert.deepEqual([ok, retried, hub.tries.length, hub.sends.size], [true, true, 3, 1]);
  assert.deepEqual([states[0], states.includes('retrying'), states.at(-1)], ['sending', true, null]);
  stop();
  const heard = states.length;
  await start(page);
  assert.equal(states.length, heard, 'a watch stopped hears nothing');
});

test('a refused start stops, with the host’s reason', async () => {
  const hub = server();
  hub.refuse = 'That course has no session to resume.';
  const page = pageOn(hub);
  const { ok, why } = await start(page);
  await page.pass(60);
  assert.deepEqual([ok, why, hub.tries.length, page.toasts], [false, hub.refuse, 1, []]);
});

test('a start taken back while it retries never goes, and one taken back mid-try is cut off', async () => {
  const hub = server();
  hub.down = 1;
  const page = pageOn(hub);
  const ended = start(page);
  await settle();
  page.changes.takeBack('resume rust');
  assert.equal((await ended).takenBack, true);
  await page.pass(60);
  assert.deepEqual([hub.tries.length, page.changes.of('resume rust')], [1, null]);

  let signal;
  hub.fetch = (_url, opts) => new Promise((_, reject) => { signal = opts.signal; signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  const again = start(page);
  await settle();
  page.changes.takeBack('resume rust');
  assert.deepEqual([(await again).takenBack, signal.aborted], [true, true]);
  await page.pass(60);
  assert.equal(page.changes.of('resume rust'), null);
});

// [A retrying control turns pale red, and its Save can be taken back](../docs/adr/2026-12-31-1612-a-retrying-control-turns-pale-red.md)
test('an address the server itself doesn’t have is a refusal that says so, and the hub’s answer in a board’s place is tried again', async () => {
  const bare = (status, changed) => ({ ok: false, status, headers: { get: (k) => (k === 'x-kickflip-changed' ? changed : null) }, json: async () => { throw new SyntaxError('no JSON'); } });
  for (const status of [404, 405]) {
    const hub = server();
    hub.fetch = async () => { hub.tries.push(status); return bare(status, '2026-12-26T11:00:00.000Z'); };
    const page = pageOn(hub);
    const { ok, why } = await page.tap('auto');
    await page.pass(30);
    assert.deepEqual([ok, why, hub.tries.length], [false, `the server takes no such change (it answered ${status})`, 1]);
    assert.deepEqual(page.refused(), [`Not saved: ${why}`]);
  }
  for (const [status, changed] of /** @type {[number, string | null][]} */ ([[404, null], [405, null], [502, '2026-12-26T11:00:00.000Z']])) {
    const hub = server();
    hub.fetch = async () => { hub.tries.push(status); return bare(status, changed); };
    const page = pageOn(hub);
    page.tap('auto');
    await page.pass(5);
    assert.deepEqual([hub.tries.length > 1, page.shows()], [true, ['auto', 'changing retrying']], `${status}`);
  }
});

test('a change taken back with its try left to end is gone at once, and says when that try has ended', async () => {
  const hub = server();
  hub.down = 1;
  const page = pageOn(hub);
  const ended = start(page);
  await settle();
  assert.match(page.changes.retryingWords('resume rust'), /retrying…/);
  let signal, answer;
  hub.fetch = (_url, opts) => new Promise((resolve) => { signal = opts.signal; answer = () => resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) }); });
  await page.pass(2);
  let over = false;
  const back = page.changes.takeBack('resume rust', { letEnd: true }).then(() => { over = true; });
  assert.equal((await ended).takenBack, true);
  assert.deepEqual([page.changes.of('resume rust'), page.changes.retryingWords('resume rust'), signal.aborted, over], [null, '', false, false]);
  answer();
  await back;
  await page.pass(60);
  assert.equal(page.changes.of('resume rust'), null, 'it never goes again');
});

test('a secret never reaches the browser’s store', async () => {
  const hub = server();
  hub.down = 1;
  const page = pageOn(hub);
  page.changes.send({ url: '/_hub/settings/linear', body: { key: 'lin_api_x' }, secret: true });
  await settle();
  assert.equal(page.kept.size, 0);
  await page.pass(2);
  assert.equal(hub.tries.length, 2);
});
