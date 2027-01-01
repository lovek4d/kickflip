// [Taps are a module of their own, and each kind is described once](../docs/adr/2026-12-31-1610-taps-are-a-module-of-their-own-and-each-kind-is-described-once.md)
// The owner's taps on a board's files with no server: each send is recorded once, a refused one changes nothing, and
// the first of its refusals is the one it reads.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { eventLog, unreadable } from '../shared/test-helpers.mjs';
import { SCRIPT_EVENTS, TAP_KINDS } from './domain.mjs';
import { appendEvents, readJSON } from './files.mjs';
import { alreadyMade } from './first-wins.mjs';
import { handOver } from './outsider.mjs';
import { taking } from './made.mjs';
import { LINES, TAPS, describeTap } from './requests.mjs';
import { TAKE_BACK } from './sends.mjs';
import { storedThread } from './snapshot.mjs';
import * as store from './store.mjs';
import { boardTaps } from './taps.mjs';
import { UNLOGGED_TAPS } from './unlogged-taps.mjs';

const KEY = 'shop/B1';
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// A board's folder with one card, item its fields, and its taps, which note in did what they had the server do. copy: why
// it runs nothing. clock: its time, which a test moves.
let boards = 0;
function shop({ item = {}, copy = null } = {}) {
  const site = path.join(home, '.claude', 'kickflip', 'sites', `shop${++boards}`);
  const items = path.join(site, 'data', 'items.json');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(items, { items: [{ id: 'B1', title: 'Header', lane: 'todo', phase: 'discussing', ...item }] });
  write(path.join(site, 'data', 'owner.json'), { items: [{ id: 'q1', topic: 'x', question: 'Which?' }] });
  const did = [];
  const clock = { at: Date.now() };
  const now = () => new Date(clock.at);
  const card = async () => (await readJSON(items)).items[0];
  const taps = boardTaps(site, {
    now, copy: async () => copy,
    sharedBoard: async () => { const it = await card(); return { items: [{ ...it, key: KEY, ref: '#1', kind: 'work', storedPhase: it.phase, version: `${it.lane}/${it.phase}` }], owner: [] }; },
    appendEvents: (list) => appendEvents(site, list, now()),
    once: (_id, work) => work(), track: (work) => work, stale: () => {}, changed: () => {},
    resume: async (key) => { did.push(['resume', key]); }, land: (key) => did.push(['land', key]), runScript: (key, id) => did.push(['script', key, id]),
  });
  const events = () => (fs.existsSync(path.join(site, 'data')) ? eventLog(site) : []);
  return {
    site, did, clock, card, events,
    take: (kind, body = {}, from = {}) => taps.take(kind, { key: KEY, ...body }, { owner: true, ...from }),
    lines: async () => (await storedThread(site, KEY)).filter((m) => m.who === 'love').map((m) => m.text),
  };
}
const refused = (status, words) => (err) => { assert.equal(err.status, status, err.stack); assert.match(err.message, words); return true; };

test('a send is recorded once: sent again it answers the first event, and two copies at once record one', async () => {
  const s = shop();
  const [a, b] = await Promise.all([s.take('item-message', { text: 'Hello', sendId: 's1' }), s.take('item-message', { text: 'Hello', sendId: 's1' })]);
  assert.ok(a.id);
  assert.equal(b.id, a.id);
  assert.deepEqual(await s.take('item-message', { text: 'Hello', sendId: 's1' }), { id: a.id });
  assert.equal(s.events().length, 1);
});

test('a Done sent again never closes a task reopened since', async () => {
  const s = shop({ item: { lane: 'review' } });
  const { id } = await s.take('card-done', { sendId: 'd1' });
  assert.equal((await s.card()).lane, 'done');
  await s.take('card-reopen', { sendId: 'r1' });
  assert.deepEqual(await s.take('card-done', { sendId: 'd1' }), { id });
  assert.notEqual((await s.card()).lane, 'done');
});

test('a message with no send id repeated within 30 seconds is one, and after that is another', async () => {
  const s = shop();
  const { id } = await s.take('item-message', { text: 'Hello' });
  assert.deepEqual(await s.take('item-message', { text: 'Hello' }), { id });
  s.clock.at += 31_000;
  assert.notEqual((await s.take('item-message', { text: 'Hello' })).id, id);
});

