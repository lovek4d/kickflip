// [A task's sends go in the order written](../docs/adr/2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)
// A board server over a send that says when the owner wrote it: what the event log, the task's thread and item thread
// keep of that time and of the send's arrival.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { eventSaid } from '../bin/event-lines.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { relateAsk } from './asks.mjs';
import { addItem, appendCommand, readThread } from './cards.mjs';
import { editItem } from './edit-item.mjs';
import { appendEvent, appendEvents } from './files.mjs';
import { writtenAt } from './made.mjs';
import { noteStamp } from './questions.mjs';
import { TAPS, describeTap, whenWritten } from './requests.mjs';
import { builtBoard, storedThread } from './snapshot.mjs';
import { ITEM_EVENTS } from './thread-words.mjs';
import { moveTodo } from './todo-phase.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
// A time written long before the send arrives here, as one written offline is.
const earlier = (minute) => `2026-01-05T10:${minute}:00.000Z`;

const question = (id) => ({ id, topic: 'item:shop/B1', question: 'Which?', options: [{ id: 'A', label: 'Yes' }], answers: [], state: 'open' });
function board() {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'Header', lane: 'review' }] });
  write(path.join(site, 'data', 'owner.json'), { items: [question('q1')] });
  return site;
}
async function shop(t) {
  const site = board();
  const b = await startBoard(t, { site });
  let n = 0;
  // A tap of the owner's as the page sends it, made saying when it was written.
  const post = async (body, made) => {
    const res = await fetch(`${b.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...(made ? { 'x-kickflip-made': made } : {}) }, body: JSON.stringify({ sendId: `s${++n}`, ...body }) });
    assert.equal(res.status, 200, await res.text());
  };
  const say = (text, made) => post({ kind: 'item-message', key: 'shop/B1', text, intent: 'reply' }, made);
  const lines = async () => (await storedThread(site, 'shop/B1')).filter((m) => m.who === 'love');
  return { ...b, site, post, say, lines };
}

test('each send keeps the time it was written beside the time it arrived, which stays the line\'s ts', async (t) => {
  const s = await shop(t);
  const written = [earlier(46), earlier(47), earlier(48), earlier(49)];
  const before = new Date().toISOString();
  await s.say('Test', written[0]);
  await s.post({ kind: 'owner-answers', answers: [{ id: 'q1', choice: 'A', sendId: 'set-1' }] }, written[1]);
  await s.post({ kind: 'card-done', key: 'shop/B1', text: 'Mostly works' }, written[2]);
  await s.say('Lastly', written[3]);
  const events = eventLog(s.site).filter((e) => ['item-message', 'owner-answer', 'card-done'].includes(e.kind));
  assert.equal(events.filter((e) => e.kind === 'item-message').length, 3, 'each wakes the orchestrator once, the Done with its words');
  assert.ok(events.every((e) => e.ts >= before), 'the log goes by arrival');
  const lines = await s.lines();
  assert.deepEqual(lines.map((m) => [m.text.split('\n')[0], m.made]), [['Test', written[0]], ['Question 1 · Which?', written[1]], ['Mostly works', written[2]], ['Marked done', written[2]], ['Lastly', written[3]]]);
  assert.ok(lines.every((m) => m.ts >= before));
});

test('a device clock that is ahead counts as the arrival, and a send that names no time has its arrival alone', async (t) => {
  const s = await shop(t);
  await s.say('Ahead', '2999-01-01T00:00:00.000Z');
  await s.say('Unsaid');
  await s.say('Nonsense', 'soon');
  assert.deepEqual((await s.lines()).map((m) => [m.text, 'made' in m]), [['Ahead', false], ['Unsaid', false], ['Nonsense', false]]);
});

test('item thread reads in the order written, with the times written, and says when a late one arrived', async (t) => {
  const s = await shop(t);
  await s.say('Meanwhile');
  const written = earlier(46);
  await s.say('Written first', written);
  await s.say('Just now', new Date().toISOString());
  const read = (await readThread(s.site, 'shop/B1')).filter((line) => line.includes(' love'));
  assert.deepEqual(read.map((line) => line.replace(/^.*?: /, '')), ['Written first', 'Meanwhile', 'Just now']);
  assert.match(read[0], new RegExp(`^${written} love \\(\\w+\\) \\[arrived \\S+Z\\]: `));
  assert.doesNotMatch(read[2], /arrived/);
  const [late] = eventLog(s.site).filter((e) => e.data.text === 'Written first');
  assert.match((await eventSaid(s.site, late)).at(-2), new RegExp(`^sent ${written}, \\d+ h \\d+ min ago \\[arrived ${late.ts}\\]: `), 'and so does the inbox');
});

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-questions.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
// The times html shows that are written's, and whether it shows any of arrived's.
const shows = (html, written) => html.split(ui.time(written)).length - 1;
const newRows = (b) => ui.newEntries(b, {}).map((e) => [e.text, e.sent, shows(ui.newStrip([e]), e.sent)]);

// [Everything you send shows when you wrote it, by one rule](../docs/adr/2026-12-31-1832-everything-you-send-shows-when-you-wrote-it.md)
// The page's table of taps holds every kind it sends (taps.test.mjs), so a new one is here by being there.
test('every kind of send that comes late shows when it was written wherever its thread draws it', async () => {
  const site = board();
  const kinds = [...new Set([...Object.keys(TAPS), ...ITEM_EVENTS, 'owner-answer'])];
  const written = (n) => new Date(Date.parse(earlier('00')) + n * 60_000).toISOString();
  for (const [n, kind] of kinds.entries()) {
    const data = { key: 'shop/B1', id: 'q1', text: `${kind} words`, note: `${kind} words`, on: true, hold: true, tag: 'Rush', name: 'Sam', skill: 'tidy' };
    const { line } = describeTap(kind, data);
    await writtenAt(written(n), async () => {
      await appendEvent(site, kind, data);
      if (line) await appendCommand(site, 'shop/B1', { who: 'love', command: line, text: `${kind} line` });
    });
  }
  const events = eventLog(site);
  assert.deepEqual(kinds.map((kind) => whenWritten(events.find((e) => e.kind === kind))), kinds.map((_, n) => written(n)));
  const lines = (await storedThread(site, 'shop/B1')).filter((m) => m.who === 'love');
  for (const [n, kind] of kinds.entries()) {
    const own = lines.filter((m) => m.text.includes(`${kind} words`) || m.text === `${kind} line`);
    assert.equal(own.length, Number(ITEM_EVENTS.includes(kind) || kind === 'owner-answer') + Number(Boolean(describeTap(kind, { on: true, hold: true }).line)), kind);
    for (const m of own) assert.equal(shows(ui.threadMessages([m]), written(n)), 1, `${kind}: ${m.text}`);
  }
});

test('a New task written offline shows one time, when it was written: in New, on its card, in its thread and its notes', async (t) => {
  const s = await shop(t);
  const written = earlier(46);
  await s.post({ kind: 'ask', text: 'Written offline', sendId: 'late' }, written);
  const before = new Date().toISOString();
  await s.post({ kind: 'ask', text: 'Written online', sendId: 'online' });
  await s.post({ kind: 'ask', text: 'Clock ahead', sendId: 'ahead' }, '2999-01-01T00:00:00.000Z');
  const b = await builtBoard(s.site);
  const of = (id) => b.items.find((it) => it.fromAsk === id);
  const late = of('late');
  assert.deepEqual([late.created, late.laneSince, late.sortAt], [written, written, written]);
  assert.deepEqual(newRows(b)[0], ['Written offline', written, 1]);
  assert.ok(late.ask.askedAt > written, 'its wait counts from its arrival');
  const [first] = await storedThread(s.site, late.key);
  assert.equal(shows(ui.threadMessages([first]), written), 1);
  const notes = fs.readFileSync(path.join(s.site, 'data', `${late.id.toLowerCase()}-notes.md`), 'utf8');
  assert.ok(notes.includes(`Asked by the owner, ${noteStamp(new Date(written))}`));
  const now = new Date().toISOString();
  for (const id of ['online', 'ahead']) assert.ok(of(id).created >= before && of(id).created <= now && of(id).laneSince === of(id).created, id);

  // Sorted into a task of its own, or merged into another, its row still says when it was written.
  await editItem(s.site, late.key, (item) => { moveTodo(item, 'discussing'); });
  assert.deepEqual(newRows(await builtBoard(s.site))[0], ['Written offline', written, 1]);
  await s.post({ kind: 'ask', text: 'Merged', sendId: 'merged' }, earlier(50));
  await relateAsk(s.site, 'merged', 'shop/B1', 'The same header', [], false);
  assert.deepEqual(newRows(await builtBoard(s.site))[1], ['Merged', earlier(50), 1]);
});

test("a task the orchestrator files from an ask takes the ask's place, by when it was written", async () => {
  const site = board();
  await writtenAt(earlier(46), () => appendEvents(site, [['ask', { text: 'Footer' }, 'footer']]));
  const { key } = await addItem(site, 'shop', { title: 'fix(board): footer', fromAsk: 'footer', text: 'On it', phase: 'discussing' });
  const filed = (await builtBoard(site)).items.find((it) => it.key === key);
  assert.deepEqual([filed.created, filed.laneSince], [earlier(46), earlier(46)]);
});

test('an answer and a request on a question show when they were written, and their waits go by their arrival', async (t) => {
  const s = await shop(t);
  write(path.join(s.site, 'data', 'owner.json'), { items: [question('q1'), question('q2')] });
  const asked = async (id) => (await builtBoard(s.site)).owner.find((q) => q.id === id);
  const before = new Date().toISOString();
  await s.post({ kind: 'prototype-request', key: 'shop/B1', question: 'q2', note: 'Draw it' }, earlier(46));
  const { request } = await asked('q2');
  assert.deepEqual([whenWritten(request), request.ts >= before], [earlier(46), true]);
  await s.post({ kind: 'owner-answers', answers: [{ id: 'q1', choice: 'A', note: 'This one', sendId: 'set-1' }] }, earlier(47));
  const answered = await asked('q1');
  assert.deepEqual([whenWritten(answered.answers[0]), answered.answers[0].ts >= before], [earlier(47), true]);
  assert.equal(shows(ui.answerHistory(answered), earlier(47)), 1);
});
