// What becomes of an outbox's sends (public/app-sends.js), in the page's own code over a clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// A page with one outbox. answer(m, kind) answers each try, kind 'post' or 'take-back', by returning, throwing or never
// settling; tries lists each one as [second, sendId, kind].
/** @param {(m: any, kind: string) => any} answer @param {{waits?: (m: any, all: any[]) => boolean}} opts */
function pageOf(answer, { waits } = {}) {
  let now = 0;
  /** @type {any[]} */
  let timers = [];
  class PageDate extends Date { static now() { return now; } }
  // The page's timer, which pass() fires.
  const later = (ms, fn) => { const t = { at: now + ms, fn }; timers.push(t); return t; };
  const context = vm.createContext({ Date: PageDate, AbortController, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true },
    setTimeout: (fn, ms) => later(ms, fn), clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    fetch: async () => ({ ok: true, json: async () => ({ recorded: false }) }) });
  for (const file of ['ui-icon-text.js', 'ui-progress-bar.js', 'ui-enums.js', 'ui-requests.js', 'ui.js', 'app-sends.js']) vm.runInContext(read(file), context);
  const ui = context.BoardUI;
  const at = { online: true, shown: true };
  const tries = [];
  const ended = [];
  let entries = [];
  const clock = ui.retryClock({ later, online: () => at.online, shown: () => at.shown });
  const call = (kind) => async (m) => { tries.push([now / 1000, m.sendId, kind]); return answer(m, kind); };
  const sends = ui.outboxSends({ clock, entries: () => entries, save: (list) => { entries = list; }, next: (lane, fresh) => entries.filter(fresh).slice(0, 1), laneOf: () => 'all',
    waits: (m) => Boolean(waits?.(m, entries)), post: call('post'), takeBack: call('take-back'), heldUrl: () => '/sent',
    sent: (m) => ended.push(['sent', m.sendId]), gone: (m, why) => ended.push(['gone', m.sendId, why]), refused: (m, why) => ended.push(['refused', m.sendId, why]),
    changed() {}, alive: () => true, unreachable: () => { at.online = false; } });
  return {
    ui, sends, clock, at, tries, ended,
    states: () => entries.map((m) => { const { sendId, ...where } = ui.stateOf(m); return [sendId, JSON.parse(JSON.stringify(where))]; }),
    async send(...ids) { for (const id of ids) entries = [...entries, { sendId: id, ts: new Date(now).toISOString() }]; sends.flush('all'); await settle(); },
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
const fails = (fields) => { throw Object.assign(new Error('no'), fields); };
const secondsOf = (page, kind = 'post') => page.tries.filter(([, , k]) => k === kind).map(([s]) => s);

test('a failed send goes again after 1, 2, 3, 4 and then every 5 s on screen, and off screen the gap doubles to 60 s', async () => {
  const on = pageOf(() => fails({ status: 502 }));
  await on.send('a');
  assert.deepEqual(on.states(), [['a', { state: 'retrying' }]]);
  await on.pass(26);
  assert.deepEqual(secondsOf(on), [0, 1, 3, 6, 10, 15, 20, 25]);

  const off = pageOf(() => fails({ status: 502 }));
  off.at.shown = false;
  await off.send('a');
  await off.pass(250);
  assert.deepEqual(secondsOf(off), [0, 1, 3, 7, 15, 31, 63, 123, 183, 243]);
  off.at.shown = true;
  await off.pass(1);
  assert.deepEqual(secondsOf(off).slice(10).length, 1, 'coming on screen tries at once');
});

test('a tap on the red mark tries at once, and a send whose try is slow reads sending until it has failed', async () => {
  /** @type {() => any} */
  let answer = () => fails({ status: 502 });
  const page = pageOf(() => answer());
  page.at.shown = false;
  await page.send('a');
  await page.pass(3.5);
  answer = () => null;
  page.sends.tryNow('a');
  await settle();
  assert.deepEqual([secondsOf(page), page.ended, page.states()], [[0, 1, 3, 3.5], [['sent', 'a']], []]);

  answer = () => new Promise(() => {});
  await page.send('b');
  await page.pass(14);
  assert.deepEqual(page.states(), [['b', { state: 'sending' }]]);
  await page.pass(2);
  assert.deepEqual(page.states(), [['b', { state: 'retrying' }]], 'unanswered for 15 s, and the board holds nothing');
});

test('out of reach, one send at a time tries on a time they share, and all go once the link is back', async () => {
  const page = pageOf(() => fails({ unreachable: true }));
  await page.send('a', 'b', 'c');
  assert.equal(page.tries.length, 3, 'each has its first try');
  await page.pass(10);
  assert.deepEqual(page.tries.slice(3).map(([s]) => s).filter((s, i, all) => all.indexOf(s) !== i), [], 'never two at once');
  assert.ok(page.tries.length < 9, `${page.tries.length} tries`);
  const before = page.tries.length;
  page.at.online = true;
  page.clock.all();
  await settle();
  assert.deepEqual(page.tries.slice(before).map(([, id]) => id).sort(), ['a', 'b', 'c']);
});

test("a refusal ends the tries and keeps the board's reason, and signed out, slow, throttled or a 400 with no reason doesn't", async () => {
  const page = pageOf(() => fails({ status: 409, reason: 'It moved.' }));
  await page.send('a');
  await page.pass(60);
  assert.deepEqual([page.tries.length, page.ended, page.states()], [1, [['refused', 'a', 'It moved.']], [['a', { state: 'refused', why: 'It moved.' }]]]);
  page.sends.dismiss('a');
  assert.deepEqual([page.states(), page.ended.at(-1), page.tries.length], [[], ['gone', 'a', null], 1], 'the board never had it, so its X asks nothing');

  for (const failure of [{ status: 401, reason: 'Sign in' }, { status: 403, reason: 'Sign in' }, { status: 408, reason: 'Slow' }, { status: 429, reason: 'Busy' }, { status: 503, reason: 'Unread' }, { status: 400 }]) {
    const out = pageOf(() => fails(failure));
    await out.send('a');
    await out.pass(3);
    assert.deepEqual([out.tries.length, out.states()], [3, [['a', { state: 'retrying' }]]], JSON.stringify(failure));
  }
});

test("a failing send doesn't hold the ones after it, and one that needs it waits", async () => {
  let down = true;
  const page = pageOf((m) => (m.sendId === 'a' && down ? fails({ status: 502 }) : null), { waits: (m, all) => m.sendId === 'start' && all.some((o) => o.sendId === 'a') });
  await page.send('a', 'b', 'start');
  assert.deepEqual([page.ended, page.states()], [[['sent', 'b']], [['a', { state: 'retrying' }], ['start', { state: 'sending' }]]]);
  down = false;
  await page.pass(1.5);
  assert.deepEqual(page.ended, [['sent', 'b'], ['sent', 'a'], ['sent', 'start']]);
});

test('an X takes a send back: gone once the board says so, retried until it answers, and one too late stays and says why', async () => {
  /** @type {() => any} */
  let taken = () => fails({ status: 502 });
  const page = pageOf((m, kind) => (kind === 'post' ? fails({ status: 502 }) : taken()));
  await page.send('a');
  page.sends.dismiss('a');
  await settle();
  assert.deepEqual([page.states(), page.ended], [[['a', { state: 'retrying', back: true }]], []]);
  const posts = secondsOf(page).length;
  taken = () => ({ taken: 'never' });
  await page.pass(1.5);
  assert.deepEqual([page.states(), page.ended, secondsOf(page).length], [[], [['gone', 'a', null]], posts], 'and it is never sent again');

  taken = () => ({ taken: 'late', why: 'read' });
  await page.send('b');
  page.sends.dismiss('b');
  await settle();
  assert.deepEqual(page.ended.at(-1), ['gone', 'b', 'read']);
});

test("an X tapped while a try is out wins over that try's answer", async () => {
  let answer;
  let first = true;
  const page = pageOf((m, kind) => (kind === 'take-back' ? { taken: 'removed' } : first ? fails({ status: 502 }) : new Promise((resolve) => { answer = resolve; })));
  await page.send('a');
  first = false;
  await page.pass(1.2);
  page.sends.dismiss('a');
  answer(null);
  await settle();
  assert.deepEqual([page.ended, page.states()], [[['gone', 'a', null]], []]);
});

test('a retrying send the board turns out to hold is sent, and what an earlier page left goes at once', async () => {
  const page = pageOf(() => fails({ status: 502 }));
  await page.send('a');
  page.sends.held(new Set(['a']));
  assert.deepEqual([page.ended, page.states()], [[['sent', 'a']], []]);
  page.at.shown = false;
  await page.send('b');
  await page.pass(3);
  const before = page.tries.length;
  page.sends.resume();
  assert.equal(page.tries.length, before + 1);
});