// A routed ask's origin is the request, the reason it is there and who passed it; another board's, the ask or task there.
test('the same words from another place within 30 seconds are another ask, and a second try of one move is not', async () => {
  const s = shop();
  const ask = async (more) => (await s.take('ask', { key: '', text: 'Fix the header', ...more })).id;
  const passed = (routes) => ({ routed: { id: 'r1', reason: 'shop might', at: new Date(s.clock.at++).toISOString(), passed: routes.map((route) => ({ route, reason: 'no' })) } });
  const places = [{}, { from: { route: 'b', id: 'k1' } }, { from: { route: 'b', id: 'k2' } }, { from: { route: 'b', key: 'b/T-1' } }, passed([]), passed(['b'])];
  const ids = [];
  for (const more of places) ids.push(await ask(more));
  assert.equal(new Set(ids).size, places.length);
  assert.equal(await ask({ from: { route: 'b', title: 'Renamed', id: 'k1' } }), ids[1]);
  assert.equal(await ask(passed(['b'])), ids[5]);
});

test('a send taken back is refused before anything else is asked of it', async () => {
  const s = shop();
  await s.take(TAKE_BACK, { send: 'x1' });
  // It is a past button's too, and drawn from a card that has moved.
  await assert.rejects(s.take('review-request', { sendId: 'x1' }), refused(409, /You took this back/));
  await assert.rejects(s.take('card-done', { sendId: 'x1', version: 'review/none' }), refused(409, /You took this back/));
  assert.notEqual((await s.card()).lane, 'done');
});

test("a send the board holds answers as recorded, whatever it would be refused for now", async () => {
  const s = shop({ item: { lane: 'review' } });
  const { id } = await s.take('card-done', { sendId: 'd1', version: 'review/discussing' });
  assert.deepEqual(await s.take('card-done', { sendId: 'd1', version: 'review/discussing' }, { refusal: () => 'not yours' }), { id });
  await assert.rejects(s.take('card-done', { sendId: 'd2', version: 'review/discussing' }), refused(409, /is already done, so nothing changed/));
});

test("a past page's button is refused before its skill, its age and its card are read", async () => {
  const s = shop();
  const late = { made: '', open: true, times: {}, list: null, entries: [], late: true };
  await taking.run(late, () => assert.rejects(s.take('review-request', { sendId: 'p1', skill: 'gone' }), refused(400, /aren’t buttons any more/)));
  await taking.run(late, () => assert.rejects(s.take('skill-run', { sendId: 'p2', skill: 'gone' }), /\/gone not found, message not sent/));
  assert.deepEqual(s.events(), []);
});

test('a tap older than the last change of what it sets changes nothing and is no refusal, even on a card that moved', async () => {
  const s = shop({ item: { lane: 'review' } });
  const late = { made: '', open: true, times: {}, list: null, entries: [], late: true };
  assert.deepEqual(await taking.run(late, () => s.take('card-done', { sendId: 'd1', version: 'todo/ready' })), { id: null, already: 'changed' });
  assert.equal((await s.card()).lane, 'review');
});

test('a copied board refuses a tap that reaches past it before it reads the card, and takes the rest', async () => {
  const s = shop({ copy: 'This board is a copy', item: { lane: 'review' } });
  await assert.rejects(s.take('card-merge', { version: 'todo/ready' }), refused(409, /This board is a copy/));
  await assert.rejects(s.take('card-ready'), refused(409, /This board is a copy/));
  await s.take('card-hold', { hold: true, for: '1h' });
  assert.equal((await s.card()).held, true);
  assert.ok((await s.take('card-hold', { hold: false })).id, 'an Unblock is recorded');
  assert.equal(Boolean((await s.card()).held), false);
  assert.deepEqual(s.did, [], 'and starts nothing');
});

test("a caller's own refusal goes ahead of the card's, and a Block with no end is refused with nothing written", async () => {
  const s = shop({ item: { lane: 'review' } });
  await assert.rejects(s.take('card-done', { version: 'todo/ready' }, { refusal: () => 'It is not yours' }), refused(409, /^It is not yours$/));
  await assert.rejects(s.take('card-hold', { hold: true, version: 'todo/ready', for: 'nonsense' }), refused(409, /so nothing changed/));
  await assert.rejects(s.take('card-hold', { hold: true, for: 'nonsense' }), refused(400, /A block needs an end/));
  assert.deepEqual(s.events(), []);
  assert.equal(Boolean((await s.card()).held), false);
  await s.take('card-hold', { hold: true, for: '1h' });
  await s.take('card-hold', { hold: false });
  assert.deepEqual(s.did, [['resume', KEY]]);
});

// [What you change goes straight into the device's copy](../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
test('first wins: a Start the task has had is done, with its words kept, and one after it went back to Todo counts', async () => {
  const s = shop();
  await s.take('item-message', { intent: 'build', sendId: 'a1', version: 'todo/discussing' });
  assert.equal((await s.card()).phase, 'staging');
  // The other device drew its Start before the first landed.
  assert.deepEqual(await s.take('item-message', { intent: 'build', sendId: 'b1', version: 'todo/discussing' }), { id: null, already: 'done' });
  assert.deepEqual(s.events(), []);
  assert.deepEqual(await s.take('item-message', { intent: 'build', sendId: 'b2', version: 'todo/discussing', text: 'Keep it small' }), { id: null, already: 'done' });
  assert.deepEqual(s.events().map((e) => e.data.text), ['Keep it small']);
  // A question staged the ready task this Cancel was drawn on, and its Start is still there to end.
  await s.take('card-cancel', { sendId: 'a2', version: 'todo/ready' });
  assert.notEqual((await s.card()).phase, 'staging');
  assert.deepEqual(await s.take('card-cancel', { sendId: 'b3' }), { id: null, already: 'done' });
  await s.take('item-message', { intent: 'build', sendId: 'b4' });
  assert.equal((await s.card()).phase, 'staging');
});

test('a tap is already made only in the round its task is in: a Start once started, a Merge once merging or merged', () => {
  const at = (lane, more = {}) => ({ kind: 'work', lane, storedPhase: null, version: `${lane}/new`, ...more });
  const start = (card, body = {}) => alreadyMade(card, 'item-message', { intent: 'build', version: 'todo/discussing', ...body });
  assert.deepEqual([at('todo', { storedPhase: 'discussing' }), at('todo', { storedPhase: 'ready' }), at('progress'), at('done')].map((card) => start(card)), [false, true, true, false]);
  assert.equal(start(at('todo', { storedPhase: 'ready' }), { version: 'todo/new', text: 'And a test' }), false, 'words sent from where it is now are a message');
  const merge = (card) => alreadyMade(card, 'card-merge', {});
  assert.deepEqual([at('review'), at('review', { merging: true }), at('review', { landing: { on: 'line' } }), at('done', { phase: 'merged' }), at('done', { phase: 'closed' })].map(merge), [false, true, false, true, false], 'a land whose tests ran may wait for this Merge');
});

test('a Start or Merge refused for another reason stays refused', async () => {
  const blocked = shop({ item: { lane: 'review', held: true, merge_ready: { at: '2026-12-31T10:00:00.000Z' }, mergeReady: true } });
  await assert.rejects(blocked.take('card-merge', {}), /is blocked .*so its Merge waits/);
  assert.deepEqual(blocked.did, []);
  const done = shop({ item: { lane: 'done' } });
  await assert.rejects(done.take('item-message', { intent: 'build', version: 'todo/discussing' }), refused(409, /already done, so nothing changed/));
});

test("a script's Run needs the text the page drew, and one Decline ends the offer", async () => {
  const s = shop();
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { [path.basename(s.site)]: { dir: s.site, cmd: ['node', 'board/server.mjs'], branch: 'main', owner: { repo: home } } } });
  const file = path.join(s.site, 'script.sh');
  fs.writeFileSync(file, 'echo hi\n');
  await store.appendMessage(s.site, KEY, { text: 'Run this.', script: file });
  const { script } = (await storedThread(s.site, KEY)).find((m) => m.script);
  await assert.rejects(s.take('script-run', { id: script.id, sha: 'another' }), refused(409, /changed since the page drew it/));
  const both = await Promise.all([1, 2].map((n) => s.take('script-decline', { id: script.id, sendId: `n${n}` })));
  assert.equal(both.filter((answer) => answer.already === 'done').length, 1, 'two taps at once record one');
  assert.equal(s.events().filter((e) => e.kind === 'script-decline').length, 1);
  assert.deepEqual(await s.lines(), [LINES['script-declined'].words]);
  assert.equal((await s.take('script-decline', { id: script.id })).already, 'done');
  await assert.rejects(s.take('script-run', { id: script.id, sha: script.sha }), refused(400, /is declined, so it takes no Run/));
  assert.deepEqual(s.did, []);
});

test('answers to a question no longer asked are refused whole', async () => {
  const s = shop();
  await assert.rejects(s.take('owner-answers', { answers: [] }), refused(400, /at least one answer/));
  await assert.rejects(s.take('owner-answers', { answers: [{ id: 'q1', note: 'yes' }, { id: 'gone', note: 'no' }] }), refused(400, /^gone is no longer asked here/));
  assert.deepEqual(s.events(), []);
});

// The kinds of taps the board takes, with what each may carry. reader-stop is a past page's, so no page sends it.
const NAMED = { tag: 'Rush', reviewer: 'r1', name: 'Sam', other: 'shop/B2', dep: 'shop/B2', skill: 'tidy' };
const SENT = [...new Set([...TAP_KINDS, ...UNLOGGED_TAPS.keys(), SCRIPT_EVENTS.run, SCRIPT_EVENTS.decline, 'build', 'kill', 'ask', 'ask-withdrawn'])].filter((k) => k !== 'reader-stop');
const FORMS = [{ on: true }, { on: false }, { hold: true }, { until: 'the API ships', on: true }, { until: '', on: false }, { intent: 'build' }, { anyway: true }].map((form) => ({ ...NAMED, ...form }));

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-order.js', 'ui-patch.js', 'ui-snapshot.js', 'app-sends.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;

test('every kind of tap the board takes is described, and a kind with no description is an error to send', () => {
  for (const kind of SENT) {
    assert.ok(Object.hasOwn(TAPS, kind), `no description of ${kind}: add it to public/ui-requests.js TAPS`);
    assert.equal(ui.tapKind(kind), kind);
  }
  assert.deepEqual(Object.keys(TAPS).filter((k) => !SENT.includes(k)), [], 'a description of a kind the board takes no tap of');
  assert.throws(() => ui.tapKind('card-polish'), /No description of a tap of kind card-polish/);
});

test("each description has a name, a line and an icon the board's lines have, and undoes to a kind described", () => {
  const shapes = [...ui.ICON_SHAPES];
  for (const [line, { words, tone, icon }] of Object.entries(LINES)) assert.ok(words && tone && shapes.includes(icon), `${line}'s icon ${icon}`);
  for (const kind of SENT) for (const form of FORMS) {
    const tap = describeTap(kind, form), at = `${kind} ${JSON.stringify(form)}`;
    assert.ok(tap.name, `${at} has no name`);
    if (tap.line) assert.ok(Object.hasOwn(LINES, tap.line), `${at} writes ${tap.line}, which is no line`);
    if (tap.solo) assert.ok(tap.line || tap.solo.on, `${at} shows nowhere while it goes`);
    if (tap.undo?.kind) assert.ok(Object.hasOwn(TAPS, tap.undo.kind), `${at} is undone by ${tap.undo.kind}`);
    if (tap.act || tap.flip) assert.ok(tap.refused || ui.requestBy('event', kind), `${at} says nothing when it is refused`);
  }
});

test('the page draws every kind on its card, on its way, being taken back and refused', () => {
  const card = { key: KEY, ref: '#1', lane: 'todo', phase: 'discussing', prs: [], tags: [], reviewers: [], extraReviewers: [], related: [], blockedBy: [] };
  for (const kind of SENT) for (const form of FORMS) for (const how of [{}, { back: true }, { refused: 'why' }]) {
    const { intent, ...fields } = form;
    const m = { sendId: 's1', key: KEY, kind, intent, fields, text: '', files: [], ts: '2026-12-31T10:00:00.000Z', ...how };
    const [drawn] = ui.tapped([card], [m]);
    const { act, flip, refused: words } = describeTap(kind, form);
    if (how.refused) assert.equal(drawn.refusals?.[0].words, words && `${words}: why`, kind);
    else if (flip) assert.ok(Object.values(drawn.trying)[0].words, kind);
    else if (act && !how.back) assert.deepEqual([...drawn.sending], [act], kind);
  }
});

// [A stranger's new issue waits for your tap](../docs/adr/2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md)
test("the owner's message or request on a task from outside the repo hands it to the orchestrator; a Done does not", async () => {
  const item = { ticket: '#9', outsider_wait: { by: 'mallory', url: 'https://github.com/o/r/issues/9' } };
  const pulled = (s) => s.events().filter((e) => e.kind === 'issue-pulled').map((e) => e.data.ticket);
  /** @type {[string, Record<string, string>][]} */
  const sends = [['item-message', { text: 'Worth a look' }], ['item-message', { intent: 'build' }], ['grill-more', {}]];
  for (const [kind, body] of sends) {
    const s = shop({ item });
    await s.take(kind, body);
    assert.equal((await s.card()).outsider_wait, undefined, kind);
    assert.deepEqual(pulled(s), ['#9'], kind);
  }
  const s = shop({ item });
  await s.take('card-done', { sendId: 'd1' });
  assert.deepEqual((await s.card()).outsider_wait, item.outsider_wait);
  assert.deepEqual(pulled(s), []);
});

test('a message for a key with no stored task is recorded, and a task file that cannot be read stops the hand-over', async () => {
  const s = shop();
  for (const key of ['shop/gone', 'nowhere/B1']) {
    const { id } = await s.take('item-message', { key, text: 'Still here?' });
    assert.deepEqual(s.events().filter((e) => e.id === id).map((e) => e.data.key), [key]);
  }
  await unreadable(path.join(s.site, 'data', 'items.json'), () => assert.rejects(handOver(s.site, KEY), /items\.json can't be read/));
});
